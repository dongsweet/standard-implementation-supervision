'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const EvidenceRepository = require('../app/repository/evidence');

const root = path.join(__dirname, '..');

function transactionClient(handler) {
  return {
    async query(sql, values = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      if ([ 'BEGIN', 'COMMIT', 'ROLLBACK' ].includes(statement)) {
        return { rows: [], rowCount: 0 };
      }
      return handler(statement, values);
    },
    release() {},
  };
}

test('archives evidence without deleting its versions, blobs, or sources', async () => {
  const statements = [];
  const client = transactionClient((statement, values) => {
    statements.push({ statement, values });
    if (statement.startsWith('SELECT id, name, status, evidence_kind, candidate_eligible')) {
      return {
        rows: [ {
          id: 'evidence-1', name: '测试证据', status: 'rejected',
          evidence_kind: 'file', candidate_eligible: true,
        } ],
        rowCount: 1,
      };
    }
    if (statement.startsWith('UPDATE evidence_materials SET status = \'archived\'')) {
      return { rows: [ { id: 'evidence-1', status: 'archived', candidate_eligible: false } ], rowCount: 1 };
    }
    if (statement.startsWith('INSERT INTO audit_logs')) return { rows: [], rowCount: 1 };
    throw new Error(`Unexpected query: ${statement}`);
  });
  const repository = new EvidenceRepository({ async connect() { return client; } });
  const result = await repository.archiveEvidence({
    projectId: 'project-1', evidenceId: 'evidence-1', actorId: 'user-1',
  });
  assert.equal(result.status, 'archived');
  assert.equal(result.candidate_eligible, false);
  assert.match(statements.find(call => call.statement.startsWith('UPDATE evidence_materials')).statement,
    /candidate_eligible = false/);
  const audit = statements.find(call => call.statement.startsWith('INSERT INTO audit_logs'));
  assert.match(audit.values[1], /evidence_archive/);
  assert.deepEqual(JSON.parse(audit.values[3]), {
    previousStatus: 'rejected', status: 'archived', preservedBlob: true,
  });
});

test('deletes only rejected unreferenced evidence and returns orphan objects', async () => {
  const statements = [];
  const blob = {
    id: 'blob-1', storage_driver: 's3', storage_bucket: 'bucket-1',
    storage_key: `evidence-blobs/sha256/aa/${'a'.repeat(64)}`,
    sha256: 'a'.repeat(64), size_bytes: 42,
  };
  const client = transactionClient((statement, values) => {
    statements.push({ statement, values });
    if (statement.startsWith('SELECT e.id, e.name, e.code, e.status')) {
      return {
        rows: [ {
          id: 'evidence-1', name: '误传证据', code: 'TEMP-1', status: 'rejected',
          evidence_kind: 'file', candidate_eligible: true, content_hash: blob.sha256,
          import_source_paths: [ 'source/original/file.pdf' ],
        } ],
        rowCount: 1,
      };
    }
    if (statement.startsWith('SELECT (SELECT count(*)::integer FROM evidence_package_members')) {
      return {
        rows: [ {
          package_source_count: 0, answer_count: 0, result_count: 0, descriptor_count: 0,
        } ],
        rowCount: 1,
      };
    }
    if (statement.startsWith('SELECT DISTINCT b.* FROM evidence_versions')) {
      return { rows: [ blob ], rowCount: 1 };
    }
    if (statement.startsWith('DELETE FROM evidence_materials')) return { rows: [], rowCount: 1 };
    if (statement.startsWith('SELECT b.* FROM evidence_blobs b WHERE b.id = ANY')) {
      return { rows: [ blob ], rowCount: 1 };
    }
    if (statement.startsWith('DELETE FROM evidence_blobs')) return { rows: [], rowCount: 1 };
    if (statement.startsWith('INSERT INTO audit_logs')) return { rows: [], rowCount: 1 };
    throw new Error(`Unexpected query: ${statement}`);
  });
  const repository = new EvidenceRepository({ async connect() { return client; } });
  const result = await repository.deleteRejectedEvidence({
    projectId: 'project-1', evidenceId: 'evidence-1', actorId: 'user-1',
  });
  assert.deepEqual(result.orphanBlobs, [ blob ]);
  const referenceCheck = statements.find(call =>
    call.statement.startsWith('SELECT (SELECT count(*)::integer FROM evidence_package_members'));
  assert.match(referenceCheck.statement, /answer_evidence/);
  assert.match(referenceCheck.statement, /result_evidence/);
  assert.match(referenceCheck.statement, /descriptor_evidence_links/);
  const cleanup = statements.find(call => call.statement.startsWith('SELECT b.* FROM evidence_blobs b WHERE b.id = ANY'));
  assert.match(cleanup.statement, /evidence_package_members/);
  assert.match(cleanup.statement, /archive_storage_key/);
  assert.match(cleanup.statement, /standard_import_jobs/);
});

test('refuses deletion when evidence is active, pending, or still referenced', async () => {
  for (const scenario of [
    { status: 'active', refs: { package_source_count: 0, answer_count: 0, result_count: 0, descriptor_count: 0 }, code: 'EVIDENCE_DELETE_STATUS' },
    { status: 'pending_review', refs: { package_source_count: 0, answer_count: 0, result_count: 0, descriptor_count: 0 }, code: 'EVIDENCE_DELETE_STATUS' },
    { status: 'rejected', refs: { package_source_count: 0, answer_count: 1, result_count: 0, descriptor_count: 0 }, code: 'EVIDENCE_DELETE_REFERENCED' },
    { status: 'archived', refs: { package_source_count: 1, answer_count: 0, result_count: 0, descriptor_count: 0 }, code: 'EVIDENCE_DELETE_REFERENCED' },
  ]) {
    const client = transactionClient(statement => {
      if (statement.startsWith('SELECT e.id, e.name, e.code, e.status')) {
        return {
          rows: [ {
            id: 'evidence-1', name: '证据', code: null, status: scenario.status,
            evidence_kind: 'file', candidate_eligible: true, content_hash: 'a'.repeat(64),
            import_source_paths: [],
          } ],
          rowCount: 1,
        };
      }
      if (statement.startsWith('SELECT (SELECT count(*)::integer FROM evidence_package_members')) {
        return { rows: [ scenario.refs ], rowCount: 1 };
      }
      throw new Error(`Unexpected query: ${statement}`);
    });
    const repository = new EvidenceRepository({ async connect() { return client; } });
    await assert.rejects(
      () => repository.deleteRejectedEvidence({
        projectId: 'project-1', evidenceId: 'evidence-1', actorId: 'user-1',
      }),
      error => error.code === scenario.code
    );
  }
});

test('exposes archive and delete actions with backend reference protection', () => {
  const router = fs.readFileSync(path.join(root, 'app/router.js'), 'utf8');
  const controller = fs.readFileSync(path.join(root, 'app/controller/evidence.js'), 'utf8');
  const service = fs.readFileSync(path.join(root, 'app/service/evidence.js'), 'utf8');
  const view = fs.readFileSync(path.join(root, 'app/view/evidence/index.ejs'), 'utf8');
  assert.match(router, /\/evidence\/:evidenceId\/archive/);
  assert.match(router, /\/evidence\/:evidenceId\/delete/);
  assert.match(controller, /async archive/);
  assert.match(controller, /async deleteEvidence/);
  assert.match(service, /async archiveEvidence/);
  assert.match(service, /async deleteRejectedEvidence/);
  assert.match(service, /storage\.remove\(blob\.storage_key\)/);
  assert.match(view, /action="\/evidence\/<%= row\.id %>\/archive"/);
  assert.match(view, /action="\/evidence\/<%= row\.id %>\/delete"/);
  assert.match(view, /\['rejected', 'archived'\]\.includes\(row\.status\)/);
  assert.match(view, /原始来源目录不会被修改/);
});
