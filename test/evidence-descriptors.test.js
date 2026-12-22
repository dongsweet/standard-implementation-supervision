'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  evidenceAliases,
  parseDescriptorValue,
  splitDescriptorValues,
} = require('../app/lib/evidenceDescriptors');

const root = path.join(__dirname, '..');

test('splits multiple answer evidence descriptors and removes non-evidence markers', () => {
  const rows = splitDescriptorValues([
    '制度文件目录：',
    '《云计算平台规划和建设管理规范》《风险评估和持续监控管理规范》',
    '0',
    '不存在该情况',
    '9001-组织架构与人员管理规范；9010人员岗位职责说明',
  ].join('\n'));
  assert.deepEqual(rows.map(row => row.value), [
    '《云计算平台规划和建设管理规范》',
    '《风险评估和持续监控管理规范》',
    '9001-组织架构与人员管理规范',
    '9010人员岗位职责说明',
  ]);
});

test('keeps a wrapped supplier policy name as one evidence descriptor', () => {
  const rows = splitDescriptorValues([
    '曙光云计算集团股份有限云公司',
    '供应链管理规范',
  ].join('\n'));
  assert.deepEqual(rows.map(row => row.value), [
    '曙光云计算集团股份有限云公司供应链管理规范',
  ]);
});

test('parses the value from split descriptor records rather than stringifying the record', () => {
  const split = splitDescriptorValues('6008《事件处理计划》\n6020 主机安全截图');
  assert.deepEqual(split.map(item => item.value), [ '6008《事件处理计划》', '6020 主机安全截图' ]);
  assert.equal(parseDescriptorValue(split[0].value).value, '6008《事件处理计划》');
  assert.doesNotMatch(parseDescriptorValue(split[0].value).value, /object Object/i);
});

test('parses descriptor identifiers while preserving leading zeroes', () => {
  const decorated = parseDescriptorValue('《0003-抚州政务云资产清单》');
  const plain = parseDescriptorValue('0003 抚州政务云资产清单');
  assert.equal(decorated.normalizedValue, plain.normalizedValue);
  assert.equal(decorated.normalizedTitle, plain.normalizedTitle);
  assert.equal(decorated.evidenceCode, '0003');
  assert.equal(plain.evidenceCode, '0003');
});

test('builds aliases from evidence name, original filename, and every source path', () => {
  const aliases = evidenceAliases({
    name: '0120基于云计算的电子政务公共平台技术规范',
    originalFilename: '证据文件\\02-方案计划与架构\\0120基于云计算的电子政务公共平台技术规范.pdf',
    sourcePaths: [ '文档2基础信息证据材料\\0120基于云计算的电子政务公共平台技术规范.pdf' ],
  });
  assert.ok(aliases.length >= 2);
  assert.ok(aliases.some(alias => alias.includes('0120基于云计算')));
});

test('evidence option search supports a selected directory subtree', async () => {
  const EvidenceRepository = require('../app/repository/evidence');
  let captured = null;
  const repository = new EvidenceRepository({
    async query(sql, values) {
      captured = { sql, values };
      return { rows: [] };
    },
  });
  await repository.listOptions(
    'project-1',
    '供应链',
    50,
    { curatedOnly: true, categoryId: '11111111-1111-4111-8111-111111111111' },
  );
  assert.match(captured.sql, /WITH RECURSIVE category_paths AS/);
  assert.match(captured.sql, /ARRAY\[name\]::text\[\] AS label_parts/);
  assert.match(captured.sql, /parent\.label_parts \|\| child\.name/);
  assert.match(captured.sql, /ARRAY\[CASE WHEN code ~ '\^\[0-9\]\{2\}\$' THEN code \|\| ' · ' \|\| name ELSE name END\]::text\[\] AS display_parts/);
  assert.match(captured.sql, /'证据库 \/ ' \|\| array_to_string\(ec_path\.display_parts, ' \/ '\) AS category_path/);
  assert.match(captured.sql, /COALESCE\(array_to_string\(ec_path\.display_parts, ' \/ '\), ''\) ILIKE/);
  assert.match(captured.sql, /COALESCE\(array_to_string\(cat_path\.display_parts, ' \/ '\), ''\) ILIKE/);
  assert.match(captured.sql, /e\.import_source_paths/);
  assert.match(captured.sql, /COALESCE\(ec_path\.label_parts\[1\], ''\) <> '原始来源证据树（临时参照）'/);
  assert.match(captured.sql, /COALESCE\(cat_path\.label_parts\[1\], ''\) <> '原始来源证据树（临时参照）'/);
  assert.match(captured.sql, /ORDER BY target\.sort_name COLLATE "zh-Hans-x-icu"/);
  assert.match(captured.sql, /WITH RECURSIVE category_scope AS/);
  assert.match(captured.sql, /category_scope WHERE id = e\.category_id/);
  assert.match(captured.sql, /category_scope WHERE id = c\.id/);
  assert.match(captured.sql, /e\.name ILIKE \$2/);
  assert.match(captured.sql, /e\.name ILIKE \$3/);
  assert.match(captured.sql, /e\.copied_from_evidence_id/);
  assert.match(captured.sql, /src\.name AS copied_from_name/);
  assert.match(captured.sql, /LEFT JOIN evidence_materials src ON src\.id = e\.copied_from_evidence_id/);
  assert.deepEqual(captured.values, [
    'project-1',
    '%供应链%',
    '%供应链%',
    '11111111-1111-4111-8111-111111111111',
    50,
  ]);
});

test('matching results show the current folder path and original source, not staging path', () => {
  const modal = fs.readFileSync(
    path.join(root, 'app/view/projects/partials/descriptor-link-modal.ejs'),
    'utf8'
  );
  assert.match(modal, /evidence\.category_path \|\| evidence\.category_name/);
  assert.doesNotMatch(modal, /选择后可关联此证据/);
  assert.match(modal, /evidence\.import_source_paths/);
  assert.match(modal, /descriptor-evidence-source/);
  assert.match(modal, /item\.hidden = index >= 2/);
  assert.match(modal, /展开全部（\$\{sourcePaths\.length\}）/);
  assert.match(modal, /收起来源/);
  assert.match(modal, /const expand = toggle\.getAttribute\('aria-expanded'\) !== 'true'/);
  assert.match(modal, /item\.hidden = !expand && index >= 2/);
  assert.match(modal, /event\.stopPropagation\(\)/);
  assert.match(modal, /result\.setAttribute\('aria-pressed', 'false'\)/);
  assert.match(modal, /if \(event\.target !== result\) return/);
  assert.doesNotMatch(modal, /evidence\.original_filename/);
});

test('evidence search treats 和 and 与 as equivalent connectors', async () => {
  const EvidenceRepository = require('../app/repository/evidence');
  let captured = null;
  const repository = new EvidenceRepository({
    async query(sql, values) {
      captured = { sql: String(sql), values };
      return { rows: [] };
    },
  });
  await repository.listOptions('project-1', '风险评估和持续监控管理规范', 50, { curatedOnly: true });
  assert.ok(captured.values.includes('%风险评估_持续监控管理规范%'));
  assert.match(captured.sql, /e\.name ILIKE \$2/);
  assert.match(captured.sql, /e\.name ILIKE \$3/);
});

test('answer pages show descriptors and no longer create descriptor evidence entities', () => {
  const chapterView = fs.readFileSync(path.join(root, 'app/view/projects/answer-standard.ejs'), 'utf8');
  const branchView = fs.readFileSync(path.join(root, 'app/view/projects/branch-answers.ejs'), 'utf8');
  const importer = fs.readFileSync(path.join(root, 'app/repository/projectWorkbookImport.js'), 'utf8');
  const migration = fs.readFileSync(path.join(root, 'db/migrations/046_answer_evidence_descriptors.js'), 'utf8');
  const linkModal = fs.readFileSync(path.join(root, 'app/view/projects/partials/descriptor-link-modal.ejs'), 'utf8');
  assert.match(chapterView, /include\('\.\/partials\/evidence-descriptors'/);
  assert.match(chapterView, /standardVersionId: project\.standard_version_id/);
  assert.match(chapterView, /include\('\.\/partials\/answer-table-style'\)/);
  assert.match(branchView, /include\('\.\/partials\/answer-table-style'\)/);
  assert.match(chapterView, /answer-items-table answer-shared-table/);
  assert.match(branchView, /branch-answer-table answer-shared-table/);
  assert.match(chapterView, /answer-shared-copy answer-shared-evidence/);
  assert.match(branchView, /answer-shared-copy answer-shared-evidence/);
  assert.match(chapterView, /evidence-lookup-button|evidence-descriptors/);
  assert.doesNotMatch(chapterView, /evidenceDescriptors\.forEach/);
  assert.doesNotMatch(chapterView, /item\.actual_evidence \|\| descriptor\.value/);
  assert.match(branchView, /partials\/evidence-descriptors/);
  assert.match(branchView, /<th>标准项 \/ 编号<\/th><th>条款说明与标准内容<\/th><th>适用性<\/th><th>符合性<\/th><th>实际证据<\/th><th>安全措施运行情况描述<\/th><th>操作<\/th>/);
  assert.match(branchView, /const normalizeEvidenceText = value => String\(value \|\| ''\)\.trim\(\)\.replace\(\/\\r\\n\?\/g, '\\n'\)\.replace\(\/\\n\{2,\}\/g, '\\n'\)/);
  const sharedTableStyle = fs.readFileSync(path.join(root, 'app/view/projects/partials/answer-table-style.ejs'), 'utf8');
  assert.match(sharedTableStyle, /\.answer-shared-table \{ width:100%/);
  assert.match(sharedTableStyle, /\.answer-shared-evidence \{ white-space:normal; \}/);
  assert.match(sharedTableStyle, /\.evidence-descriptor-row:hover \.evidence-unlink-action/);
  assert.match(branchView, /class="branch-answer-copy answer-shared-copy answer-shared-evidence"/);
  assert.match(branchView, /\.branch-answer-col-item \{ width:13%; \}.*\.branch-answer-col-evidence \{ width:18%; \}/);
  assert.match(branchView, /!branchDescriptors\.length && normalizeEvidenceText\(item\.actual_evidence\)/);
  assert.doesNotMatch(branchView, /if \(item\.actual_evidence\) \{ %><div class="small text-secondary mb-2">/);
  const branchDescriptors = fs.readFileSync(path.join(root, 'app/view/projects/partials/evidence-descriptors.ejs'), 'utf8');
  assert.match(branchDescriptors, /class="small text-secondary d-flex align-items-center gap-1 evidence-descriptor-row"/);
  assert.match(branchDescriptors, /data-answer-evidence-open/);
  assert.match(branchDescriptors, /data-standard-version-id="<%= typeof standardVersionId === 'undefined' \? '' : standardVersionId %>"/);
  assert.match(branchDescriptors, /class="m-0 evidence-unlink-action"/);
  assert.match(branchView, /standardVersionId: selectedVersion\.standard_version_id/);
  assert.match(branchView, /include\('\.\/partials\/answer-evidence-browser-modal'\)/);
  assert.match(branchDescriptors, /style="white-space:normal"/);
  assert.match(branchDescriptors, /const descriptorValue = String\(descriptor\.value \|\| ''\)\.trim\(\)/);
  assert.match(branchDescriptors, /<span class="text-success" title="已关联证据">✓<\/span>/);
  assert.match(branchDescriptors, /<span class="visually-hidden">目录<\/span><% } %><%= descriptorValue %>/);
  assert.doesNotMatch(branchDescriptors, /evidence-descriptor-item|sameAsActual/);
  assert.doesNotMatch(branchView, /\.evidence-descriptor-item \{ padding/);
  assert.match(linkModal, /new URLSearchParams\(\{ curatedOnly: '1', limit: '50' \}\)/);
  assert.match(linkModal, /params\.set\('categoryId', selectedCategoryId\)/);
  assert.doesNotMatch(linkModal, /option\.hidden/);
  const descriptorRepository = fs.readFileSync(path.join(root, 'app/repository/answerEvidenceDescriptors.js'), 'utf8');
  assert.match(descriptorRepository, /length\(\$3::text\) >= 4/);
  assert.match(descriptorRepository, /length\(\$4::text\) >= 8/);
  assert.match(descriptorRepository, /length\(a\.alias\) >= 6/);
  assert.match(chapterView, /for \(const chapter of chapters\)/);
  assert.match(branchView, /for \(const chapter of data\.chapters\)/);
  assert.match(chapterView, /for \(const item of chapterItems\)/);
  assert.match(branchView, /for \(const item of chapterItems\)/);
  assert.doesNotMatch(chapterView, /chapters\.forEach/);
  assert.doesNotMatch(branchView, /data\.chapters\.forEach/);
  assert.doesNotMatch(chapterView, /chapterItems\.forEach/);
  assert.doesNotMatch(branchView, /chapterItems\.forEach/);
  assert.doesNotMatch(importer, /INSERT INTO evidence_materials \(project_id, name, metadata, created_by\)/);
  assert.match(importer, /syncForAnswer\(client/);
  assert.match(migration, /answer_evidence_descriptors/);
  assert.match(migration, /descriptor_evidence_links/);
  assert.match(migration, /evidence_aliases/);
});

test('stores shared evidence description mappings once per project and center scope', () => {
  const migration = fs.readFileSync(path.join(root, 'db/migrations/058_descriptor_evidence_rules.js'), 'utf8');
  const repository = fs.readFileSync(path.join(root, 'app/repository/answerEvidenceDescriptors.js'), 'utf8');
  const matching = fs.readFileSync(path.join(root, 'app/repository/evidenceMatch.js'), 'utf8');
  assert.match(migration, /descriptor_evidence_rules/);
  assert.match(migration, /descriptor_evidence_rule_exclusions/);
  assert.match(migration, /normalized_value/);
  assert.match(migration, /target_count/);
  assert.match(repository, /upsertEvidenceRule/);
  assert.match(repository, /descriptor_evidence_rules/);
  assert.match(repository, /IS NOT DISTINCT FROM d\.cloud_center_id/);
  assert.match(matching, /INSERT INTO descriptor_evidence_rules/);
  assert.doesNotMatch(repository, /match_method = 'propagated'/);
});
