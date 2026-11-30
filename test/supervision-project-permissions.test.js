'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Repository = require('../app/repository/supervisionDefinition');
let ejs;
try {
  ejs = require('ejs');
} catch {
  ejs = null;
}
const viewRoot = path.join(__dirname, '../app/view');

function plan(overrides = {}) {
  return {
    id: 'plan-1',
    plan_number: 1,
    status: 'active',
    object_name: '终端安全',
    object_category: '运维管理区',
    check_method: '上机查看',
    description: '检查终端安全配置',
    frequency: '每季度',
    access_mode: '现场',
    priority: '重点项',
    centers: [ '总部' ],
    standard_items: [ {
      id: 'item-1', code: '8.1.1', standardNumber: 'STD-001',
      chapterId: 'chapter-owned', chapterCode: '8', chapterName: '负责章节',
    } ],
    can_edit: true,
    ...overrides,
  };
}

test('chapter owner sees project plan page with only project-scoped actions', { skip: !ejs }, async () => {
  const html = await ejs.renderFile(path.join(viewRoot, 'supervision-definitions/index.ejs'), {
    definitions: [ plan() ],
    total: 1,
    page: 1,
    pageCount: 1,
    paginationItems: [ 1 ],
    checkMethodOptions: [ '上机查看' ],
    centerOptions: [ '总部' ],
    objectOptions: [],
    objectCategories: [],
    checkLayerOptions: [],
    frequencyOptions: [],
    user: { roles: [ { code: 'operator', projectId: 'project-1' } ] },
    canWritePlans: true,
    isGlobalPlanScope: false,
    planProjectId: 'project-1',
    csrf: 'test-token',
  });
  assert.match(html, /当前仅显示与项目标准项关联的检查方案/);
  assert.match(html, /新增检查方案/);
  assert.match(html, /data-bs-target="#editDefinitionModal"/);
  assert.doesNotMatch(html, /检查方案去重复核/);
  assert.doesNotMatch(html, /导入检查方案/);
  assert.match(html, /projectId=' \+ encodeURIComponent\(planProjectIdValue\)/);
});

test('plan without edit permission is read-only for the chapter owner', { skip: !ejs }, async () => {
  const html = await ejs.renderFile(path.join(viewRoot, 'supervision-definitions/index.ejs'), {
    definitions: [ plan({ can_edit: false }) ],
    total: 1,
    page: 1,
    pageCount: 1,
    paginationItems: [ 1 ],
    checkMethodOptions: [ '上机查看' ],
    centerOptions: [ '总部' ],
    objectOptions: [],
    objectCategories: [],
    checkLayerOptions: [],
    frequencyOptions: [],
    user: { roles: [ { code: 'operator', projectId: 'project-1' } ] },
    canWritePlans: true,
    isGlobalPlanScope: false,
    planProjectId: 'project-1',
    csrf: 'test-token',
  });
  assert.doesNotMatch(html, /data-bs-target="#editDefinitionModal"/);
  assert.match(html, />详情<\/button>/);
});

test('chapter owner object list is project scoped and read-only', { skip: !ejs }, async () => {
  const html = await ejs.renderFile(path.join(viewRoot, 'supervision-center-objects/index.ejs'), {
    centerObjects: [ {
      id: 'object-1', canonical_name: '终端安全', object_category: '运维管理区',
      centers: [ '总部' ], aliases: [], plan_count: 1, plan_numbers: [ 1 ],
      plans: [ { id: 'plan-1', planNumber: 1, objectName: '终端安全' } ],
      standard_item_count: 1, notes: '',
    } ],
    objectProjectId: 'project-1',
    total: 1,
    page: 1,
    pageCount: 1,
    center: '',
    search: '',
    category: '',
    categoryInput: '',
    view: 'overview',
    centerOptions: [ '总部' ],
    objectCategories: [],
    objectOptions: [],
    user: { roles: [ { code: 'operator', projectId: 'project-1' } ] },
    csrf: 'test-token',
  });
  assert.match(html, /终端安全/);
  assert.match(html, /joint-reviews\?objectId=object-1&amp;projectId=project-1/);
  assert.doesNotMatch(html, /对象去重复核/);
  assert.doesNotMatch(html, /拆分草案/);
  assert.doesNotMatch(html, />整理<\//);
});

test('plan update in project scope preserves links outside the project', async () => {
  const calls = [];
  const projectId = '00000000-0000-0000-0000-000000000001';
  const client = {
    async query(sql, values = []) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      calls.push({ statement, values });
      if ([ 'BEGIN', 'COMMIT', 'ROLLBACK' ].includes(statement)) return { rows: [], rowCount: 0 };
      if (statement.startsWith('SELECT object_name, scope, recognized_object')) {
        return {
          rows: [ {
            object_name: '旧对象', scope: null, recognized_object: true, object_category: '分类',
            check_layer: '技术层面', check_method: '上机查看', description: '旧描述', steps: null,
            frequency: null, access_mode: null, priority: null, reference_result: null,
            reference_materials: null, notes: null-0,
            centers: [ '总部' ], standard_item_ids: [
              '00000000-0000-0000-0000-000000000011',
              '00000000-0000-0000-0000-000000000012',
            ],
          } ], rowCount: 1,
        };
      }
      if (statement.startsWith('SELECT si.id FROM standard_items si JOIN project_standard_items')) {
        return { rows: [ { id: '00000000-0000-0000-0000-000000000011' } ], rowCount: 1 };
      }
      if (statement.startsWith('UPDATE supervision_definitions SET object_name')) return { rows: [ { id: 'plan-1' } ], rowCount: 1 };
      if (statement.startsWith('SELECT standard_item_id::text FROM project_standard_items')) {
        return { rows: [ { standard_item_id: '00000000-0000-0000-0000-000000000011' } ], rowCount: 1 };
      }
      if (statement.startsWith('DELETE FROM supervision_definition_standard_items')) return { rows: [], rowCount: 1 };
      if (statement.startsWith('INSERT INTO supervision_definition_standard_items')) return { rows: [], rowCount: 1 };
      if (statement.startsWith('DELETE FROM supervision_definition_centers')) return { rows: [], rowCount: 1 };
      if (statement.startsWith('INSERT INTO supervision_definition_centers')) return { rows: [], rowCount: 1 };
      if (statement.startsWith('INSERT INTO supervision_object_categories')) return { rows: [ { id: 'category-1' } ], rowCount: 1 };
      if (statement.startsWith('SELECT id, category_id FROM supervision_objects')) return { rows: [ { id: 'object-1', category_id: 'category-1' } ], rowCount: 1 };
      if (statement.startsWith('INSERT INTO supervision_object_aliases')) return { rows: [], rowCount: 1 };
      if (statement.startsWith('UPDATE supervision_definitions SET canonical_object_id')) return { rows: [], rowCount: 1 };
      if (statement.startsWith('UPDATE supervision_definitions SET change_history')) return { rows: [], rowCount: 1 };
      if (statement.startsWith('INSERT INTO audit_logs')) return { rows: [], rowCount: 1 };
      throw new Error('Unexpected query: ' + statement);
    },
    release() {},
  };
  const repository = new Repository({ connect: async () => client });
  await repository.update('plan-1', {
    fields: {
      objectName: '新对象', scope: '', centers: [ '总部' ], recognizedObject: true,
      objectCategory: '分类', checkLayer: '技术层面', checkMethod: '上机查看',
      description: '新描述', steps: '', frequency: '', accessMode: '', priority: '',
      referenceResult: '', referenceMaterials: '', notes: '', normalizedHash: 'a'.repeat(64),
    },
    standardItemIds: [ '00000000-0000-0000-0000-000000000011' ],
  }, 'user-1', { projectId });
  const deleteLinks = calls.find(call => call.statement.startsWith('DELETE FROM supervision_definition_standard_items'));
  assert.match(deleteLinks.statement, /standard_item_id = ANY/);
  assert.deepEqual(deleteLinks.values[1], [ '00000000-0000-0000-0000-000000000011' ]);
});
