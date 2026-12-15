'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const EvidenceRepository = require('../app/repository/evidence');
const {
  MAX_SEARCH_TERMS,
  searchTermPatterns,
  splitSearchTerms,
} = require('../app/lib/evidenceSearch');

function recordingRepository() {
  const calls = [];
  const repository = new EvidenceRepository({
    async query(sql, values = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      calls.push({ statement, values });
      if (statement.startsWith('SELECT count(*)')) return { rows: [ { total: 0 } ] };
      return { rows: [] };
    },
  });
  return { repository, calls };
}

test('splits multiple keywords on spaces, including full-width spaces', () => {
  assert.deepEqual(splitSearchTerms('  风险  评估\u3000报告 '), [ '风险', '评估', '报告' ]);
  assert.deepEqual(splitSearchTerms(''), []);
  assert.deepEqual(splitSearchTerms(null), []);
  assert.equal(splitSearchTerms(Array.from({ length: 20 }, (_, index) => `k${index}`).join(' ')).length, MAX_SEARCH_TERMS);
});

test('keeps 和 and 与 equivalence per keyword', () => {
  assert.deepEqual(searchTermPatterns('风险评估和监控'), [ '%风险评估和监控%', '%风险评估_监控%' ]);
  assert.deepEqual(searchTermPatterns('A与B'), [ '%A与B%', '%A_B%' ]);
});

test('evidence list requires every keyword to match (AND)', async () => {
  const { repository, calls } = recordingRepository();
  await repository.list({ projectId: 'project-1', search: '风险 评估' });
  const statement = calls[0].statement;
  assert.equal((statement.match(/e\.name ILIKE/g) || []).length, 2);
  assert.match(statement, /\) AND \(/);
  assert.deepEqual(calls[0].values, [ 'project-1', '%风险%', '%评估%' ]);
});

test('answer evidence picker requires every keyword to match (AND)', async () => {
  const { repository, calls } = recordingRepository();
  await repository.listOptions('project-1', '风险 评估', 50, { curatedOnly: true });
  const statement = calls[0].statement;
  assert.match(statement, /e\.name ILIKE \$2/);
  assert.match(statement, /e\.name ILIKE \$4/);
  assert.match(statement, /\) AND \(/);
  assert.deepEqual(calls[0].values, [
    'project-1', '%风险%', '%风险%', '%评估%', '%评估%', 50,
  ]);
});
