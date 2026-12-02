'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const crypto = require('node:crypto');
const { normalizeStorageKey } = require('./storage');

function sha256File(filename) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filename);
    stream.on('data', chunk => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function transferTimeoutMs(sizeBytes, baseTimeoutMs) {
  const base = Math.max(15000, Number(baseTimeoutMs) || 0);
  const estimated = Math.ceil(Number(sizeBytes) / (1024 * 1024) * 1000) + 30000;
  return Math.min(Math.max(base, estimated), 30 * 60 * 1000);
}

async function objectState(storage, key, timeoutMs = null) {
  try {
    const head = await storage.head(key, Math.min(timeoutMs || storage.timeoutMs, 60000));
    const sha256 = await storage.hash(key, timeoutMs);
    return { exists: true, sizeBytes: Number(head.sizeBytes), sha256 };
  } catch (error) {
    if (/\(404\)|NoSuchKey|not found/i.test(error.message)) return { exists: false };
    throw error;
  }
}

async function migrateBlob({ blob, local, target, client }) {
  const key = normalizeStorageKey(blob.storage_key);
  const timeoutMs = transferTimeoutMs(blob.size_bytes, target.timeoutMs);
  if (blob.storage_driver === target.driver
    && (!target.bucket || blob.storage_bucket === target.bucket)) {
    const state = await objectState(target, key, timeoutMs);
    if (!state.exists || state.sizeBytes !== Number(blob.size_bytes) || state.sha256 !== blob.sha256) {
      throw new Error(`目标对象已存在但校验失败：${key}`);
    }
    return { status: 'already_target' };
  }
  if (blob.storage_driver !== 'local') {
    throw new Error(`不支持的源存储驱动：${blob.storage_driver}`);
  }

  const sourceFile = local.resolveKey(key);
  const stat = await fsp.stat(sourceFile);
  if (!stat.isFile() || stat.size !== Number(blob.size_bytes)) {
    throw new Error(`本地文件大小不一致：${key}`);
  }
  const localSha256 = await sha256File(sourceFile);
  if (localSha256 !== blob.sha256) {
    throw new Error(`本地文件 SHA-256 不一致：${key}`);
  }

  const existing = await objectState(target, key, timeoutMs);
  if (existing.exists) {
    if (existing.sizeBytes !== Number(blob.size_bytes) || existing.sha256 !== blob.sha256) {
      throw new Error(`目标对象冲突，拒绝覆盖：${key}`);
    }
  } else {
    await target.putFile(key, sourceFile, {
      sizeBytes: stat.size,
      payloadHash: blob.sha256,
      contentType: blob.mime_type || 'application/octet-stream',
      timeoutMs,
    });
  }

  const verified = await objectState(target, key, timeoutMs);
  if (!verified.exists
    || verified.sizeBytes !== Number(blob.size_bytes)
    || verified.sha256 !== blob.sha256) {
    throw new Error(`MinIO 回读校验失败：${key}`);
  }

  const updated = await client.query(`
    UPDATE evidence_blobs
    SET storage_driver = $1, storage_bucket = $2, storage_key = $3
    WHERE id = $4
      AND storage_driver = 'local'
      AND deleted_at IS NULL
    RETURNING id`, [
    target.driver,
    target.bucket || null,
    key,
    blob.id,
  ]);
  if (!updated.rowCount) throw new Error(`数据库存储状态已变化，拒绝覆盖：${blob.id}`);
  return { status: existing.exists ? 'reused_verified' : 'migrated' };
}

module.exports = {
  migrateBlob,
  objectState,
  sha256File,
  transferTimeoutMs,
};
