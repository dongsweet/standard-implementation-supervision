'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const AuditLogRepository = require('../app/repository/auditLog');

test('lists audit logs with filters and stable pagination', async () => {
  const calls = [];
  const pool = {
    async query(sql, values) {
      calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), values });
      if (calls.length === 1) return { rows: [ { total: 101 } ] };
      return { rows: [ { id: 'log-1', action: 'save_answer', entity_type: 'project_standard_answer', metadata: {} } ] };
    },
  };
  const result = await new AuditLogRepository(pool).list({ action: 'save', entityType: 'answer', search: '账号', page: 3, pageSize: 50 });
  assert.equal(result.page, 3);
  assert.equal(result.pageCount, 3);
  assert.match(calls[0].sql, /l\.action ILIKE/);
  assert.match(calls[1].sql, /LIMIT \$4 OFFSET \$5/);
  assert.deepEqual(calls[1].values.slice(-2), [ 50, 100 ]);
});

test('audit log view is present and redacts no stored JSON content', () => {
  const view = fs.readFileSync(path.join(__dirname, '../app/view/audit-logs/index.ejs'), 'utf8');
  assert.match(view, /审计日志记录账号/);
  assert.match(view, /JSON\.stringify\(log\.metadata/);
});
