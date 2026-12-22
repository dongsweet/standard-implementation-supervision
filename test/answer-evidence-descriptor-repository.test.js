'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { AnswerEvidenceDescriptorRepository } = require('../app/repository/answerEvidenceDescriptors');

test('reparses legacy descriptor rows and repairs them in place', async () => {
  const queries = [];
  const client = {
    async query(sql, values = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      queries.push({ statement, values });
      if (statement.includes('FROM answer_evidence_descriptors')) {
        return {
          rowCount: 1,
          rows: [ {
            id: 'descriptor-1',
            ordinal: 1,
            value: '6008《事件处理计划》',
            normalized_value: 'objectobject',
            normalized_title: 'objectobject',
            is_active: true,
          } ],
        };
      }
      return { rowCount: 1, rows: [] };
    },
  };
  const repository = new AnswerEvidenceDescriptorRepository({});
  const count = await repository.syncForAnswer(client, {
    answerId: 'answer-1',
    projectId: 'project-1',
    value: '6008《事件处理计划》',
  });
  assert.equal(count, 1);
  assert.ok(queries.some(query => /SET ordinal = ordinal \+ 100000/.test(query.statement)));
  const update = queries.find(query => query.statement.startsWith('UPDATE answer_evidence_descriptors SET value'));
  assert.ok(update);
  assert.equal(update.values[0], 'descriptor-1');
  assert.equal(update.values[1], '6008《事件处理计划》');
  assert.notEqual(update.values[2], 'objectobject');
  assert.equal(queries.filter(query => query.statement.startsWith('INSERT INTO answer_evidence_descriptors')).length, 0);
});

test('keeps same-named evidence aliases as separate candidates', async () => {
  const queries = [];
  const client = {
    async query(sql, values = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      queries.push({ statement, values });
      return { rowCount: 1, rows: [] };
    },
  };
  const repository = new AnswerEvidenceDescriptorRepository({});
  await repository.refreshAliases(client, 'evidence-1', {
    name: '同名证据',
    originalFilename: '同名证据.pdf',
  });
  const insert = queries.find(query => query.statement.startsWith('INSERT INTO evidence_aliases'));
  assert.match(insert.statement, /ON CONFLICT \(alias, evidence_id\) DO NOTHING/);
  assert.doesNotMatch(insert.statement, /DO UPDATE/);
});

test('removes migrated legacy descriptor evidence inside the caller transaction', async () => {
  const queries = [];
  const client = {
    async query(sql, values = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      queries.push({ statement, values });
      if (statement.startsWith('DELETE FROM evidence_materials')) {
        return { rowCount: 4284, rows: [] };
      }
      return { rowCount: 9278, rows: [] };
    },
  };
  const repository = new AnswerEvidenceDescriptorRepository({});
  const removed = await repository.removeLegacyEvidenceDescriptors('project-1', client);
  assert.equal(removed, 4284);
  assert.equal(queries.length, 2);
  assert.match(queries[0].statement, /DELETE FROM answer_evidence/);
  assert.match(queries[1].statement, /DELETE FROM evidence_materials/);
  assert.match(queries[1].statement, /evidence_kind = 'descriptor'/);
  assert.equal(queries.some(query => [ 'BEGIN', 'COMMIT', 'ROLLBACK' ].includes(query.statement)), false);
});

test('resynchronizes a changed answer with stable descriptor identity for unchanged values', async () => {
  const queries = [];
  const client = {
    async query(sql, values = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      queries.push({ statement, values });
      if (statement.includes('FROM answer_evidence_descriptors')) {
        return {
          rowCount: 2,
          rows: [
            { id: 'descriptor-a', ordinal: 1, value: '证据A', normalized_value: '证据a', normalized_title: '证据a', is_active: true },
            { id: 'descriptor-b', ordinal: 2, value: '证据B', normalized_value: '证据b', normalized_title: '证据b', is_active: true },
          ],
        };
      }
      if (statement.startsWith('INSERT INTO answer_evidence_descriptors')) {
        return { rowCount: 1, rows: [ { id: 'descriptor-c' } ] };
      }
      return { rowCount: 1, rows: [] };
    },
  };
  const repository = new AnswerEvidenceDescriptorRepository({});
  await repository.syncForAnswer(client, {
    answerId: 'answer-1',
    projectId: 'project-1',
    value: '证据A\n证据C',
  });
  const updates = queries.filter(query => query.statement.startsWith('UPDATE answer_evidence_descriptors SET value'));
  assert.equal(updates.length, 1);
  assert.equal(updates[0].values[0], 'descriptor-a');
  const insert = queries.find(query => query.statement.startsWith('INSERT INTO answer_evidence_descriptors'));
  assert.ok(insert);
  assert.equal(insert.values[4], '证据C');
  const deactivate = queries.find(query => query.statement.startsWith('UPDATE answer_evidence_descriptors SET is_active = false'));
  assert.ok(deactivate);
  assert.deepEqual(deactivate.values[0], [ 'descriptor-b' ]);
});

test('uses a bounded chapter pattern when ranking evidence sources', async () => {
  const calls = [];
  const pool = {
    async query(sql, values = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      calls.push({ statement, values });
      if (statement.includes('FROM answer_evidence_descriptors')) {
        return { rowCount: 1, rows: [ {
          id: 'descriptor-1', source_chapter_code: '6', source_chapter_name: '系统开发与供应链安全',
        } ] };
      }
      return { rowCount: 0, rows: [] };
    },
  };
  const repository = new AnswerEvidenceDescriptorRepository(pool);
  await repository.suggestions('project-1', 'descriptor-1');
  const candidateQuery = calls[1];
  assert.match(candidateQuery.statement, /source_path ~\* \$5/);
  assert.match(candidateQuery.statement, /a\.alias = \$2::text/);
  assert.match(candidateQuery.statement, /\$3::text IS NOT NULL/);
  assert.match(candidateQuery.statement, /\$5::text IS NOT NULL/);
  assert.match(candidateQuery.statement, /LIMIT \$7::int/);
  assert.match(candidateQuery.statement, /ec\.name AS category_name/);
  assert.match(candidateQuery.statement, /CASE WHEN cp\.id IS NOT NULL THEN '证据库 \/ ' \|\| array_to_string\(cp\.display_parts, ' \/ '\) ELSE NULL END AS category_path/);
  assert.match(candidateQuery.statement, /WHEN code ~ '\^\[0-9\]\{2\}\$' THEN code \|\| ' · ' \|\| name ELSE name END/);
  assert.equal(candidateQuery.values[4], '(^|[^[:alnum:]])6([^[:alnum:]]|$)');
});

test('folder suggestions expose their full evidence category path', async () => {
  const calls = [];
  const pool = {
    async query(sql, values = []) {
      calls.push({ statement: String(sql).replace(/\s+/g, ' ').trim(), values });
      if (String(sql).includes('FROM answer_evidence_descriptors')) {
        return { rows: [ {
          normalized_value: '证据A', evidence_code: '0001',
          normalized_title: '证据A', cloud_center_id: null,
        } ], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  await new AnswerEvidenceDescriptorRepository(pool).folderSuggestions('project-1', 'descriptor-1');
  const folderQuery = calls[1];
  assert.match(folderQuery.statement, /CASE WHEN cp\.id IS NOT NULL THEN '证据库 \/ ' \|\| array_to_string\(cp\.display_parts, ' \/ '\) ELSE NULL END AS category_path/);
  assert.match(folderQuery.statement, /c\.name AS category_name/);
  assert.match(folderQuery.statement, /LEFT JOIN category_paths cp ON cp\.id = c\.id/);
});

test('quick match queries scope chapter and branch answers and load eligible evidence candidates', async () => {
  const calls = [];
  const pool = {
    async query(sql, values = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      calls.push({ statement, values });
      return { rows: [], rowCount: 0 };
    },
  };
  const repository = new AnswerEvidenceDescriptorRepository(pool);
  await repository.quickMatchDescriptors({
    projectId: 'project-1',
    standardVersionId: 'version-1',
    chapterCode: '6',
    branchId: 'branch-1',
  });
  assert.match(calls[0].statement, /pa\.cloud_center_id IS NOT DISTINCT FROM \$4::uuid/);
  assert.deepEqual(calls[0].values, [ 'project-1', 'version-1', '6', 'branch-1' ]);
  await repository.matchCandidates('project-1');
  assert.match(calls[1].statement, /e\.candidate_eligible = true/);
  assert.match(calls[1].statement, /WHERE is_virtual/);
  assert.match(calls[1].statement, /evidence_aliases/);
  assert.match(calls[1].statement, /WHEN code ~ '\^\[0-9\]\{2\}\$' THEN code \|\| ' · ' \|\| name ELSE name END/);
  assert.deepEqual(calls[1].values, [ 'project-1', 12000 ]);
});
