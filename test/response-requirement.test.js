'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { applyResponseRequirementRules } = require('../app/lib/standardResponseRequirement');

test('auto-classifies parent guide items while preserving manual response requirement choices', async () => {
  const calls = [];
  const client = {
    async query(sql, values) {
      calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), values });
      return { rows: [], rowCount: 0 };
    },
  };
  await applyResponseRequirementRules(client, 'version-1');
  assert.equal(calls.length, 2);
  assert.match(calls[0].sql, /response_requirement = 'not_required'/);
  assert.match(calls[0].sql, /response_requirement_source = 'auto'/);
  assert.match(calls[0].sql, /btrim\(COALESCE\(parent\.explanation, ''\)\) <> ''/);
  assert.match(calls[0].sql, /btrim\(COALESCE\(parent\.content, ''\)\) = ''/);
  assert.match(calls[0].sql, /赋.*值/);
  assert.doesNotMatch(calls[0].sql, /\.metadata/);
  assert.match(calls[0].sql, /\^\[a-z\]/);
  assert.match(calls[1].sql, /response_requirement = 'required'/);
  assert.deepEqual(calls.map(call => call.values), [ [ 'version-1' ], [ 'version-1' ] ]);
});

let Service;
try {
  Service = require('../app/service/project');
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND') throw error;
}

test('rejects answer edits for an item marked not required in the catalog', { skip: !Service }, async () => {
  const service = Object.create(Service.prototype);
  Object.defineProperty(service, 'repository', {
    value: {
      async getProjectStandardItemContext() {
        return {
          standard_item_id: 'item-1',
          explanation_snapshot: '云服务商应：',
          content_snapshot: '',
          response_requirement_snapshot: 'not_required',
        };
      },
    },
  });
  Object.defineProperty(service, 'ctx', {
    value: {
      throw(status, message) {
        throw Object.assign(new Error(message), { status });
      },
    },
  });
  await assert.rejects(
    service.saveAnswer('project-1', 'item-1', {
      applicability: 'unspecified',
      status: 'unassessed',
    }, 'user-1'),
    error => error.status === 409 && /规范库中标记为无需应答/.test(error.message),
  );
});
