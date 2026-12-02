'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {
  migrateBlob,
  transferTimeoutMs,
} = require('../app/lib/evidenceStorageMigration');

async function fixture() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'evidence-migration-'));
  const content = Buffer.from('verified evidence content');
  const sha256 = crypto.createHash('sha256').update(content).digest('hex');
  const storageKey = `evidence-blobs/sha256/${sha256.slice(0, 2)}/${sha256}`;
  const filename = path.join(directory, sha256);
  await fs.writeFile(filename, content);
  return {
    directory,
    sha256,
    storageKey,
    filename,
    blob: {
      id: 'blob-1',
      sha256,
      size_bytes: content.length,
      mime_type: 'text/plain',
      storage_driver: 'local',
      storage_bucket: null,
      storage_key: storageKey,
    },
  };
}

test('scales transfer timeout with file size for large evidence', () => {
  assert.equal(transferTimeoutMs(1024 * 1024, 15000), 31000);
  assert.equal(transferTimeoutMs(100 * 1024 * 1024, 15000), 130000);
  assert.equal(transferTimeoutMs(2 * 1024 * 1024 * 1024, 15000), 30 * 60 * 1000);
});

test('migrates a verified local blob and updates only its storage metadata', async () => {
  const data = await fixture();
  let uploaded = null;
  const objects = new Map();
  const target = {
    driver: 's3',
    bucket: 'standard-supervision-test',
    async head(key) {
      if (!objects.has(key)) throw new Error('对象存储请求失败（404）：not found');
      return { sizeBytes: objects.get(key).data.length };
    },
    async hash(key) {
      if (!objects.has(key)) throw new Error('对象存储请求失败（404）：not found');
      return objects.get(key).hash;
    },
    async putFile(key, filename, options) {
      uploaded = { key, filename, options };
      objects.set(key, {
        data: await fs.readFile(filename),
        hash: options.payloadHash,
      });
      return { key };
    },
  };
  let update = null;
  const client = {
    async query(sql, values) {
      update = { sql: String(sql).replace(/\s+/g, ' ').trim(), values };
      return { rowCount: 1, rows: [ { id: 'blob-1' } ] };
    },
  };
  try {
    const result = await migrateBlob({
      blob: data.blob,
      local: { resolveKey: () => data.filename },
      target,
      client,
    });
    assert.equal(result.status, 'migrated');
    assert.equal(uploaded.key, data.storageKey);
    assert.equal(uploaded.options.sizeBytes, Buffer.byteLength('verified evidence content'));
    assert.equal(uploaded.options.payloadHash, data.sha256);
    assert.equal(uploaded.options.contentType, 'text/plain');
    assert.match(update.sql, /UPDATE evidence_blobs/);
    assert.match(update.sql, /storage_driver = 'local'/);
    assert.deepEqual(update.values, [ 's3', 'standard-supervision-test', data.storageKey, 'blob-1' ]);
  } finally {
    await fs.rm(data.directory, { recursive: true, force: true });
  }
});

test('refuses to overwrite an existing target object with different content', async () => {
  const data = await fixture();
  let wrote = false;
  const target = {
    driver: 's3',
    bucket: 'standard-supervision-test',
    async head() { return { sizeBytes: data.blob.size_bytes }; },
    async hash() { return '0'.repeat(64); },
    async putFile() { wrote = true; },
  };
  let updated = false;
  const client = {
    async query() {
      updated = true;
      return { rowCount: 1, rows: [] };
    },
  };
  try {
    await assert.rejects(() => migrateBlob({
      blob: data.blob,
      local: { resolveKey: () => data.filename },
      target,
      client,
    }), /目标对象冲突，拒绝覆盖/);
    assert.equal(wrote, false);
    assert.equal(updated, false);
  } finally {
    await fs.rm(data.directory, { recursive: true, force: true });
  }
});

test('refuses to migrate when the local source hash is corrupt', async () => {
  const data = await fixture();
  await fs.writeFile(data.filename, 'tampered');
  const target = {
    driver: 's3',
    bucket: 'standard-supervision-test',
    async head() { throw new Error('对象存储请求失败（404）：not found'); },
    async hash() { throw new Error('unexpected'); },
    async putFile() { throw new Error('must not upload'); },
  };
  try {
    await assert.rejects(() => migrateBlob({
      blob: data.blob,
      local: { resolveKey: () => data.filename },
      target,
      client: { async query() { throw new Error('must not update'); } },
    }), /本地文件大小不一致|本地文件 SHA-256 不一致/);
  } finally {
    await fs.rm(data.directory, { recursive: true, force: true });
  }
});
