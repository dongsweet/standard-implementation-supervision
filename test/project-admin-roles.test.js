'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ProjectRepository = require('../app/repository/project');

function createClient({ currentAdmin = true, remainingAdmins = 1 } = {}) {
  const calls = [];
  return {
    calls,
    client: {
      async query(sql, values = []) {
        const statement = sql.replace(/\s+/g, ' ').trim();
        calls.push({ statement, values });
        if ([ 'BEGIN', 'COMMIT', 'ROLLBACK' ].includes(statement)) return { rows: [], rowCount: 0 };
        if (statement.startsWith('SELECT id FROM projects WHERE id = $1 FOR UPDATE')) {
          return { rows: [ { id: values[0] } ], rowCount: 1 };
        }
        if (statement.startsWith('SELECT id FROM users WHERE id = $1')) {
          return { rows: [ { id: values[0] } ], rowCount: 1 };
        }
        if (statement.startsWith('SELECT 1 FROM user_roles ur JOIN roles r')) {
          return { rows: currentAdmin ? [ { '?column?': 1 } ] : [], rowCount: currentAdmin ? 1 : 0 };
        }
        if (statement.startsWith('SELECT count(*)::integer AS count')) {
          return { rows: [ { count: remainingAdmins } ], rowCount: 1 };
        }
        if (statement.startsWith('DELETE FROM user_roles') || statement.startsWith('DELETE FROM chapter_responsibilities')) {
          return { rows: [], rowCount: 1 };
        }
        if (statement.startsWith('INSERT INTO user_roles')) return { rows: [], rowCount: 1 };
        throw new Error('Unexpected query: ' + statement);
      },
      release() {},
    },
  };
}

test('can assign multiple project administrators through member roles', async () => {
  const { client, calls } = createClient({ currentAdmin: false });
  const repository = new ProjectRepository({ connect: async () => client });
  await repository.setProjectMember({ projectId: 'project-1', userId: 'second-admin', roleCode: 'project_admin' });
  assert.ok(calls.some(call => call.statement.startsWith('INSERT INTO user_roles')));
  assert.ok(calls.some(call => call.statement === 'COMMIT'));
});

test('does not demote the last active project administrator', async () => {
  const { client } = createClient({ currentAdmin: true, remainingAdmins: 0 });
  const repository = new ProjectRepository({ connect: async () => client });
  await assert.rejects(
    repository.setProjectMember({ projectId: 'project-1', userId: 'last-admin', roleCode: 'operator' }),
    error => error.code === 'LAST_PROJECT_ADMIN',
  );
});

test('does not remove the last active project administrator', async () => {
  const { client } = createClient({ currentAdmin: true, remainingAdmins: 0 });
  const repository = new ProjectRepository({ connect: async () => client });
  await assert.rejects(
    repository.removeProjectMember('project-1', 'last-admin'),
    error => error.code === 'LAST_PROJECT_ADMIN',
  );
});

test('removes an administrator when another active administrator remains', async () => {
  const { client, calls } = createClient({ currentAdmin: true, remainingAdmins: 1 });
  const repository = new ProjectRepository({ connect: async () => client });
  await repository.removeProjectMember('project-1', 'admin-1');
  assert.ok(calls.some(call => call.statement.startsWith('DELETE FROM user_roles')));
  assert.ok(calls.some(call => call.statement === 'COMMIT'));
});

test('project visibility and listing use member roles instead of the legacy single manager field', async () => {
  let statement;
  const repository = new ProjectRepository({
    async query(sql) {
      statement = sql.replace(/\s+/g, ' ').trim();
      return { rows: [] };
    },
  });
  await repository.listProjects('user-1');
  assert.match(statement, /admin_role\.code = 'project_admin'/);
  assert.match(statement, /project_admin_names/);
  assert.doesNotMatch(statement, /project_manager_id/);
});

test('management page keeps only member-role administration and explains multiple admins', () => {
  const root = path.join(__dirname, '../app/view');
  const manage = fs.readFileSync(path.join(root, 'projects/manage.ejs'), 'utf8');
  const index = fs.readFileSync(path.join(root, 'projects/index.ejs'), 'utf8');
  assert.doesNotMatch(manage, /projectManagerModal/);
  assert.doesNotMatch(manage, /指定管理员/);
  assert.match(manage, /可分别添加多名“项目管理员”/);
  assert.match(manage, /<option value="project_admin">项目管理员<\/option>/);
  assert.match(index, /初始项目管理员（可选）/);
  assert.match(index, /project_admin_names/);
});
