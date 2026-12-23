'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const EvidenceRepository = require('../app/repository/evidence');

test('lists evidence only within the selected project with current version metadata', async () => {
  const calls = [];
  const repository = new EvidenceRepository({
    async query(sql, values = []) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      calls.push({ statement, values });
      if (statement.startsWith('SELECT count(*)')) return { rows: [ { total: 1 } ], rowCount: 1 };
      return { rows: [ {
        id: 'evidence-1', evidence_kind: 'file', status: 'active',
        current_version_id: 'version-1', original_filename: 'proof.pdf',
      } ], rowCount: 1 };
    },
  });
  const result = await repository.list({
    projectId: 'project-1', search: 'proof', status: 'active', page: 1, pageSize: 20,
  });
  assert.equal(result.total, 1);
  assert.match(calls[0].statement, /e\.project_id = \$1/);
  assert.match(calls[0].statement, /e\.status = \$2/);
  assert.match(calls[0].statement, /e\.name ILIKE \$3/);
  assert.match(calls[1].statement, /v\.is_current = true/);
  assert.match(calls[1].statement, /e\.copied_from_evidence_id/);
  assert.match(calls[1].statement, /src\.name AS copied_from_name/);
  assert.match(calls[1].statement, /src\.code AS copied_from_code/);
  assert.match(calls[1].statement, /LEFT JOIN evidence_materials src ON src\.id = e\.copied_from_evidence_id/);
  assert.deepEqual(calls[1].values, [ 'project-1', 'active', '%proof%', 20, 0 ]);
});

test('creates a blob, evidence record, version, and audit in one transaction', async () => {
  const statements = [];
  const client = {
    async query(sql, values = []) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      statements.push({ statement, values });
      if ([ 'BEGIN', 'COMMIT', 'ROLLBACK' ].includes(statement)) return { rows: [], rowCount: 0 };
      if (statement.startsWith('INSERT INTO evidence_blobs')) {
        return { rows: [ { id: 'blob-1', sha256: values[0] } ], rowCount: 1 };
      }
      if (statement.startsWith('INSERT INTO evidence_materials')) {
        return { rows: [ { id: 'evidence-1', code: 'EV-000001', name: values[3], status: 'pending_review' } ], rowCount: 1 };
      }
      if (statement.startsWith('INSERT INTO evidence_versions')) {
        return { rows: [ { id: 'version-1', evidence_id: values[0], version_no: 1 } ], rowCount: 1 };
      }
      if (statement.startsWith('INSERT INTO evidence_aliases')) return { rows: [], rowCount: 1 };
      if (statement.startsWith('INSERT INTO audit_logs')) return { rows: [], rowCount: 1 };
      throw new Error('Unexpected query: ' + statement);
    },
    release() {},
  };
  const repository = new EvidenceRepository({ async connect() { return client; } });
  const result = await repository.createFileEvidence({
    projectId: 'project-1',
    name: '证据一',
    sourcePaths: [ '原始目录/证据一.pdf' ],
    actorId: 'user-1',
    file: { originalFilename: 'proof.pdf', sizeBytes: 10 },
    blob: {
      sha256: 'a'.repeat(64), sizeBytes: 10, mimeType: 'application/pdf',
      storageDriver: 'local', storageBucket: null,
      storageKey: `evidence-blobs/sha256/aa/${'a'.repeat(64)}`,
    },
  });
  assert.equal(result.id, 'evidence-1');
  assert.equal(result.version.id, 'version-1');
  assert.equal(statements[0].statement, 'BEGIN');
  const insertMaterial = statements.find(call => call.statement.startsWith('INSERT INTO evidence_materials'));
  assert.match(insertMaterial.statement, /import_source_paths/);
  assert.match(insertMaterial.statement, /COALESCE\(\$3, 'EV-' \|\| lpad\(nextval\('evidence_material_code_seq'\)::text, 6, '0'\)\)/);
  assert.equal(insertMaterial.values[13], JSON.stringify([ '原始目录/证据一.pdf' ]));
  assert.ok(statements.some(call => call.statement.startsWith('INSERT INTO audit_logs')));
  assert.equal(statements.at(-1).statement, 'COMMIT');
});

test('migration adds a sequence-backed EV evidence code', () => {
  const migration = fs.readFileSync(
    path.join(__dirname, '../db/migrations/064_evidence_material_code_sequence.js'),
    'utf8'
  );
  assert.match(migration, /createSequence\('evidence_material_code_seq'/);
  assert.match(migration, /'EV-' \|\| lpad\(nextval\('evidence_material_code_seq'\)::text, 6, '0'\)/);
  assert.match(migration, /alterColumn\('evidence_materials', 'code'/);
});

test('replaces an evidence file by creating a new current version and keeping the old version', async () => {
  const statements = [];
  const client = {
    async query(sql, values = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      statements.push({ statement, values });
      if ([ 'BEGIN', 'COMMIT', 'ROLLBACK' ].includes(statement)) return { rows: [], rowCount: 0 };
      if (statement.startsWith('SELECT e.id, e.name, e.status, e.content_hash')) {
        return { rows: [ {
          id: 'evidence-1', name: '原证据', status: 'active', content_hash: 'a'.repeat(64),
          current_sha256: 'a'.repeat(64),
          import_source_paths: [ '原始目录/原文件.pdf' ],
          current_version_id: 'version-1', current_version_no: 1,
          current_blob_id: 'blob-1', current_original_filename: '原文件.pdf',
        } ], rowCount: 1 };
      }
      if (statement.startsWith('INSERT INTO evidence_blobs')) {
        return { rows: [ { id: 'blob-2', sha256: values[0] } ], rowCount: 1 };
      }
      if (statement.startsWith('SELECT COALESCE(MAX(version_no)')) {
        return { rows: [ { version_no: 2 } ], rowCount: 1 };
      }
      if (statement.startsWith('UPDATE evidence_versions')) return { rows: [], rowCount: 1 };
      if (statement.startsWith('INSERT INTO evidence_versions')) {
        return { rows: [ { id: 'version-2', evidence_id: values[0], version_no: values[2], is_current: true } ], rowCount: 1 };
      }
      if (statement.startsWith('UPDATE evidence_materials')) {
        return { rows: [ { id: 'evidence-1', status: 'pending_review', content_hash: values[1] } ], rowCount: 1 };
      }
      if (statement.startsWith('INSERT INTO evidence_aliases')) return { rows: [], rowCount: 1 };
      if (statement.startsWith('INSERT INTO audit_logs')) return { rows: [], rowCount: 1 };
      throw new Error('Unexpected query: ' + statement);
    },
    release() {},
  };
  const repository = new EvidenceRepository({ async connect() { return client; } });
  const result = await repository.replaceFile({
    projectId: 'project-1',
    evidenceId: 'evidence-1',
    actorId: 'user-1',
    file: { originalFilename: '新文件.pdf', sizeBytes: 20 },
    blob: {
      sha256: 'b'.repeat(64), sizeBytes: 20, mimeType: 'application/pdf',
      storageDriver: 'local', storageBucket: null,
      storageKey: `evidence-blobs/sha256/bb/${'b'.repeat(64)}`,
    },
  });
  assert.equal(result.version.id, 'version-2');
  assert.equal(result.version.version_no, 2);
  assert.equal(result.previousVersionId, 'version-1');
  assert.equal(statements[0].statement, 'BEGIN');
  const oldVersion = statements.find(call => call.statement.startsWith('UPDATE evidence_versions'));
  assert.match(oldVersion.statement, /SET is_current = false/);
  assert.deepEqual(oldVersion.values, [ 'version-1' ]);
  const update = statements.find(call => call.statement.startsWith('UPDATE evidence_materials'));
  assert.match(update.statement, /status = 'pending_review'/);
  assert.match(update.statement, /approved_by = NULL/);
  assert.match(update.statement, /approved_at = NULL/);
  assert.equal(update.values[1], 'b'.repeat(64));
  assert.ok(statements.some(call => call.statement.startsWith('INSERT INTO audit_logs')
    && call.values[1] === 'evidence_replace_file'));
  assert.equal(statements.at(-1).statement, 'COMMIT');
});

test('copies evidence into a new directory record while reusing its current blob', async () => {
  const statements = [];
  const client = {
    async query(sql, values = []) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      statements.push({ statement, values });
      if ([ 'BEGIN', 'COMMIT', 'ROLLBACK' ].includes(statement)) return { rows: [], rowCount: 0 };
      if (statement.startsWith('SELECT e.*, v.blob_id')) {
        return { rows: [ {
          id: 'source-1', code: 'STAGE-E0001', name: '证据截图.jpg', evidence_kind: 'file',
          status: 'active', metadata: { systemType: 'package_member', packageMemberId: 'member-1' },
          import_source_paths: [ '原始目录/证据截图.jpg' ], content_hash: 'a'.repeat(64),
          storage_key: `evidence-blobs/sha256/aa/${'a'.repeat(64)}`, blob_id: 'blob-1',
          original_filename: '证据截图.jpg',
        } ], rowCount: 1 };
      }
      if (statement.startsWith('SELECT id,name,is_active,is_virtual')) {
        return { rows: [ { id: 'category-2', name: '另一目录', is_active: true, is_virtual: false } ], rowCount: 1 };
      }
      if (statement.startsWith('SELECT id FROM evidence_materials WHERE project_id=$1 AND category_id=$2')) {
        return { rows: [], rowCount: 0 };
      }
      if (statement.startsWith('INSERT INTO evidence_materials')) {
        return { rows: [ { id: 'copy-1', status: 'pending_review' } ], rowCount: 1 };
      }
      if (statement.startsWith('INSERT INTO evidence_versions')) return { rows: [ { id: 'version-copy-1' } ], rowCount: 1 };
      if (statement.startsWith('INSERT INTO evidence_aliases')) return { rows: [], rowCount: 1 };
      if (statement.startsWith('INSERT INTO audit_logs')) return { rows: [], rowCount: 1 };
      throw new Error('Unexpected query: ' + statement);
    },
    release() {},
  };
  const repository = new EvidenceRepository({ async connect() { return client; } });
  const result = await repository.copyEvidence({
    projectId: 'project-1', evidenceId: 'source-1', categoryId: 'category-2',
    category: '另一目录', actorId: 'user-1', candidateEligible: false,
  });
  assert.equal(result.id, 'copy-1');
  assert.equal(result.sourceEvidenceId, 'source-1');
  const insertMaterial = statements.find(call => call.statement.startsWith('INSERT INTO evidence_materials'));
  assert.match(insertMaterial.statement, /copied_from_evidence_id/);
  assert.match(insertMaterial.statement, /'pending_review'/);
  assert.deepEqual(insertMaterial.values.slice(-2), [ false, 'source-1' ]);
  const insertVersion = statements.find(call => call.statement.startsWith('INSERT INTO evidence_versions'));
  assert.match(insertVersion.statement, /SELECT \$1,blob_id,1,original_filename/);
  assert.match(insertVersion.statement, /evidence_id=\$3 AND is_current=true/);
  assert.doesNotMatch(insertVersion.statement, /change_note/);
  assert.equal(statements.at(-1).statement, 'COMMIT');
});

test('resolves the answer standard item for chapter-scoped authorization', async () => {
  const repository = new EvidenceRepository({
    async query(sql, values = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      assert.match(statement, /FROM project_standard_answers a/);
      assert.match(statement, /a\.project_id = \$2/);
      assert.deepEqual(values, [ values[0], 'project-1' ]);
      if (values[0] === 'answer-1') {
        return { rows: [ { id: 'answer-1', project_id: 'project-1', standard_item_id: 'item-6' } ], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  });
  const answer = await repository.findAnswerContext('answer-1', 'project-1');
  assert.equal(answer.standard_item_id, 'item-6');
  assert.equal(await repository.findAnswerContext('answer-x', 'project-1'), null);
});

test('links only active evidence to an answer and pins the current version', async () => {
  const statements = [];
  const client = {
    async query(sql, values = []) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      statements.push({ statement, values });
      if ([ 'BEGIN', 'COMMIT', 'ROLLBACK' ].includes(statement)) return { rows: [], rowCount: 0 };
      if (statement.startsWith('SELECT id FROM project_standard_answers')) return { rows: [ { id: values[0] } ], rowCount: 1 };
      if (statement.startsWith('SELECT e.id, v.id AS version_id')) return { rows: [ { id: 'evidence-1', version_id: 'version-1' } ], rowCount: 1 };
      if (statement.startsWith('INSERT INTO answer_evidence')) return { rows: [], rowCount: 1 };
      if (statement.startsWith('INSERT INTO audit_logs')) return { rows: [], rowCount: 1 };
      throw new Error('Unexpected query: ' + statement);
    },
    release() {},
  };
  const repository = new EvidenceRepository({ async connect() { return client; } });
  const result = await repository.linkAnswer({
    answerId: 'answer-1', projectId: 'project-1', evidenceId: 'evidence-1', actorId: 'user-1',
  });
  assert.equal(result.version_id, 'version-1');
  const evidenceLookup = statements.find(call => call.statement.startsWith('SELECT e.id, v.id AS version_id'));
  assert.match(evidenceLookup.statement, /e\.status = 'active'/);
  const link = statements.find(call => call.statement.startsWith('INSERT INTO answer_evidence'));
  assert.deepEqual(link.values, [ 'answer-1', 'evidence-1', 'version-1' ]);
});
