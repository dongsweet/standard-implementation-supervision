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

test('resubmits a rejected evidence item and clears its previous approval', async () => {
  const statements = [];
  const client = transactionClient((statement, values) => {
    statements.push({ statement, values });
    if (statement.startsWith('SELECT id, status FROM evidence_materials')) {
      return { rows: [ { id: 'evidence-1', status: 'rejected' } ], rowCount: 1 };
    }
    if (statement.startsWith('UPDATE evidence_materials SET status')) {
      return { rows: [ { id: 'evidence-1', status: 'pending_review' } ], rowCount: 1 };
    }
    if (statement.startsWith('INSERT INTO audit_logs')) return { rows: [], rowCount: 1 };
    throw new Error(`Unexpected query: ${statement}`);
  });
  const repository = new EvidenceRepository({ async connect() { return client; } });
  const result = await repository.review({
    projectId: 'project-1',
    evidenceId: 'evidence-1',
    status: 'pending_review',
    actorId: 'user-1',
  });
  assert.equal(result.status, 'pending_review');
  const update = statements.find(call => call.statement.startsWith('UPDATE evidence_materials SET status'));
  assert.deepEqual(update.values, [ 'evidence-1', 'project-1', 'pending_review', false, 'user-1', true ]);
  assert.match(update.statement, /WHEN \$6 THEN NULL/);
  const audit = statements.find(call => call.statement.startsWith('INSERT INTO audit_logs'));
  assert.match(audit.values[1], /resubmit_review/);
  assert.deepEqual(JSON.parse(audit.values[3]), {
    previousStatus: 'rejected',
    status: 'pending_review',
  });
});

test('does not resubmit evidence that is not rejected', async () => {
  const client = transactionClient((statement) => {
    if (statement.startsWith('SELECT id, status FROM evidence_materials')) {
      return { rows: [ { id: 'evidence-1', status: 'active' } ], rowCount: 1 };
    }
    throw new Error(`Unexpected query: ${statement}`);
  });
  const repository = new EvidenceRepository({ async connect() { return client; } });
  await assert.rejects(
    () => repository.review({
      projectId: 'project-1',
      evidenceId: 'evidence-1',
      status: 'pending_review',
      actorId: 'user-1',
    }),
    error => error.code === 'INVALID_REVIEW_TRANSITION',
  );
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
    if (statement.startsWith('SELECT b.*, a.preview_storage_driver')
      && statement.includes('LEFT JOIN evidence_preview_assets')) {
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
  const cleanup = statements.find(call =>
    call.statement.startsWith('SELECT b.*, a.preview_storage_driver'));
  assert.match(cleanup.statement, /evidence_preview_assets/);
  assert.match(cleanup.statement, /FOR UPDATE OF b/);
  assert.doesNotMatch(cleanup.statement, /FOR UPDATE$\)/);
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

test('batch move updates all selected files in one transaction', async () => {
  const statements = [];
  const client = transactionClient((statement, values) => {
    statements.push({ statement, values });
    if (statement.startsWith('SELECT id, evidence_kind FROM evidence_materials')) {
      return { rows: [ { id: 'evidence-1', evidence_kind: 'file' }, { id: 'evidence-2', evidence_kind: 'file' } ], rowCount: 2 };
    }
    if (statement.startsWith('UPDATE evidence_materials SET category_id')) {
      return { rows: [ { id: 'evidence-1' }, { id: 'evidence-2' } ], rowCount: 2 };
    }
    if (statement.startsWith('INSERT INTO audit_logs')) return { rows: [], rowCount: 2 };
    throw new Error(`Unexpected query: ${statement}`);
  });
  const repository = new EvidenceRepository({ async connect() { return client; } });
  const result = await repository.batchMoveEvidence({
    projectId: 'project-1', evidenceIds: [ 'evidence-1', 'evidence-2' ],
    categoryId: 'virtual-folder-1', category: '分支：新疆', cloudCenterId: 'center-1',
    evidencePeriod: null, candidateEligible: false, actorId: 'user-1',
  });
  assert.deepEqual(result, { updated: 2 });
  const update = statements.find(call => call.statement.startsWith('UPDATE evidence_materials SET category_id'));
  assert.deepEqual(update.values, [
    'project-1', 'virtual-folder-1', 'center-1', null, false, [ 'evidence-1', 'evidence-2' ],
  ]);
  assert.match(statements[0].statement, /SELECT id, evidence_kind FROM evidence_materials/);
  assert.ok(statements.some(call => call.statement.startsWith('INSERT INTO audit_logs')));
});

test('batch reject processes pending-review files and skips other statuses', async () => {
  {
    const statements = [];
    const client = transactionClient((statement, values) => {
      statements.push({ statement, values });
      if (statement.startsWith('SELECT id, name, status, evidence_kind')) {
        return {
          rows: [
            { id: 'evidence-1', name: '待审核一', status: 'pending_review', evidence_kind: 'file' },
            { id: 'evidence-2', name: '待审核二', status: 'pending_review', evidence_kind: 'file' },
          ],
          rowCount: 2,
        };
      }
      if (statement.startsWith('UPDATE evidence_materials SET status = \'rejected\'')) {
        return { rows: [ { id: 'evidence-1' }, { id: 'evidence-2' } ], rowCount: 2 };
      }
      if (statement.startsWith('INSERT INTO audit_logs')) return { rows: [], rowCount: 2 };
      throw new Error(`Unexpected query: ${statement}`);
    });
    const repository = new EvidenceRepository({ async connect() { return client; } });
    assert.deepEqual(await repository.batchRejectEvidence({
      projectId: 'project-1', evidenceIds: [ 'evidence-1', 'evidence-2' ], actorId: 'user-1',
    }), { updated: 2, skipped: [] });
    const update = statements.find(call => call.statement.startsWith('UPDATE evidence_materials SET status = \'rejected\''));
    assert.match(update.statement, /WHERE project_id = \$1 AND id = ANY\(\$2::uuid\[\]\)/);
    assert.ok(statements.some(call => /evidence_batch_reject/.test(call.statement)));
  }
  {
    const statements = [];
    const client = transactionClient((statement, values) => {
      statements.push({ statement, values });
      if (statement.startsWith('SELECT id, name, status, evidence_kind')) {
        return {
          rows: [
            { id: 'evidence-1', name: '待审核', status: 'pending_review', evidence_kind: 'file' },
            { id: 'evidence-2', name: '已归档', status: 'archived', evidence_kind: 'file' },
            { id: 'evidence-3', name: '已驳回', status: 'rejected', evidence_kind: 'file' },
          ],
          rowCount: 3,
        };
      }
      if (statement.startsWith('UPDATE evidence_materials SET status = \'rejected\'')) {
        return { rows: [ { id: 'evidence-1' } ], rowCount: 1 };
      }
      if (statement.startsWith('INSERT INTO audit_logs')) return { rows: [], rowCount: 1 };
      throw new Error(`Unexpected query: ${statement}`);
    });
    const repository = new EvidenceRepository({ async connect() { return client; } });
    assert.deepEqual(await repository.batchRejectEvidence({
      projectId: 'project-1', evidenceIds: [ 'evidence-1', 'evidence-2', 'evidence-3' ], actorId: 'user-1',
    }), {
      updated: 1,
      skipped: [
        { id: 'evidence-2', name: '已归档', status: 'archived' },
        { id: 'evidence-3', name: '已驳回', status: 'rejected' },
      ],
    });
    const update = statements.find(call => call.statement.startsWith('UPDATE evidence_materials SET status = \'rejected\''));
    assert.deepEqual(update.values[1], [ 'evidence-1' ]);
    assert.ok(statements.some(call => call.statement.startsWith('INSERT INTO audit_logs')));
  }
});

test('batch archive keeps files and batch delete is all-or-nothing', async () => {
  {
    const statements = [];
    const client = transactionClient((statement, values) => {
      statements.push({ statement, values });
      if (statement.startsWith('SELECT id, status, evidence_kind FROM evidence_materials')) {
        return {
          rows: [
            { id: 'evidence-1', status: 'active', evidence_kind: 'file' },
            { id: 'evidence-2', status: 'rejected', evidence_kind: 'file' },
          ],
          rowCount: 2,
        };
      }
      if (statement.startsWith('UPDATE evidence_materials SET status = \'archived\'')) {
        return { rows: [ { id: 'evidence-1' }, { id: 'evidence-2' } ], rowCount: 2 };
      }
      if (statement.startsWith('INSERT INTO audit_logs')) return { rows: [], rowCount: 2 };
      throw new Error(`Unexpected query: ${statement}`);
    });
    const repository = new EvidenceRepository({ async connect() { return client; } });
    assert.deepEqual(await repository.batchArchiveEvidence({
      projectId: 'project-1', evidenceIds: [ 'evidence-1', 'evidence-2' ], actorId: 'user-1',
    }), { updated: 2 });
    const update = statements.find(call => call.statement.startsWith('UPDATE evidence_materials SET status = \'archived\''));
    assert.match(update.statement, /candidate_eligible = false/);
    assert.ok(statements.some(call => call.statement.startsWith('INSERT INTO audit_logs')));
  }
  {
    const statements = [];
    const client = transactionClient((statement, values) => {
      statements.push({ statement, values });
      if (statement.startsWith('SELECT e.id, e.name, e.code, e.status')) {
        return {
          rows: [
            { id: 'evidence-1', name: '已归档', status: 'archived', evidence_kind: 'file' },
            { id: 'evidence-2', name: '仍待审核', status: 'pending_review', evidence_kind: 'file' },
          ],
          rowCount: 2,
        };
      }
      throw new Error(`Unexpected query: ${statement}`);
    });
    const repository = new EvidenceRepository({ async connect() { return client; } });
    await assert.rejects(() => repository.batchDeleteEvidence({
      projectId: 'project-1', evidenceIds: [ 'evidence-1', 'evidence-2' ], actorId: 'user-1',
    }), error => error.code === 'EVIDENCE_DELETE_STATUS');
    assert.ok(!statements.some(call => call.statement.startsWith('DELETE FROM evidence_materials')));
  }
});

test('exposes archive, delete, batch selection, move, and rename controls', () => {
  const router = fs.readFileSync(path.join(root, 'app/router.js'), 'utf8');
  const controller = fs.readFileSync(path.join(root, 'app/controller/evidence.js'), 'utf8');
  const service = fs.readFileSync(path.join(root, 'app/service/evidence.js'), 'utf8');
  const view = fs.readFileSync(path.join(root, 'app/view/evidence/index.ejs'), 'utf8');
  assert.match(router, /\/evidence\/:evidenceId\/archive/);
  assert.match(router, /\/evidence\/:evidenceId\/delete/);
  assert.match(router, /\/evidence\/:evidenceId\/rename/);
  assert.match(router, /\/evidence\/batch\/move/);
  assert.match(router, /\/evidence\/batch\/reject/);
  assert.match(router, /\/evidence\/batch\/archive/);
  assert.match(router, /\/evidence\/batch\/delete/);
  assert.match(controller, /async archive/);
  assert.match(controller, /async deleteEvidence/);
  assert.match(controller, /async renameEvidence/);
  assert.match(controller, /async batchMove/);
  assert.match(controller, /async batchReject/);
  assert.match(controller, /async batchArchive/);
  assert.match(controller, /async batchDelete/);
  assert.match(service, /async archiveEvidence/);
  assert.match(service, /async deleteRejectedEvidence/);
  assert.match(service, /async renameEvidence/);
  assert.match(service, /async batchMoveEvidence/);
  assert.match(service, /storage\.remove\(blob\.storage_key\)/);
  assert.match(view, /id="evidenceBatchForm"/);
  assert.match(view, /name="evidenceIds"/);
  assert.match(view, /data-evidence-select-all/);
  assert.match(view, /data-evidence-selected-count/);
  assert.match(view, /批量移动窗口加载失败，请刷新页面后重试/);
  assert.match(view, /action="\/evidence\/batch\/move"/);
  assert.match(view, /data-evidence-move-open/);
  assert.match(view, /formaction="\/evidence\/batch\/reject"/);
  assert.match(view, /其他状态自动跳过/);
  assert.match(view, /data-move-search/);
  assert.match(view, /data-move-category/);
  assert.match(view, /role="tree"/);
  assert.match(view, /data-move-tree/);
  assert.match(view, /node\.dataset\.moveNode = ''/);
  assert.match(view, /toggle\.dataset\.moveToggle = ''/);
  assert.match(view, /node\.dataset\.moveParent = parentId/);
  assert.match(view, /node\.dataset\.moveExpanded = 'false'/);
  assert.match(view, /moveCategory\.value = node\?\.dataset\.moveId \|\| ''/);
  assert.match(view, /const applyTreeVisibility = \(\) =>/);
  assert.match(view, /const visible = parentVisible && matchesSearch/);
  assert.match(view, /const appendHierarchy = \(container, childrenByParentMap\) =>/);
  assert.match(view, /appendHierarchy\(moveTree, childrenByParent\);/);
  assert.match(view, /appendHierarchy\(folderMoveTree, folderMoveChildren\);/);
  assert.match(view, /data-move-expand-all/);
  assert.match(view, /data-move-selected-path/);
  assert.match(view, /data-folder-move-selected-path/);
  assert.match(view, /node\.dataset\.movePathLabel = optionLabel\(category\)/);
  assert.match(view, /querySelector\('\[data-move-expand-all\]'\)\?\.addEventListener\('click'/);
  assert.match(view, /const loadMoveTree = async \(\) =>/);
  assert.match(view, /fetch\('\/api\/evidence\/categories'/);
  assert.match(view, /await loadMoveTree\(\)/);
  assert.match(view, /const renderMoveTree = categories =>/);
  assert.match(view, /const moveEvidenceCenters =/);
  assert.match(view, /moveEvidenceCenters\.find/);
  assert.match(view, /data-folder-move-open/);
  assert.match(view, /id="evidenceFolderMoveModal"/);
  assert.match(view, /data-folder-move-form/);
  assert.match(view, /data-folder-move-tree/);
  assert.match(view, /renderFolderMoveTree/);
  assert.match(view, /!forbidden\.has\(category\.id\)/);
  assert.match(view, /folderMoveForm\?\.addEventListener\('submit'/);
  assert.match(view, /setExpandedState\(node, false\)/);
  assert.match(view, /虚拟目录 · \$\{parent\?\.name \|\| ''\}/);
  assert.match(view, /node\.setAttribute\('aria-level', String\(pathIds\.length\)\)/);
  assert.match(view, /node\.style\.paddingLeft = `calc\(\.35rem \+ \$\{Math\.max\(0, pathIds\.length - 1\)\} \* 1\.2rem\)`/);
  assert.match(view, /empty\.textContent = '没有匹配的目录'/);
  assert.match(view, /const hasChildren = categories\.some/);
  assert.match(view, /formaction="\/evidence\/batch\/archive"/);
  assert.match(view, /formaction="\/evidence\/batch\/delete"/);
  assert.match(view, /<% if \(canReview\) \{ %>\s*<div class="modal fade" id="evidenceMoveModal"/);
  assert.doesNotMatch(view, /id="evidenceRenameModal"/);
  assert.doesNotMatch(view, /data-evidence-rename/);
  assert.match(view, /id="evidenceMetadata<%= row\.id\.replace\(/);
  assert.match(view, /编辑证据信息/);
  assert.match(view, /name="name" maxlength="500" required value="<%= row\.name %>"/);
  assert.match(view, /name="sourcePaths" rows="4"/);
  assert.match(view, /创建快捷方式/);
  assert.match(view, /action="\/evidence\/<%= row\.id %>\/archive"/);
  assert.match(view, /action="\/evidence\/<%= row\.id %>\/delete"/);
  assert.match(view, /row\.status === 'rejected'/);
  assert.match(view, /重新提交审核/);
  assert.match(view, /value="pending_review"/);
  assert.match(view, /\['rejected', 'archived'\]\.includes\(row\.status\)/);
  assert.match(view, /原始来源目录不会被修改/);
});
