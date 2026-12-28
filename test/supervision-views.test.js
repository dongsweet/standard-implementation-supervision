'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
let ejs;
try {
  ejs = require('ejs');
} catch {
  ejs = null;
}

const viewRoot = path.join(__dirname, '../app/view');

test('waits for the shared confirmation modal to close before resolving', () => {
  const layout = fs.readFileSync(path.join(viewRoot, 'layout.ejs'), 'utf8');
  assert.match(layout, /window\.confirmAppAction = \(message, title = '请确认'\) => new Promise\(resolve =>/);
  assert.match(layout, /const onConfirm = \(\) => \{[\s\S]*accepted = true;[\s\S]*confirmModal\.hide\(\);/);
  assert.match(layout, /const onHidden = \(\) => \{[\s\S]*resolve\(accepted\);[\s\S]*\};/);
  assert.match(layout, /confirmElement\.addEventListener\('hidden\.bs\.modal', onHidden\)/);
  assert.doesNotMatch(layout, /const onConfirm = \(\) => \{[\s\S]*resolve\(true\);/);
});

test('does not expose the dedupe workbench in the main navigation', () => {
  const layout = fs.readFileSync(path.join(viewRoot, 'layout.ejs'), 'utf8');
  assert.doesNotMatch(layout, /href="\/dedupe"/);
  assert.doesNotMatch(layout, /<p>去重复核<\/p>/);
});

test('keeps the plan list project-neutral, compact, and filterable', () => {
  const planView = fs.readFileSync(path.join(viewRoot, 'supervision-definitions/index.ejs'), 'utf8');
  const executionView = fs.readFileSync(path.join(viewRoot, 'supervision-executions/index.ejs'), 'utf8');
  assert.match(planView, /检查方案是系统级可复用定义/);
  assert.match(planView, /name="search"/);
  assert.match(planView, /id="createNotes"/);
  assert.match(planView, /id="editNotes"/);
  assert.match(planView, /\['方案备注', definition\.notes \|\| '未填写'\]/);
  assert.match(planView, /\['变更记录', \(definition\.change_history \|\| \[\]\)\.map/);
  assert.match(planView, /修订和归并历史由系统自动追加/);
  assert.match(planView, /id="definitionObjectFilter"/);
  assert.match(planView, /name="objectId"/);
  assert.match(planView, /createPlanObjectFilter/);
  assert.match(planView, /输入检查对象、别名或分类筛选/);
  assert.match(planView, /请从检查对象候选中选择/);

  assert.match(planView, /name="priority"/);
  assert.match(planView, /name="checkMethod"/);
  assert.match(planView, /name="scope"/);
  assert.match(planView, /name="centers"/);
  assert.match(planView, /适用机构/);
  assert.match(planView, /<%= centerOption %>/);
  assert.match(planView, /name="status"/);
  assert.match(planView, /buildPageUrl\(pageValue - 1\)/);
  assert.match(planView, /paginationItemsValue\.forEach/);
  assert.match(planView, /class="page-link">…<\/span>/);
  assert.match(planView, /pagination pagination-sm mb-0 flex-nowrap/);
  assert.match(planView, /definitionDetailModal/);
  assert.match(planView, /padStart\(3, '0'\)/);
  assert.match(planView, /<td><strong><%= definition\.object_name %><\/strong><\/td>/);
  assert.doesNotMatch(planView, /<%= definition\.scope \|\| '-' %>/);
  assert.match(planView, /<div style="max-width:34rem; white-space:pre-wrap; overflow-wrap:anywhere; line-height:1\.55"><%= definition\.description %><\/div>/);
  assert.match(planView, /definition\.scope \? \[ \[ '检查范围', definition\.scope \] \] : \[\]/);
  assert.match(planView, /\['对象分类', definition\.object_category \|\| '未指定'\]/);
  assert.match(planView, /\['检查层面', definition\.check_layer \|\| '未指定'\]/);
  assert.doesNotMatch(planView, /范围 \/ 分类 \/ 层面/);
  assert.match(executionView, /当前项目：/);
  assert.match(executionView, /方案编号/);
});

function decodeHtmlAttribute(value) {
  const named = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' };
  return value.replace(/&(#x[\da-f]+|#\d+|amp|quot|apos|lt|gt);/gi, (match, entity) => {
    if (entity[0] !== '#') return named[entity.toLowerCase()];
    const codePoint = entity[1].toLowerCase() === 'x'
      ? Number.parseInt(entity.slice(2), 16)
      : Number.parseInt(entity.slice(1), 10);
    return String.fromCodePoint(codePoint);
  });
}

test('keeps the supervision definition edit payload valid after HTML attribute decoding', { skip: !ejs }, async () => {
  const definition = {
    id: 'plan-1',
    status: 'active',
    object_name: '对象 & "说明" </script>',
    check_method: '证据材料核查',
    description: '检查内容',
    standard_items: [],
  };
  const html = await ejs.renderFile(path.join(viewRoot, 'supervision-definitions/index.ejs'), {
    definitions: [ definition ],
    standardItems: [],
    checkMethodOptions: [],
    user: { roles: [ { code: 'security_admin', projectId: null } ] },
    csrf: 'test-token',
  });
  const attribute = html.match(/data-definition="([^"]*)"/)?.[1];
  assert.ok(attribute);
  assert.deepEqual(JSON.parse(decodeHtmlAttribute(attribute)), definition);
});

test('escapes standard content before placing supervision definitions in script data', { skip: !ejs }, async () => {
  const attackText = '</script><script>alert(1)</script>';
  const html = await ejs.renderFile(path.join(viewRoot, 'supervision-executions/index.ejs'), {
    project: { id: 'project-1', name: '测试项目' },
    user: { roles: [ { projectId: 'project-1', code: 'operator' } ] },
    executions: [],
    definitions: [ {
      id: 'plan-1',
      object_name: '检查对象',
      check_method: '证据材料核查',
      standard_items: [ { id: 'item-1', code: '6.1.1', title: attackText } ],
    } ],
    cloudCenters: [],
    csrf: 'test-token',
  });
  const json = html.match(/const executionDefinitions = ([^;]+);/)?.[1];
  assert.ok(json);
  const definitions = JSON.parse(json);
  assert.equal(definitions[0].standard_items[0].title, attackText);
  assert.equal(html.includes(attackText), false);
  assert.match(html, /heading\.textContent = \[item\.code, item\.title\]/);
});

test('redirects after a plan update without showing a redundant success notice', () => {
  const controller = fs.readFileSync(path.join(__dirname, '../app/controller/supervisionDefinition.js'), 'utf8');
  const updateMethod = controller.match(/async update\(\) \{[\s\S]*?\n  \}/)?.[0] || '';
  assert.match(updateMethod, /this\.ctx\.redirect\('\/supervision-definitions'\);/);
  assert.doesNotMatch(updateMethod, /appendNotice|notice=/);
  assert.doesNotMatch(controller, /监督定义已更新/);
  assert.match(controller, /监督定义已创建/);
});

test('uses branch terminology across supervision and project views', () => {
  const views = [
    'layout.ejs',
    'home/index.ejs',
    'cloud-centers/index.ejs',
    'projects/index.ejs',
    'projects/manage.ejs',
    'supervision-definitions/index.ejs',
    'supervision-center-objects/index.ejs',
    'supervision-center-objects/dedupe.ejs',
    'supervision-center-objects/dedupe-history.ejs',
    'supervision-executions/index.ejs',
    'supervision-plan-imports/review.ejs',
  ].map(file => fs.readFileSync(path.join(viewRoot, file), 'utf8')).join('\n')
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '');
  for (const legacyText of [
    '云中心',
    '中心检查对象',
    '检查中心',
    '适用中心',
    '未指定中心',
    '本次检查中心',
    '具体云中心',
    '安评中心',
  ]) {
    assert.equal(views.includes(legacyText), false, `legacy term remains: ${legacyText}`);
  }
  assert.match(views, /分支机构管理/);
  assert.match(views, /检查对象/);
  assert.match(views, /适用机构/);
});

test('groups the plan editor into three compact source-aligned tabs', () => {
  const planView = fs.readFileSync(path.join(viewRoot, 'supervision-definitions/index.ejs'), 'utf8');
  assert.match(planView, /id="editBasicTab"/);
  assert.match(planView, /id="editRequirementTab"/);
  assert.match(planView, /id="editStandardsTab"/);
  assert.match(planView, /id="editCenters"[\s\S]*name="centers"/);
  assert.match(planView, /id="editCheckMethods"[\s\S]*name="checkMethods"/);
  assert.match(planView, /<input type="hidden" id="editScope" name="scope">/);
  assert.doesNotMatch(planView, /id="editScope"[^>]*type="text"/);
  assert.match(planView, /id="editObjectName"[\s\S]*list="editObjectOptions"/);
  assert.match(planView, /id="editObjectCategoryCombobox"/);
  assert.match(planView, /id="editObjectCategory"[\s\S]*role="combobox"[\s\S]*aria-controls="editObjectCategoryMenu"/);
  assert.match(planView, /id="editObjectCategoryToggle"/);
  assert.match(planView, /id="editObjectCategoryMenu"/);
  assert.match(planView, /id="editCheckLayer"[\s\S]*list="editCheckLayerOptions"/);
  assert.match(planView, /id="editFrequency"[\s\S]*list="editFrequencyOptions"/);
  assert.match(planView, />执行频率</);
  assert.match(planView, />远程\/现场查看</);
  assert.match(planView, />检查项描述</);
  assert.match(planView, /<details class="border-top pt-3"><summary class="text-secondary">其他参考信息（可选）<\/summary>/);
  assert.match(planView, /standard-picker/);
  assert.match(planView, /standard-picker-results \{ position: relative; z-index: 1085; width: 100%; max-height: 13rem; overflow-y: auto; \}/);
  assert.match(planView, /editStandardChips/);
  assert.match(planView, /editStandardSearch/);
  assert.match(planView, /输入标准编号、条款编号或内容搜索/);
  assert.doesNotMatch(planView, /<select class="form-select" id="editStandardItems" multiple size="12">/);
  assert.match(planView, /editStandardItemCount/);
  assert.match(planView, /class StandardItemPicker/);
  assert.match(planView, /resolvePlanObject/);
  assert.match(planView, /showPlanFormTab/);
});

test('keeps plan object and category independent while category remains searchable', () => {
  const planView = fs.readFileSync(path.join(viewRoot, 'supervision-definitions/index.ejs'), 'utf8');
  for (const prefix of [ 'create', 'edit' ]) {
    assert.match(planView, new RegExp(`id="${prefix}ObjectCategoryCombobox"`));
    assert.match(planView, new RegExp(`id="${prefix}ObjectCategory" name="objectCategory" type="search"`));
    assert.match(planView, new RegExp(`id="${prefix}ObjectCategoryToggle"`));
    assert.match(planView, new RegExp(`id="${prefix}ObjectCategoryMenu"`));
    assert.doesNotMatch(planView, new RegExp(`id="${prefix}ObjectCategory"[^>]*list="`));
  }
  assert.doesNotMatch(planView, /CategoryOptions"><% objectCategoriesValue/);
  assert.match(planView, /const planCategoryCatalog =/);
  assert.match(planView, /categoryInputMatches/);
  assert.match(planView, /function initializePlanCategoryPicker\(prefix\)/);
  assert.match(planView, /input\.addEventListener\('input', renderMatches\)/);
  assert.match(planView, /独立选择对象分类，不改变检查对象/);
  assert.match(planView, /ArrowDown/);
  assert.match(planView, /ArrowUp/);
  assert.match(planView, /Escape/);
  assert.match(planView, /请从分类候选中选择一个对象分类，或清空分类筛选/);
  assert.doesNotMatch(planView, /objectInput\.value = '';\s*populateObjectOptions/);
  assert.doesNotMatch(planView, /categoryInput\.value = '';/);
  assert.doesNotMatch(planView, /对象分类必须与所选检查对象关联/);
  assert.doesNotMatch(planView, /先选分类会筛选检查对象/);
});

test('renders joint review page with a single optional scope filter', { skip: !ejs }, async () => {
  const html = await ejs.renderFile(path.join(viewRoot, 'joint-reviews/index.ejs'), {
    definitionId: '00000000-0000-0000-0000-000000000001',
    objectId: '',
    standardItemId: '',
    projectId: '',
    chapterId: '',
    reviewType: '',
    humanDecision: '',
    reviews: [],
    summary: { total: 0, error: 0, warning: 0, pending: 0, aiCompleted: 0 },
    csrf: 'test-token',
  });
  assert.match(html, /联合复核/);
  assert.match(html, /name="definitionId" value="00000000-0000-0000-0000-000000000001"/);
  assert.doesNotMatch(html, /objectId is not defined/);
});

test('hides joint review entry links from navigation, plans, objects, and standard items while keeping the workbench view', () => {
  const layoutView = fs.readFileSync(path.join(viewRoot, 'layout.ejs'), 'utf8');
  const homeView = fs.readFileSync(path.join(viewRoot, 'home/index.ejs'), 'utf8');
  const planView = fs.readFileSync(path.join(viewRoot, 'supervision-definitions/index.ejs'), 'utf8');
  const objectView = fs.readFileSync(path.join(viewRoot, 'supervision-center-objects/index.ejs'), 'utf8');
  const standardView = fs.readFileSync(path.join(viewRoot, 'standards/version.ejs'), 'utf8');
  const jointView = fs.readFileSync(path.join(viewRoot, 'joint-reviews/index.ejs'), 'utf8');
  assert.doesNotMatch(layoutView, /\/joint-reviews/);
  assert.doesNotMatch(homeView, /\/joint-reviews/);
  assert.doesNotMatch(planView, /detailJointReviewLink/);
  assert.doesNotMatch(planView, /\/joint-reviews/);
  assert.doesNotMatch(objectView, /\/joint-reviews/);
  assert.match(objectView, /href="\/supervision-definitions\?objectId=<%= encodeURIComponent\(row\.id\) %>"/);
  assert.doesNotMatch(objectView, /href="\/supervision-definitions\?search=<%= encodeURIComponent\(row\.canonical_name\) %>"/);
  assert.doesNotMatch(standardView, /\/joint-reviews/);
  assert.match(jointView, /规则先生成候选/);
  assert.match(jointView, /AI 提供辅助判断/);
  assert.match(jointView, /所有结论由人工确认/);
  assert.match(jointView, /不会自动修改标准、项目应答、检查方案或规范对象/);
  assert.match(jointView, /runJointAiReview/);
  assert.match(jointView, /jointHumanDecision/);
  assert.match(jointView, /\.joint-review-table \{ min-width: 82rem; table-layout: fixed; \}/);
  assert.match(jointView, /joint-col-context/);
  assert.match(jointView, /joint-review-context-json/);
  assert.match(jointView, /confirmed problem|确认不匹配/);
});

test('links the plan page to manual threshold and optional AI deduplication', () => {
  const planView = fs.readFileSync(path.join(viewRoot, 'supervision-definitions/index.ejs'), 'utf8');
  const dedupeView = fs.readFileSync(path.join(viewRoot, 'dedupe/index.ejs'), 'utf8');
  const historyView = fs.readFileSync(path.join(viewRoot, 'dedupe/history.ejs'), 'utf8');
  assert.match(planView, /href="\/dedupe"/);
  assert.match(planView, /检查方案去重复核/);
  assert.match(dedupeView, /id="definitionThreshold"/);
  assert.match(dedupeView, /运行规则筛选/);
  assert.match(dedupeView, /可选 AI 语义复核/);
  assert.match(dedupeView, /每批最多 4 组/);
  assert.match(dedupeView, /definitionAiProgressModal/);
  assert.match(dedupeView, /保留 A（<%= numberLabel\(item\.plan_number\) %>），将 B 归并到 A/);
  assert.match(dedupeView, /保留 B（<%= numberLabel\(item\.candidate_plan_number\) %>），将 A 归并到 B/);
  assert.match(dedupeView, /definitions?\/history|\/dedupe\/history/);
  assert.match(historyView, /检查方案去重复核历史/);
});

test('labels both plan numbers and execution counts consistently in dedupe results', () => {
  const html = fs.readFileSync(path.join(viewRoot, 'dedupe/index.ejs'), 'utf8');
  assert.match(html, /\.definition-dedupe-table \{ width: 100%; min-width: 86rem; table-layout: fixed; \}/);
  assert.match(html, /<colgroup><col style="width:9rem"><col><col><col style="width:13rem"><col style="width:18rem"><\/colgroup>/);
  assert.match(html, /class="table table-hover align-middle mb-0 definition-dedupe-table"/);
  assert.match(html, /class="definition-comparison-cell"/);
  assert.match(html, /onchange="definitionReviewSelectionChanged\(this\)"/);
  assert.match(html, /onclick="openDefinitionReviewPreview\(this\)" disabled>预览并执行/);
  assert.match(html, /id="definitionReviewPreviewModal"/);
  assert.match(html, /执行后的保留方案：/);
  assert.match(html, /definition-preview-added/);
  assert.match(html, /表示本次归并新增；未标红内容沿用保留方案/);
  assert.match(html, /被归并方案在\$\{preview\.conflicts\.join\('、'\)\}上的差异不会覆盖保留方案/);
  assert.doesNotMatch(html, /归并后额外并入/);
  assert.match(html, /addedKeys: new Set\(addedCenters\.map\(String\)\)/);
  assert.match(html, /addedKeys: new Set\(addedStandards\.map\(item => String\(item\.id\)\)\)/);
  assert.match(html, /<option value="merge-a">保留 A（<%= numberLabel\(item\.plan_number\) %>），将 B 归并到 A<\/option>/);
  assert.match(html, /<option value="merge-b">保留 B（<%= numberLabel\(item\.candidate_plan_number\) %>），将 A 归并到 B<\/option>/);
  assert.match(html, /两条检查方案均保持原样，只会保存本次人工复核结论/);
  assert.match(html, /确认合并/);
  assert.doesNotMatch(html, /<th style="width:25rem">人工复核<\/th>/);
  assert.match(html, /A · <%= numberLabel\(item\.plan_number\) %>/);
  assert.match(html, /B · <%= numberLabel\(item\.candidate_plan_number\) %>/);
  assert.match(html, /执行 <%= item\.execution_count \|\| 0 %> 次/);
  assert.match(html, /执行 <%= item\.candidate_execution_count \|\| 0 %> 次/);
  assert.doesNotMatch(html, /<th style="width:7rem">方案 A<\/th>/);
  assert.doesNotMatch(html, /执行 A：|执行 B：/);
});

test('marks definition field differences and expands hidden differences', { skip: !ejs }, async () => {
  const candidate = {
    id: 'definition-a',
    plan_number: 646,
    candidate_id: 'definition-b',
    candidate_plan_number: 663,
    execution_count: 0,
    candidate_execution_count: 0,
    object_name: '服务器',
    candidate_object_name: '服务器',
    object_category: '运维管理区',
    candidate_object_category: '运维管理区',
    check_layer: '技术层面',
    candidate_check_layer: '技术层面',
    centers: [ '云中心' ],
    candidate_centers: [ '云中心', '统一运维中心' ],
    check_method: '证据材料核查,上机查看',
    candidate_check_method: '证据材料核查,上机查看',
    description: '检查服务器无线网络模块',
    candidate_description: '检查服务器无线网络模块',
    steps: '1、查看巡检记录是否完备（详细记录处置方式等）；2、巡检间隔不得大于7天',
    candidate_steps: '1、查看巡检记录是否完备（详细记录用户、处置方式等）；2、巡检间隔不得大于7天',
    frequency: '每季度',
    candidate_frequency: '每年',
    access_mode: '现场',
    candidate_access_mode: '现场',
    standard_item_codes: [ '8.18.1' ],
    candidate_standard_item_codes: [ '8.18.1' ],
    scope: null,
    candidate_scope: null,
    recognized_object: true,
    candidate_recognized_object: true,
    priority: '重点项',
    candidate_priority: '重点项',
    reference_result: null,
    candidate_reference_result: null,
    reference_materials: null,
    candidate_reference_materials: null,
    candidate_type: 'similar_candidate',
    similarity_score: 1,
    ai: null,
    ai_status: 'pending',
  };
  const html = await ejs.renderFile(path.join(viewRoot, 'dedupe/index.ejs'), {
    queryThreshold: 0.6,
    scanned: true,
    filter: 'all',
    candidates: [ candidate ],
    summary: {
      candidateCount: 1,
      aiDuplicateCount: 0,
      aiExcludedCount: 0,
      aiPendingCount: 0,
    },
    csrf: 'test-token',
  });
  assert.match(html, /<span class="text-danger fw-semibold">3 项差异<\/span>/);
  assert.match(html, /<span class="text-secondary">：适用机构、检查步骤、执行频率<\/span>/);
  assert.match(html, /云中心<mark class="definition-diff-fragment">、统一运维中心<\/mark>/);
  assert.match(html, /每<mark class="definition-diff-fragment">季度<\/mark>/);
  assert.match(html, /每<mark class="definition-diff-fragment">年<\/mark>/);
  assert.match(html, /详细记录<mark class="definition-diff-fragment">用户、<\/mark>处置方式等/);
  assert.doesNotMatch(html, /<mark class="definition-diff-fragment">[^<]*查看巡检记录是否完备/);
  assert.match(html, /差异已展开/);
  assert.match(html, /<details class="small mt-1 definition-details-different" open>/);
  assert.match(html, /\.definition-diff-fragment \{ color: #b42318 !important; background: #fff1f0;/);
});

test('uses maintained branch types in branch management', () => {
  const view = fs.readFileSync(path.join(viewRoot, 'cloud-centers/index.ejs'), 'utf8');
  assert.match(view, /id="newCloudCenterName" name="name" maxlength="200" required/);
  assert.match(view, /branchTypeLabel\(center\.center_type\)/);
});

test('uses supervision design terminology on the standard selection page', () => {
  const html = fs.readFileSync(path.join(viewRoot, 'projects/standard-matrix-overview.ejs'), 'utf8');
  assert.match(html, />进入监督设计<\/a>/);
  assert.match(html, /监督覆盖与收敛/);
  assert.doesNotMatch(html, /进入会审|会审页/);
});

test('shows response editing only for catalog-required items', () => {
  const answerView = fs.readFileSync(path.join(viewRoot, 'projects/answer-standard.ejs'), 'utf8');
  const catalogView = fs.readFileSync(path.join(viewRoot, 'standards/version.ejs'), 'utf8');
  assert.doesNotMatch(answerView, /answer-col-requirement/);
  assert.doesNotMatch(answerView, /应答范围|无需应答/);
  assert.doesNotMatch(answerView, /name="responseRequirement"/);
  assert.doesNotMatch(answerView, /需要？|调整为需要应答|无需填写/);
  assert.match(answerView, /item\.response_requirement === 'required' && item\.answer_editable/);
  assert.match(catalogView, /item\.responseRequirement === 'not_required' \? '无需应答' : '需要应答'/);
  assert.match(catalogView, /规范库是唯一来源/);
});

test('previews field-level project snapshot changes before syncing', () => {
  const html = fs.readFileSync(path.join(viewRoot, 'projects/manage.ejs'), 'utf8');
  assert.match(html, /openSnapshotSyncPreview\(this\)/);
  assert.match(html, /id="snapshotSyncPreviewModal"/);
  assert.match(html, /id="snapshotSyncPreviewBody"/);
  assert.match(html, /id="snapshotSyncConfirm"/);
  assert.match(html, /sync-preview/);
  assert.match(html, /同步前：/);
  assert.match(html, /同步后：/);
  assert.match(html, /snapshot-sync-fragment/);
  assert.match(html, /已有项目应答/);
  assert.match(html, /不会清除已填写的应答和证据/);
  assert.match(html, /#snapshotSyncPreviewForm > \.modal-body \{ min-height:0; overflow-y:auto; \}/);
  assert.doesNotMatch(html, /data-confirm="将用规范库中/);
});

test('provides a template-based merge editor for plan candidates', () => {
  const html = fs.readFileSync(path.join(viewRoot, 'dedupe/index.ejs'), 'utf8');
  assert.match(html, /id="definitionMergeModal"/);
  assert.match(html, /id="definitionMergeTemplates"/);
  assert.match(html, /合并并编辑/);
  assert.match(html, /openDefinitionMergeEditor\(this\)/);
  assert.match(html, /以哪个方案为模板/);
  assert.match(html, /id="definitionMergeObjectName"/);
  assert.match(html, /id="definitionMergeCenters"/);
  assert.match(html, /id="definitionMergeMethods"/);
  assert.match(html, /id="definitionMergeStandardSearch"/);
  assert.match(html, /id="definitionMergeSubmit"/);
  assert.match(html, /<form id="definitionMergeForm" class="definition-merge-form">/);
  assert.match(html, /#definitionMergeForm \{ display: flex; flex: 1 1 auto; flex-direction: column; min-height: 0; max-height: 100%; \}/);
  assert.match(html, /#definitionMergeForm > \.modal-body \{ min-height: 0; overflow-y: auto; \}/);
  assert.match(html, /#definitionMergeForm > \.modal-footer \{ flex: 0 0 auto; background: #fff; \}/);
  assert.match(html, /<\/div>\s*<div class="modal-footer"><button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">取消<\/button><button class="btn btn-primary" type="submit" id="definitionMergeSubmit">保存编辑并合并<\/button><\/div>\s*<\/form>/);
  assert.match(html, /editedDefinition:/);
  assert.match(html, /method !== 'GET'/);
  assert.match(html, /const mergeNumberLabel = value => value \? String\(value\)\.padStart\(3, '0'\) : '未编号';/);
  assert.match(html, /\$\{mergeNumberLabel\(definition\.plan_number\)\}/);
  assert.doesNotMatch(html, /\$\{numberLabel\(definition\.plan_number\)\}/);
});

test('links the center object page to manual object deduplication', () => {
  const html = fs.readFileSync(path.join(viewRoot, 'supervision-center-objects/index.ejs'), 'utf8');
  assert.match(html, /\/supervision-center-objects\/dedupe/);
  assert.match(html, /对象去重复核/);
});

test('organizes canonical objects, pending classification, and category maintenance in one workbench', () => {
  const html = fs.readFileSync(path.join(viewRoot, 'supervision-center-objects/index.ejs'), 'utf8');
  assert.match(html, /对象总览/);
  assert.match(html, /待整理对象/);
  assert.match(html, /分类维护/);
  assert.match(html, /规范对象、原始名称或分类/);
  assert.match(html, /适用机构/);
  assert.match(html, /<%= option %>/);
  assert.match(html, /id="createCategoryModal"/);
  assert.match(html, /id="mergeCategoryModal"/);
  assert.match(html, /id="mergeCategoryCombobox"/);
  assert.match(html, /id="mergeCategoryMenu"/);
  assert.match(html, /#mergeCategoryCombobox \.object-category-combobox-menu \{ width: min\(36rem, calc\(100vw - 3rem\)\); max-height: 16rem; \}/);
  assert.match(html, /white-space: normal; overflow-wrap: anywhere;/);
  assert.match(html, /placeholder="输入分类名称搜索或选择"/);
  assert.match(html, /const mergeCategoryPicker =/);
  assert.match(html, /请从现有分类候选中选择保留分类/);
  assert.doesNotMatch(html, /<select class="form-select" id="mergeCategoryTarget"/);
  assert.match(html, /if \(canWrite && Number\(item\.object_count\) > 0\)/);
  assert.match(html, /onclick="openMergeCategory\(this\)"/);
  assert.match(html, /else if \(canWrite\) \{ %><button class="btn btn-sm btn-outline-danger"/);
  assert.match(html, /相关检查方案分类也会同步更新/);
  assert.match(html, /categories\/' \+ encodeURIComponent\(mergeCategorySource\.id\) \+ '\/merge'/);
  assert.match(html, /mergeCategoryCatalog/);
  assert.match(html, /data-bs-target="#createCategoryModal"/);
  assert.match(html, /包含规范对象/);
  assert.match(html, /category-object-list/);
  assert.match(html, /\.category-object-list \{ max-height: 11rem; overflow-y: auto;/);
  assert.match(html, /展开全部 <%= categoryObjects\.length %> 个/);
  assert.match(html, /function toggleCategoryObjects/);
  assert.match(html, /function filterObjectCategory/);
  assert.doesNotMatch(html, /<div class="col-12 col-lg-4"><div class="card"><div class="card-header"><h3 class="card-title">新增对象分类/);
  assert.match(html, /deleteObjectCategory/);
  assert.match(html, /id="editObjectCategoryCombobox"/);
  assert.match(html, /id="objectMergeModal"/);
  assert.match(html, /href="\/supervision-center-objects\/split-drafts"/);
  assert.match(html, /拆分草案保存失败/);
  assert.match(html, /supervision-center-objects\/split-drafts\/' \+ encodeURIComponent\(payload\.data\.id\)/);
  assert.match(html, /id="objectSplitModal"/);
  assert.match(html, /split-drafts\/' \+ encodeURIComponent\(payload\.data\.id\)/);
  assert.doesNotMatch(html, /id="objectSplitConfirmation"/);
  assert.match(html, /保存后只会生成拆分草案，不会修改对象和检查方案。是否继续？/);
  assert.match(html, /'保存拆分草案'/);
  assert.match(html, /onclick="openSplitObject\(this\)"/);
  assert.match(html, /拆分草案/);
  assert.match(html, /只勾选本次要拆出的检查方案/);
  assert.match(html, /未勾选的方案会继续保留在来源对象/);
  assert.match(html, /同一个检查方案不能出现在多个拆分目标/);
  assert.match(html, /拆出 \$\{plans\.size\} 个 · 保留在来源对象 \$\{remain\} 个/);
  assert.match(html, /split-group-all/);
  assert.match(html, /split-group-none/);
  assert.match(html, /id="splitFilterCenter"/);
  assert.match(html, /id="splitFilterLayer"/);
  assert.match(html, /id="splitFilterSelectAll"/);
  assert.match(html, /id="splitFilterSelectNone"/);
  assert.match(html, /const splitCategoryCatalog =/);
  assert.match(html, /const objectOptionsValue = Array\.isArray\(typeof objectOptions/);
  assert.match(html, /const splitTargetCatalog =/);
  assert.match(html, /拆分目标“\$\{group\.name\}”已存在，不能重复创建/);
  assert.match(html, /contentType\.includes\('application\/json'\)/);
  assert.match(html, /请求失败（HTTP \$\{response\.status\}），请刷新页面后重试/);
  assert.match(html, /id="splitGroupCategoryCombobox-\$\{index\}"/);
  assert.match(html, /placeholder="选择现有分类或输入新分类"/);
  assert.match(html, /可输入新分类，最终提交时自动创建/);
  assert.match(html, /function initializeSplitCategoryPicker/);
  assert.doesNotMatch(html, /<input class="form-control split-group-category"/);
  assert.match(html, /function populateSplitFilters/);
  assert.match(html, /function applySplitFilters/);
  assert.match(html, /data-centers="\$\{escapeHtml\(centers\.join\('\|'\)\)\}"/);
  assert.match(html, /当前显示 \$\{visible\} \/ \$\{options\.length\} 个方案/);
  assert.match(html, /\.split-plan-option \{ display: flex;/);
  assert.match(html, /\.split-plan-center \{ display: inline-flex;/);
  assert.match(html, /class="split-plan-number"/);
  assert.match(html, /const centerBadges = centers\.map/);
  assert.match(html, /class="split-plan-description"/);
  assert.match(html, /已选 \$\{checkedPlans\.length\} \/ \$\{allPlans\.length\}/);
  assert.doesNotMatch(html, /拆分目标没有覆盖来源对象的全部检查方案/);
  assert.doesNotMatch(html, /mergeSplitGroups/);
  assert.doesNotMatch(html, /split-group-select/);
  assert.doesNotMatch(html, /split-group-include/);
  assert.doesNotMatch(html, /合并选中的分组/);
  assert.match(html, /id="mergeTargetObject"/);
  assert.match(html, /id="mergeTargetObjectMenu"/);
  assert.match(html, /mergeObjectPicker/);
  assert.match(html, /name: item\.canonical_name \|\| item\.name \|\| ''/);
  assert.match(html, /onclick="openMergeObject\(this\)"/);
  assert.match(html, /来源对象的检查方案会迁移到保留对象/);
  assert.match(html, /确认合并规范对象/);
  assert.match(html, /object-category-combobox-menu \{ position: absolute; z-index: 1086; top: calc\(100% \+ 4px\); left: 0; right: 0; max-height: 220px;/);
  assert.match(html, /data-categories="<%= encodeURIComponent\(JSON\.stringify\(Object\.entries\(\(row\.plans \|\| \[\]\)\.reduce\(/);
  assert.match(html, /const objectEditCategories =/);
  assert.match(html, /data-plan-count="<%= row\.plan_count %>"/);
  assert.match(html, /\$\{item\.planCount\} \/ \$\{totalPlanCount\} 个检查方案/);
  assert.match(html, /现有分类/);
  assert.match(html, /保存时采用为此分类/);
  assert.match(html, /subtitle\.textContent = '现有分类'/);
  assert.doesNotMatch(html, /:\s*`\$\{item\.count\} 个规范对象`/);
  assert.match(html, /objectEditPicker\.setHistorical\(history, Number\(button\.dataset\.planCount\) \|\| 0\)/);
  assert.match(html, /categoryName: exact \? '' : categoryName/);
  assert.doesNotMatch(html, /<select class="form-select" id="editCategoryId" name="categoryId">/);
  assert.match(html, /name="categoryInput"/);
  assert.match(html, /id="objectCategoryCombobox"/);
  assert.match(html, /class="object-plan-number"/);
  assert.match(html, /id="objectPlanPopover"/);
  assert.match(html, /showObjectPlanPreview/);
  assert.match(html, /检查方案 /);
  assert.match(html, /\[ '适用机构', \(plan\.centers \|\| \[\]\)\.join\('、'\) \]/);
  assert.match(html, /检查描述/);
  assert.match(html, /检查步骤/);
  assert.match(html, /频率 \/ 方式/);
  assert.match(html, /#objectPlanPopover \{ position: fixed; inset: auto;[\s\S]*margin: 0;/);
  assert.match(html, /popover\.getBoundingClientRect\(\)/);
  assert.match(html, /triggerRect\.bottom \+ horizontalGap/);
  assert.match(html, /triggerRect\.top - popoverRect\.height - horizontalGap/);
  assert.match(html, /popover\.showPopover\(\)/);
  assert.match(html, /addEventListener\('mouseover'[\s\S]*object-plan-number/);
  assert.match(html, /addEventListener\('focusin'[\s\S]*object-plan-number/);
  assert.match(html, /addEventListener\('pointerdown'[\s\S]*objectPopover\.hidePopover\(\)[\s\S]*\}, true\)/);
  assert.match(html, /const resetUrl = targetView => buildUrl\(targetView, 1, \{[\s\S]*center: '',[\s\S]*search: '',[\s\S]*categoryInput: ''/);
  assert.match(html, /href="<%= resetUrl\(viewValue\) %>">重置<\/a>/);
  assert.doesNotMatch(html, /href="<%= buildUrl\(viewValue\) %>">重置<\/a>/);
  assert.match(html, /class="object-category-combobox"/);
  assert.match(html, /id="objectCategoryToggle"/);
  assert.match(html, /id="objectCategoryMenu"/);
  assert.match(html, /class="visually-hidden" id="objectCategorySearchStatus" role="status" aria-live="polite"/);
  assert.doesNotMatch(html, /class="form-text" id="objectCategorySearchStatus"/);
  assert.match(html, /placeholder="输入对象分类名称筛选"/);
  assert.match(html, /paint\(options, '暂无可选分类'\)/);
  assert.match(html, /可直接选择或输入名称筛选/);
  assert.doesNotMatch(html, /paint\(\[\], '输入对象分类名称后筛选'\)/);
  assert.match(html, /ArrowDown/);
  assert.match(html, /ArrowUp/);
  assert.match(html, /Escape/);
  assert.match(html, /请从分类候选中选择一个对象分类/);
  assert.doesNotMatch(html, /list="objectCategoryOptions"/);
  assert.doesNotMatch(html, /name="category"><option value="">全部分类/);
  assert.match(html, /if \(canWrite && Number\(item\.object_count\) > 0\)/);
  assert.match(html, /else if \(canWrite\) \{ %><button class="btn btn-sm btn-outline-danger"/);
  assert.match(html, /categories\/.*\/delete/);
  assert.match(html, /规范对象名称/);
  assert.match(html, /对象分类/);
  assert.match(html, /objectCategoriesValue = Array\.isArray\(typeof objectCategories/);
  assert.match(html, /centerObjectsValue = Array\.isArray\(typeof centerObjects/);
});

test('keeps rule scanning manual, AI optional, and manual review always available', () => {
  const html = fs.readFileSync(path.join(viewRoot, 'supervision-center-objects/dedupe.ejs'), 'utf8');
  assert.match(html, /按名称相似度规则筛选后，可直接由人工判断是否重复/);
  assert.match(html, /AI 语义复核为可选辅助/);
  assert.match(html, /运行规则筛选/);
  assert.match(html, /type="number" min="0" max="1" step="0.01"/);
  assert.match(html, /进入页面不会自动扫描/);
  assert.match(html, /AI 不是合并前置条件/);
  assert.match(html, /规则筛选结果/);
  assert.match(html, /保留 A 并合并/);
  assert.match(html, /保留 B 并合并/);
  assert.match(html, /不是重复/);
  assert.match(html, /暂不确定/);
  assert.match(html, /可选 AI 分析/);
  assert.match(html, /objectAiProgressModal/);
  assert.match(html, /AI 语义复核进度/);
  assert.match(html, /每批最多 4 组/);
  assert.match(html, /batchSize: 4/);
  assert.match(html, /objectAiProgressBar/);
  assert.match(html, /object-filter-cards/);
  assert.match(html, /filterUrl\('ai_duplicate'\)/);
  assert.match(html, /filterUrl\('ai_excluded'\)/);
  assert.match(html, /filterUrl\('ai_pending'\)/);
  assert.match(html, /当前：/);
  assert.match(html, /object-review-actions/);
  assert.match(html, /该机构下.*检查方案会更新到保留对象/);
  assert.match(html, /所有合并都必须人工确认/);
  assert.doesNotMatch(html, /AI 已排除<\/h3>/);
  assert.doesNotMatch(html, /最近人工复核/);
});

test('moves object dedupe history behind its own page', () => {
  const entry = fs.readFileSync(path.join(viewRoot, 'supervision-center-objects/index.ejs'), 'utf8');
  const dedupe = fs.readFileSync(path.join(viewRoot, 'supervision-center-objects/dedupe.ejs'), 'utf8');
  const history = fs.readFileSync(path.join(viewRoot, 'supervision-center-objects/dedupe-history.ejs'), 'utf8');
  assert.match(entry, /\/supervision-center-objects\/dedupe/);
  assert.match(dedupe, /dedupe\/history/);
  assert.match(dedupe, /查看复核历史/);
  assert.match(history, /检查对象去重复核历史/);
  assert.match(history, /检查方案已迁移/);
});

test('renders the inspection object page with branch terminology', { skip: !ejs }, async () => {
  const html = await ejs.renderFile(path.join(viewRoot, 'supervision-center-objects/index.ejs'), {
    centerObjects: [],
    centerOptions: [ '云中心' ],
    csrf: 'test-token',
    user: { display_name: '管理员', roles: [] },
    currentPath: '/supervision-center-objects',
  });
  assert.match(html, /检查对象/);
  assert.match(html, /name="center"/);
  assert.match(html, /云中心/);
  assert.doesNotMatch(html, /中心检查对象/);
});
