'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
let EvidenceService = null;
try {
  EvidenceService = require('../app/service/evidence');
} catch {
  EvidenceService = null;
}

function createService({ current, repository = {} } = {}) {
  const service = Object.create(EvidenceService.prototype);
  service.ctx = {
    state: { roles: [ { code: 'project_admin', projectId: 'project-1' } ] },
    app: { db: {} },
    throw(status, message) {
      const error = new Error(message);
      error.status = status;
      throw error;
    },
  };
  service.config = { evidence: { maxMb: 50 } };
  Object.defineProperty(service, 'repository', {
    value: {
      findEvidenceForReplacement: async () => current,
      findBlobBySha: async () => null,
      replaceFile: async payload => payload,
      ...repository,
    },
  });
  service.getStorage = async () => ({ driver: 'local', put: async () => {} });
  return service;
}

test('replace file validates the new upload and passes a new blob to the repository', { skip: !EvidenceService }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'evidence-replace-'));
  const filepath = path.join(dir, 'new.pdf');
  const content = Buffer.from('%PDF-1.7\nreplacement\n');
  fs.writeFileSync(filepath, content);
  let received = null;
  const service = createService({
    current: {
      id: 'evidence-1', status: 'active', content_hash: 'old-hash',
      current_sha256: 'old-hash',
      category_id: null, import_source_paths: [],
    },
    repository: {
      replaceFile: async payload => {
        received = payload;
        return payload;
      },
    },
  });
  try {
    const result = await service.replaceFile('project-1', 'evidence-1', {
      filepath,
      filename: 'new.pdf',
    }, 'user-1');
    assert.equal(result.file.originalFilename, 'new.pdf');
    assert.equal(received.blob.sha256, crypto.createHash('sha256').update(content).digest('hex'));
    assert.equal(received.blob.storageKey, `evidence-blobs/sha256/${received.blob.sha256.slice(0, 2)}/${received.blob.sha256}`);
    assert.equal(received.actorId, 'user-1');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('replace file rejects the current content without creating a new version', { skip: !EvidenceService }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'evidence-replace-'));
  const filepath = path.join(dir, 'same.pdf');
  const content = Buffer.from('%PDF-1.7\nsame\n');
  fs.writeFileSync(filepath, content);
  const sha256 = crypto.createHash('sha256').update(content).digest('hex');
  let called = false;
  const service = createService({
    current: {
      id: 'evidence-1', status: 'active', content_hash: sha256,
      current_sha256: sha256,
      category_id: null, import_source_paths: [],
    },
    repository: {
      replaceFile: async () => {
        called = true;
        return null;
      },
    },
  });
  try {
    await assert.rejects(
      () => service.replaceFile('project-1', 'evidence-1', { filepath, filename: 'same.pdf' }, 'user-1'),
      error => error.status === 409 && /相同/.test(error.message),
    );
    assert.equal(called, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
