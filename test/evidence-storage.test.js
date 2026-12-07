'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {
  LocalStorageProvider,
  normalizeStorageKey,
} = require('../app/lib/storage');

test('local evidence storage writes, reads, heads, copies, and removes objects', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'evidence-storage-'));
  try {
    const storage = new LocalStorageProvider(root);
    await storage.put('evidence-blobs/sha256/ab/file.bin', Buffer.from('evidence'));
    assert.equal((await storage.get('evidence-blobs/sha256/ab/file.bin')).toString(), 'evidence');
    assert.equal((await storage.head('evidence-blobs/sha256/ab/file.bin')).sizeBytes, 8);
    await storage.copy('evidence-blobs/sha256/ab/file.bin', 'evidence-blobs/sha256/cd/copy.bin');
    assert.equal((await storage.get('evidence-blobs/sha256/cd/copy.bin')).toString(), 'evidence');
    await storage.remove('evidence-blobs/sha256/ab/file.bin');
    await assert.rejects(() => storage.get('evidence-blobs/sha256/ab/file.bin'));
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('local evidence storage streams a generated preview file into its object key', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'evidence-storage-preview-'));
  const source = path.join(root, 'source.pdf');
  try {
    await fs.writeFile(source, 'preview-pdf');
    const storage = new LocalStorageProvider(path.join(root, 'objects'));
    await storage.putFile('evidence-previews/sha256/ab/preview.pdf', source, { sizeBytes: 11 });
    assert.equal((await storage.get('evidence-previews/sha256/ab/preview.pdf')).toString(), 'preview-pdf');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('local evidence storage rejects traversal and malformed object keys', async () => {
  assert.throws(() => normalizeStorageKey('../secret'), /无效/);
  assert.throws(() => normalizeStorageKey('/absolute/path'), /无效/);
  assert.throws(() => normalizeStorageKey('evidence/../../secret'), /无效/);
  assert.throws(() => normalizeStorageKey('evidence\\secret'), /无效/);
  const storage = new LocalStorageProvider(path.join(os.tmpdir(), 'evidence-root'));
  assert.throws(() => storage.resolveKey('a/../../outside'), /无效/);
});
