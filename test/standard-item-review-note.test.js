'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Repository = require('../app/repository/jointReview');

test('saves an expert review note only for a standard item in the current project', async () => {
  const calls = [];
  const pool = {
    async query(sql, values = []) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      calls.push({ statement, values });
      if (statement.startsWith('SELECT 1 FROM project_standard_items')) return { rowCount: 1, rows: [ { '?column?': 1 } ] };
      if (statement.startsWith('INSERT INTO standard_item_review_notes')) {
        return { rowCount: 1, rows: [ {
          project_id: 'project-1', standard_item_id: 'item-1', note: values[2], updated_by: values[3],
        } ] };
      }
      throw new Error('Unexpected query: ' + statement);
    },
  };
  const repository = new Repository(pool);
  const result = await repository.saveStandardItemReviewNote({
    projectId: 'project-1', standardItemId: 'item-1', note: '专家确认适用', userId: 'user-1',
  });
  assert.equal(result.note, '专家确认适用');
  const upsert = calls.at(-1);
  assert.match(upsert.statement, /ON CONFLICT \(project_id, standard_item_id\) DO UPDATE/);
  assert.deepEqual(upsert.values, [ 'project-1', 'item-1', '专家确认适用', 'user-1' ]);
});

test('rejects an expert review note when the item is outside the current project', async () => {
  const repository = new Repository({
    async query(sql) {
      assert.match(String(sql), /SELECT 1 FROM project_standard_items/);
      return { rowCount: 0, rows: [] };
    },
  });
  const result = await repository.saveStandardItemReviewNote({
    projectId: 'project-1', standardItemId: 'item-outside', note: '专家意见', userId: 'user-1',
  });
  assert.equal(result, null);
});
