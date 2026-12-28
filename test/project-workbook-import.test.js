'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseProjectRows,
  parseAnswerWorkbookRows,
  parseBranchAnswerWorkbookRows,
  parseProjectWorkbookFile,
  mapBranchSheetsToProjects,
  parseApplicability,
  parseAnswerStatus,
  parseStatus,
  splitEvidence,
} = require('../app/lib/projectWorkbookImport');
const {
  ProjectWorkbookImportRepository,
  answerFingerprintState,
  branchAnswerFingerprint,
} = require('../app/repository/projectWorkbookImport');
const { parseSubmittedAssignmentText } = require('../app/lib/answerAssignment');
let ExcelJS;
let buildProjectAnswerWorkbook;
try {
  ExcelJS = require('exceljs');
  ({ buildProjectAnswerWorkbook } = require('../app/lib/projectAnswerTemplate'));
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND') throw error;
}

test('generates blank answer sheets grouped by readable standard name', { skip: !ExcelJS }, async () => {
  const buffer = await buildProjectAnswerWorkbook({ rows: [
    {
      standardNumber: '31168-2023-06042', clauseNumber: '6.8.2 b)',
      standard_code: 'GB/T 31168', standard_name: '信息安全技术 云计算服务安全能力要求', standard_version: '2023',
      assignmentText: '不应导出的现有应答', complianceDescription: '不应导出的现有描述', actualEvidence: '不应导出的现有证据',
    },
    {
      standardNumber: 'OTHER-2026-001', clauseNumber: '1.1',
      standard_code: 'OTHER', standard_name: '其他安全规范', standard_version: '2026',
    },
  ] });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  assert.deepEqual(workbook.worksheets.map(sheet => sheet.name), [
    '填写说明', '信息安全技术 云计算服务安全能力要求', '其他安全规范',
  ]);
  const summary = workbook.getWorksheet('信息安全技术 云计算服务安全能力要求');
  assert.deepEqual(summary.getRow(2).values.slice(1), [
    '标准化编号', '条款号', '应答赋值',
    '制度符合性描述', '实际证据', '适用性标记', '符合性标记', '备注',
  ]);
  assert.equal(summary.getCell('A3').value, '31168-2023-06042');
  assert.equal(summary.getCell('B3').value, '6.8.2 b)');
  assert.equal(summary.getCell('A3').fill?.fgColor?.argb, 'FFF3F4F6');
  assert.equal(summary.getCell('B3').fill?.fgColor?.argb, 'FFF3F4F6');
  assert.match(workbook.getWorksheet('填写说明').getCell('B12').value, /不会清空项目中的现有值/);
  assert.deepEqual(
    [ 3, 4, 5, 6, 7, 8 ].map(column => summary.getRow(3).getCell(column).value || ''),
    [ '', '', '', '', '', '' ]
  );

  const otherSummary = workbook.getWorksheet('其他安全规范');
  assert.equal(otherSummary.getCell('A3').value, 'OTHER-2026-001');
  assert.equal(otherSummary.getCell('B3').value, '1.1');
});

test('answer template omits items marked not required', { skip: !ExcelJS }, async () => {
  const buffer = await buildProjectAnswerWorkbook({ rows: [
    {
      standardNumber: 'STD-1-001', clauseNumber: '1.1', response_requirement: 'required',
      standard_code: 'STD', standard_name: '标准甲', standard_version: '2026',
    },
    {
      standardNumber: 'STD-1-002', clauseNumber: '1.2', response_requirement: 'not_required',
      standard_code: 'STD', standard_name: '标准甲', standard_version: '2026',
    },
  ] });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet('标准甲');
  assert.equal(sheet.getCell('A3').value, 'STD-1-001');
  assert.equal(sheet.rowCount, 3);
});

test('parses human-readable response text into structured selection and assignment details', () => {
  const source = '要求以[选择：[赋值：云服务商定义的频率]；[赋值：云服务商定义的项目审查里程碑]；交付时]为节点，并检查落实情况。';
  const details = parseSubmittedAssignmentText(
    source,
    '选择：云服务商定义的频率\n云服务商定义的频率：每年一次'
  );
  assert.equal(details.length, 2);
  assert.equal(details[0].type, 'selection');
  assert.deepEqual(details[0].selectedValues, [ '[赋值：云服务商定义的频率]' ]);
  assert.equal(details[1].type, 'assignment');
  assert.equal(details[1].label, '云服务商定义的频率');
  assert.equal(details[1].value, '每年一次');
  assert.equal(details[1].reviewRequired, false);
});

test('parses legacy human-readable selection text containing a nested placeholder', () => {
  const source = '达到[选择：[赋值：云服务商定义的时间段]；立即执行]后继续。';
  const details = parseSubmittedAssignmentText(
    source,
    '选择项：达到[赋值：云服务商定义的时间段]\n云服务商定义的时间段：30分钟'
  );
  assert.equal(details.length, 2);
  assert.equal(details[0].type, 'selection');
  assert.equal(details[1].type, 'assignment');
  assert.equal(details[1].value, '30分钟');
});

test('parses the wide project workbook shape into answers, cloud groups and supervision data', () => {
  const result = parseProjectRows([ {
    name: '安全域',
    rows: [
      [ '标准项编号', '章节号', '章节名称', '标准号', '标准名称', '级别号', '级别', '条款号', '标准内容', '是否为重点项', '应答赋值', null, null, null, null, null, null, null, null, null, null, null, null, '待提供证据', '问题列', '负责人', null, null, null, null, null, null ],
      [ null, null, null, null, null, null, null, null, null, null, null, '制度符合性描述', '所需证据', '满足情况', '安全措施运行情况描述', '举证', '满足情况', '安全措施运行情况描述', '举证', '满足情况', '安全措施运行情况描述', '举证', null, null, null, null, '监督检查措施', '监督检查内容-统一运维', '监督检查结果-统一运维', '监督检查内容-抚州', '监督检查结果-抚州', '监督检查内容-新疆', '监督检查结果-新疆' ],
      [ 6001, '6', '系统开发与供应链安全', 'GB/T 31168', '云计算服务安全能力要求', '6.1.1', '一般要求', '6.1.1 a)', '标准正文', '是', '云服务商', '统一要求', '证据列表', '满足', '措施A', '证据A\n无', '部分满足', '措施B', '证据B', '不满足', '措施C', '证据C', null, '待提供', '问题A', '张三', '检查频率：年度\n检查方法：材料核查', '统一运维检查内容\n2025/09/20', '符合', '抚州检查内容\n2025/07/01', '符合', '新疆检查内容', '不满足' ],
    ],
  } ]);
  assert.equal(result.rows.length, 1);
  assert.deepEqual(result.cloudCenterNames, [ '统一运维中心', '抚州', '新疆' ]);
  assert.equal(result.rows[0].clauseNumber, '6.1.1 a)');
  assert.equal(result.rows[0].cloudCenters['统一运维中心'].status.status, 'satisfied');
  assert.equal(result.rows[0].cloudCenters['抚州'].status.status, 'partially_satisfied');
  assert.equal(result.rows[0].supervision.length, 1);
  assert.equal(result.rows[0].supervision[0].method, '材料核查');
  assert.equal(result.rows[0].supervision[0].observations.length, 3);
});

test('reads the current answer headers', () => {
  const result = parseProjectRows([ {
    name: '当前表头',
    rows: [
      [ '标准项编号', '章节号', '章节名称', '标准号', '标准名称', '级别号', '级别', '条款号', '标准内容', '是否为重点项', '应答赋值', null, null, null, null, null, null, null, null, null, null, null, null, '待提供证据', '问题列', '负责人', null, null, null, null, null, null ],
      [ null, null, null, null, null, null, null, null, null, null, null, '制度符合性描述', '所需证据', '满足情况', '安全措施运行情况描述', '举证', '满足情况', '安全措施运行情况描述', '举证', '满足情况', '安全措施运行情况描述', '举证', null, null, null, null, '监督检查措施', null, null, null, null, null, null ],
      [ 6001, '6', '系统开发与供应链', 'GB/T 31168', '云计算服务安全能力要求', '6.1.1', '一般要求', '6.1.1 a)', '标准正文', '是', '应答赋值A', '制度符合性描述A', '所需证据A', '符合', '措施A', '证据A', '符合', '措施B', '证据B', '符合', '措施C', '证据C', null, '待提供', '问题A', '张三', '检查频率：年度', null, null, null, null, null, null ],
    ],
  } ]);
  assert.equal(result.rows[0].providerAssignment, '应答赋值A');
  assert.equal(result.rows[0].complianceDescription, '制度符合性描述A');
  assert.equal(Object.hasOwn(result.rows[0], 'expectedEvidence'), false);
});

test('leaves blank partial-import status fields unset instead of resetting them', () => {
  assert.equal(parseApplicability(''), null);
  assert.equal(parseAnswerStatus(''), null);
  assert.equal(parseApplicability('未标记'), 'unspecified');
  assert.equal(parseAnswerStatus('未标记'), 'unassessed');
});

test('normalizes simple status and skips default empty evidence', () => {
  assert.equal(parseStatus('不符合').status, 'not_satisfied');
  assert.equal(parseStatus('不适用').applicability, 'not_applicable');
  assert.deepEqual(splitEvidence('默认：无'), []);
  assert.deepEqual(splitEvidence('证据1\n无\n证据2'), [ '证据1', '证据2' ]);
});

test('parses multi-branch sheets and ignores sheets with no filled rows', () => {
  const headers = [ '标准化编号', '条款号', '是否重点项', '应答赋值', '安全措施运行情况描述', '实际证据', '适用性标记', '符合性标记', '备注' ];
  const result = parseBranchAnswerWorkbookRows([
    {
      name: '抚州',
      rows: [
        [ '分支机构：抚州政务云（BRANCH-FZ） · 标准甲' ],
        headers,
        [ 'STD-07002', '7.1.1 a)', '', '', '抚州措施', '抚州证据', '适用', '符合', '' ],
        [ 'STD-07003', '7.1.1 b)', '', '', '', '', '', '', '' ],
      ],
    },
    {
      name: '新疆',
      rows: [
        [ '分支机构：新疆政务云（曙光云）（BRANCH-XJ） · 标准甲' ],
        headers,
        [ '', '', '', '', '', '', '', '', '' ],
      ],
    },
    {
      name: '空表',
      rows: [ [ '没有填写' ] ],
    },
  ]);
  assert.equal(result.importScope, 'branches');
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].branchName, '抚州政务云');
  assert.equal(result.rows[0].branchCode, 'BRANCH-FZ');
  assert.equal(result.rows[0].complianceDescription, '抚州措施');
  assert.deepEqual(result.branchSheets.map(sheet => sheet.sheetName), [ '抚州' ]);
  assert.equal(result.importedSheetCount, 1);

  const parenthesizedTitle = parseBranchAnswerWorkbookRows([ {
    name: '括号名称',
    rows: [
      [ '分支机构：新疆政务云（曙光云）（BRANCH-XJ） · 标准甲' ],
      headers,
      [ 'STD-07002', '7.1.1 a)', '新疆措施', '新疆证据', '适用', '符合', '' ],
    ],
  } ]);
  assert.equal(parenthesizedTitle.rows[0].branchName, '新疆政务云（曙光云）');
  assert.equal(parenthesizedTitle.rows[0].branchCode, 'BRANCH-XJ');
});

test('rejects duplicate standard number rows within one branch sheet', () => {
  assert.throws(() => parseBranchAnswerWorkbookRows([ {
    name: '抚州',
    rows: [
      [ '分支机构：抚州（BRANCH-FZ） · 标准甲' ],
      [ '标准化编号', '条款号', '安全措施运行情况描述', '实际证据', '适用性标记', '符合性标记', '备注' ],
      [ 'STD-07002', '7.1.1 a)', '第一行措施', '', '适用', '符合', '' ],
      [ 'std 07002', '7.1.1 a)', '第二行措施', '', '适用', '符合', '' ],
    ],
  } ]), /标准化编号.*重复/);
});

test('blocks two branch sheets that resolve to the same project branch', () => {
  assert.throws(() => mapBranchSheetsToProjects([
    { sheetName: '抚州A', branchName: '抚州', branchCode: 'BRANCH-FZ' },
    { sheetName: '抚州B', branchName: '抚州别名', branchCode: 'BRANCH-FZ' },
  ], [
    { id: 'branch-fz', name: '曙光抚州市政务云', code: 'BRANCH-FZ' },
  ]), /指向同一个项目分支机构/);
});

test('parses the branch answer template description column', () => {
  const result = parseAnswerWorkbookRows([ {
    name: '分支标准',
    rows: [
      [ '标准化编号', '条款号', '安全措施运行情况描述', '实际证据', '适用性标记', '符合性标记', '备注' ],
      [ '31168-2023-07002', '7.1.1 a)', '已部署边界监控', '监控截图', '适用', '符合', '分支备注' ],
    ],
  } ]);
  assert.equal(result.importMode, 'answer');
  assert.equal(result.rows[0].complianceDescription, '已部署边界监控');
  assert.equal(result.rows[0].actualEvidence, '监控截图');
  assert.equal(result.rows[0].applicability, 'applicable');
  assert.equal(result.rows[0].answerStatus, 'satisfied');
});

test('blank applicability and compliance markers remain optional for answer import', () => {
  const result = parseAnswerWorkbookRows([ {
    name: '规范满足情况',
    rows: [
      [ '标准化编号', '条款号', '是否重点项', '应答赋值', '制度符合性描述', '实际证据', '适用性标记', '符合性标记', '备注' ],
      [ '31168-2023-10018', '10.3.1 f)', '', '每年一次', '制度要求', '', '', '', '' ],
    ],
  } ]);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].applicability, null);
  assert.equal(result.rows[0].answerStatus, null);
});

test('parses the standard answer workbook and keeps assignment details per placeholder', () => {
  const result = parseAnswerWorkbookRows([
    {
      name: 'Sheet1',
      rows: [
        [ '标准化编号', '项目表序号(A列)', '应答赋值', '制度符合性描述', '所需证据' ],
        [ '31168-2023-06033', 6026, '1、采购合同\n2、安全协议', '制度要求', '制度文件A' ],
        [ '31168-2023-08037', null, '云服务商定义的强制实施的访问控制策略：\n1、租户默认策略', '', '' ],
      ],
    },
    {
      name: '赋值提取复核',
      rows: [
        [ '标准化编号', '项目表序号(A列)', '原文占位符', '提取类型', '当前赋值', '制度符合性描述', '实际证据', '需要复核', '复核原因' ],
        [ '31168-2023-06033', 6026, '[赋值：云服务商定义的安全要求]', '赋值', '1、采购合同\n2、安全协议', '制度要求', '制度文件A', '是', '已提取占位符；当前赋值可能对应一个或多个占位符。' ],
        [ '31168-2023-08037', null, '[赋值：云服务商定义的强制实施的访问控制策略]', '赋值', '云服务商定义的强制实施的访问控制策略：\n1、租户默认策略', '', '', '否', '用户确认：说明项保留赋值。' ],
      ],
    },
  ]);
  assert.equal(result.importMode, 'answer');
  assert.equal(result.rows.length, 2);
  assert.equal(result.assignmentDetailCount, 2);
  assert.equal(Object.hasOwn(result.rows[0], 'expectedEvidence'), false);
  assert.equal(result.rows.find(row => row.standardNumber === '31168-2023-06033').assignmentDetails[0].value, '采购合同\n安全协议');
  assert.equal(result.rows.find(row => row.standardNumber === '31168-2023-08037').assignmentDetails[0].reviewRequired, false);
});

test('maps labeled depth, coverage, and choice values to their own placeholders', () => {
  const result = parseAnswerWorkbookRows([
    { name: '汇总', rows: [
      [ '标准化编号', '制度符合性描述', '实际证据' ],
      [ '31168-2023-06062', '落实系统测试。', '测试报告' ],
    ] },
    { name: '赋值提取复核', rows: [
      [ '标准化编号', '提取类型', '需赋值项或选择项', '原文占位符', '当前赋值', '需要复核', '复核原因' ],
      [ '31168-2023-06062', '赋值', '云服务商定义的深度和覆盖面', '[赋值：云服务商定义的深度和覆盖面]', '深度：漏洞扫描、渗透测试、关键代码审计\n广度：云平台所有关键组件\n选择：系统', '是', '已提取占位符；当前赋值可能对应一个或多个占位符，需逐项核对并拆分保存。' ],
      [ '31168-2023-06062', '选择', '单元；集成；系统；回归', '[选择：单元；集成；系统；回归]', '深度：漏洞扫描、渗透测试、关键代码审计\n广度：云平台所有关键组件\n选择：系统', '是', '已提取占位符；当前赋值可能对应一个或多个占位符，需逐项核对并拆分保存。' ],
    ] },
  ]);
  const row = result.rows[0];
  assert.equal(row.assignmentDetails[0].value, '深度：漏洞扫描、渗透测试、关键代码审计\n广度：云平台所有关键组件');
  assert.equal(row.assignmentDetails[1].value, '系统');
  assert.equal(row.assignmentDetails[0].reviewRequired, false);
  assert.equal(row.assignmentDetails[1].reviewRequired, false);
});

test('requires review when numbered assignment values have no explicit placeholder mapping', () => {
  const result = parseAnswerWorkbookRows([
    { name: '汇总', rows: [
      [ '标准化编号', '应答赋值', '制度符合性描述', '实际证据' ],
      [ '31168-2023-06062', '赋值1：专业厂商的漏扫设备或第三方渗透测试\n赋值2：云服务事业部安全接入口', '落实系统测试。', '测试报告' ],
    ] },
    { name: '赋值提取复核', rows: [
      [ '标准化编号', '提取类型', '需赋值项或选择项', '原文占位符', '当前赋值', '需要复核', '复核原因' ],
      [ '31168-2023-06062', '赋值', '测试范围', '[赋值：测试范围]', '赋值1：专业厂商的漏扫设备或第三方渗透测试\n赋值2：云服务事业部安全接入口', '是', '已提取占位符；当前赋值可能对应一个或多个占位符。' ],
      [ '31168-2023-06062', '赋值', '接入范围', '[赋值：接入范围]', '赋值1：专业厂商的漏扫设备或第三方渗透测试\n赋值2：云服务事业部安全接入口', '是', '已提取占位符；当前赋值可能对应一个或多个占位符。' ],
    ] },
  ]);
  const row = result.rows[0];
  assert.deepEqual(row.assignmentDetails.map(detail => detail.value), [
    '专业厂商的漏扫设备或第三方渗透测试',
    '云服务事业部安全接入口',
  ]);
  assert.equal(row.assignmentDetails.every(detail => detail.reviewRequired), true);
  assert.match(row.assignmentDetails[0].reviewReason, /序号与各占位符的对应关系/);
  assert.equal(result.assignmentReviewCount, 2);
});

test('renders selected nested choice and omits inactive child values from the summary', () => {
  const result = parseAnswerWorkbookRows([
    { name: '汇总', rows: [
      [ '标准化编号', '制度符合性描述', '实际证据' ],
      [ '31168-2023-06042', '依据每年一次检查质量度量标准。', '检查记录' ],
    ] },
    { name: '赋值提取复核', rows: [
      [ '标准化编号', '占位符ID', '提取类型', '需赋值项或选择项', '原文占位符', '当前赋值', '所属选择项ID', '是否选中/生效', '对应占位符的当前值', '需要复核', '复核原因' ],
      [ '31168-2023-06042', '31168-2023-06042#1', '选择', '[赋值：云服务商定义的频率]；[赋值：云服务商定义的项目审查里程碑]；交付时', '[选择：[赋值：云服务商定义的频率]；[赋值：云服务商定义的项目审查里程碑]；交付时]', '云服务商定义的频率', '', '是', '云服务商定义的频率', '否', '' ],
      [ '31168-2023-06042', '31168-2023-06042#2', '赋值', '云服务商定义的频率', '[赋值：云服务商定义的频率]', '每年一次', '31168-2023-06042#1', '是', '每年一次', '否', '' ],
      [ '31168-2023-06042', '31168-2023-06042#3', '赋值', '云服务商定义的项目审查里程碑', '[赋值：云服务商定义的项目审查里程碑]', '每年一次', '31168-2023-06042#1', '否', '', '否', '' ],
    ] },
  ]);
  const row = result.rows[0];
  assert.equal(row.assignmentDetails[0].label, '选择');
  assert.equal(row.assignmentDetails[0].value, '[赋值：云服务商定义的频率]');
  assert.deepEqual(row.assignmentDetails[0].selectedValues, [ '[赋值：云服务商定义的频率]' ]);
  assert.equal(row.assignmentDetails[1].value, '每年一次');
  assert.equal(row.assignmentDetails[1].parentSelectionId, '31168-2023-06042#1');
  assert.equal(row.assignmentDetails.length, 2);
  assert.equal(row.assignmentDetails.some(detail => detail.label === '云服务商定义的项目审查里程碑'), false);
  assert.equal(row.assignmentText, '选择：云服务商定义的频率\n云服务商定义的频率：每年一次');
  assert.doesNotMatch(row.assignmentText, /项目审查里程碑|未选中/);
  assert.doesNotMatch(row.assignmentText, /待确认/);
});

test('compares imported source text against the reconstructed parent explanation and clause body', async () => {
  const repository = new ProjectWorkbookImportRepository({
    async query(sql) {
      if (sql.includes('FROM project_cloud_centers')) return { rows: [] };
      if (sql.includes('FROM project_standard_items')) return { rows: [ {
        standard_item_id: 'item-1', item_code_snapshot: '6.1.1 a)', standard_number_snapshot: '31168-2023-06001',
        explanation_snapshot: '云服务商应：', content_snapshot: '对资源进行分析并确保可用性；',
      } ] };
      throw new Error(`Unexpected query: ${sql}`);
    },
  });
  repository.getJob = async () => ({ payload: { rows: [ {
    sourceSheet: '章节6', sourceRow: 3, clauseNumber: '6.1.1 a)',
    content: '云服务商应：\n对资源进行分析并确保可用性；', supervision: [],
  } ] } });

  const review = await repository.getReview('project-1', 'job-1');
  assert.equal(review.summary.matchedCount, 1);
  assert.equal(review.summary.contentDifferenceCount, 0);
});

test('revalidates assignments against the current standard and drops stale semicolon warnings', async () => {
  const repository = new ProjectWorkbookImportRepository({
    async query(sql) {
      if (sql.includes('FROM project_cloud_centers')) return { rows: [] };
      if (sql.includes('FROM project_standard_versions psv')) return { rows: [ {
        id: 'item-12004', item_code: '12.1.1 c)', standard_number: '31168-2023-12004',
        explanation: null, content: '按照[赋值：云服务商定义的频率]，审查事件处理计划。',
      } ] };
      if (sql.includes('FROM project_standard_items')) return { rows: [ {
        standard_item_id: 'item-12004', item_code_snapshot: '12.1.1 c)', standard_number_snapshot: '31168-2023-12004',
        explanation_snapshot: null, content_snapshot: '按照[赋值：云服务商定义的频率]，审查事件处理计划。',
      } ] };
      throw new Error(`Unexpected query: ${sql}`);
    },
  });
  repository.getJob = async () => ({ payload: { importMode: 'answer', rows: [ {
    sourceKind: 'answer', sourceSheet: '应答汇总', sourceRow: 2, standardNumber: '31168-2023-12004',
    assignmentText: '云服务商定义的频率：一年一次',
    assignmentDetails: [ {
      type: 'assignment', label: '云服务商定义的频率', placeholder: '[赋值;云服务商定义的频率]',
      placeholderId: 'assignment:1', parentSelectionId: null, value: '一年一次', selected: true,
      reviewRequired: true, reviewReason: '赋值占位符使用分号作为提示与说明的分隔符，建议在系统条款编辑中修正为中文冒号。',
    } ],
  } ] } });
  repository.listProjectCloudCenters = async () => [];
  repository.listProjectStandardItems = async () => [ {
    standard_item_id: 'item-12004', item_code_snapshot: '12.1.1 c)', standard_number_snapshot: '31168-2023-12004',
    explanation_snapshot: null, content_snapshot: '按照[赋值;云服务商定义的频率],审查事件处理计划。',
  } ];
  const review = await repository.getReview('project-1', 'job-1');
  assert.equal(review.summary.assignmentReviewCount, 0);
  assert.equal(review.matches[0].assignmentDetails[0].value, '一年一次');
  assert.equal(review.matches[0].assignmentDetails[0].reviewRequired, false);
  assert.equal(review.matches[0].assignmentDetails[0].reviewReason, null);
});

test('compares imported answer fields with current project values', async () => {
  const repository = new ProjectWorkbookImportRepository({ query: async () => ({ rows: [] }) });
  repository.getJob = async () => ({ payload: { importMode: 'answer', rows: [ {
    sourceKind: 'answer', sourceSheet: 'Sheet1', sourceRow: 3, standardNumber: 'STD-1',
    clauseNumber: '1.1',
    assignmentText: '频率：每年一次', complianceDescription: '新的制度描述',
    actualEvidence: '新的实际证据', answerNotes: '原备注', applicability: null,
    answerStatus: 'partially_satisfied', isKey: true,
  } ] } });
  repository.listProjectCloudCenters = async () => [];
  repository.listProjectStandardItems = async () => [ {
    standard_item_id: 'item-1', item_code_snapshot: '1.1', standard_number_snapshot: 'STD-1',
    explanation_snapshot: null, content_snapshot: '按照[赋值：频率]执行。',
    current_clause_assignment: '每月一次', current_assignment_details: [],
    current_compliance_description: '旧的制度描述', current_actual_evidence: '旧的实际证据',
    current_applicability: 'applicable', current_status: 'satisfied',
    current_is_key: false, current_answer_notes: '原备注',
  } ];
  const review = await repository.getReview('project-1', 'job-1');
  assert.equal(review.summary.changedMatchCount, 1);
  assert.equal(review.summary.changedFieldCount, 5);
  assert.equal(review.summary.previewFieldCount, 7);
  assert.deepEqual(review.matches[0].importChanges.map(change => change.label), [
    '应答赋值', '制度符合性描述', '实际证据', '符合性', '重点项',
  ]);
  assert.deepEqual(review.previewRows[0].importFields.map(field => field.label), [
    '应答赋值', '制度符合性描述', '实际证据', '适用性', '符合性', '重点项', '备注',
  ]);
  assert.equal(review.previewRows[0].importFields.find(field => field.label === '备注').changed, false);
  const applicability = review.previewRows[0].importFields.find(change => change.label === '适用性');
  assert.equal(applicability.preservedBlank, true);
  assert.equal(applicability.changed, false);
  assert.equal(applicability.before, '适用');
  assert.equal(applicability.after, '适用');
  const status = review.previewRows[0].importFields.find(change => change.label === '符合性');
  assert.equal(status.beforeSegments.map(segment => segment.text).join(''), '符合');
  assert.equal(status.afterSegments.map(segment => segment.text).join(''), '部分符合');
  assert.equal(review.previewRows[0].importFields.some(change => change.label === '备注' && change.changed), false);
});

test('previews filled rows even when every provided value is unchanged', async () => {
  const repository = new ProjectWorkbookImportRepository({ query: async () => ({ rows: [] }) });
  repository.getJob = async () => ({ payload: { importMode: 'answer', rows: [ {
    sourceKind: 'answer', sourceSheet: 'Sheet1', sourceRow: 4, standardNumber: 'STD-SAME',
    complianceDescription: '保持不变的描述',
  } ] } });
  repository.listProjectCloudCenters = async () => [];
  repository.listProjectStandardItems = async () => [ {
    standard_item_id: 'item-same', item_code_snapshot: '1.2', standard_number_snapshot: 'STD-SAME',
    explanation_snapshot: null, content_snapshot: '普通条款。',
    current_compliance_description: '保持不变的描述',
  } ];
  const review = await repository.getReview('project-1', 'job-1');
  assert.equal(review.summary.previewMatchCount, 1);
  assert.equal(review.summary.changedMatchCount, 0);
  assert.deepEqual(review.previewRows[0].importFields.map(field => field.label), [
    '制度符合性描述', '实际证据', '适用性', '符合性', '备注',
  ]);
  assert.equal(review.previewRows[0].importFields[0].changed, false);
  assert.equal(review.previewRows[0].importFields[0].preservedBlank, false);
  assert.deepEqual(
    review.previewRows[0].importFields.slice(1).map(field => ({ preservedBlank: field.preservedBlank, changed: field.changed })),
    [
      { preservedBlank: true, changed: false },
      { preservedBlank: true, changed: false },
      { preservedBlank: true, changed: false },
      { preservedBlank: true, changed: false },
    ]
  );
});

test('paginates all filled preview rows on the server', async () => {
  const payloadRows = Array.from({ length: 21 }, (_, index) => ({
    sourceKind: 'answer', sourceSheet: 'Sheet1', sourceRow: index + 3,
    standardNumber: `STD-${index + 1}`,
    complianceDescription: `导入描述 ${index + 1}`,
  }));
  const standardItems = payloadRows.map((row, index) => ({
    standard_item_id: `item-${index + 1}`, item_code_snapshot: `1.${index + 1}`,
    standard_number_snapshot: row.standardNumber,
    explanation_snapshot: null, content_snapshot: '普通条款。',
    current_compliance_description: `当前描述 ${index + 1}`,
  }));
  const repository = new ProjectWorkbookImportRepository({ query: async () => ({ rows: [] }) });
  repository.getJob = async () => ({ payload: { importMode: 'answer', rows: payloadRows } });
  repository.listProjectCloudCenters = async () => [];
  repository.listProjectStandardItems = async () => standardItems;
  const review = await repository.getReview('project-1', 'job-1', { previewPage: 2, previewPageSize: 20 });
  assert.equal(review.previewPagination.total, 21);
  assert.equal(review.previewPagination.page, 2);
  assert.equal(review.previewPagination.pageCount, 2);
  assert.equal(review.previewPagination.first, 21);
  assert.equal(review.previewPagination.last, 21);
  assert.equal(review.previewRows.length, 1);
  assert.equal(review.previewRows[0].standardNumber, 'STD-21');
});

test('filters preview by rows with changes while retaining the whole row fields', async () => {
  const repository = new ProjectWorkbookImportRepository({ query: async () => ({ rows: [] }) });
  repository.getJob = async () => ({ payload: { importMode: 'answer', rows: [
    {
      sourceKind: 'answer', sourceSheet: 'Sheet1', sourceRow: 2,
      standardNumber: 'STD-CHANGED', complianceDescription: '新描述',
      actualEvidence: '相同证据',
    },
    {
      sourceKind: 'answer', sourceSheet: 'Sheet1', sourceRow: 3,
      standardNumber: 'STD-SAME', complianceDescription: '相同描述',
    },
  ] } });
  repository.listProjectCloudCenters = async () => [];
  repository.listProjectStandardItems = async () => [ {
    standard_item_id: 'item-changed', item_code_snapshot: '1.1', standard_number_snapshot: 'STD-CHANGED',
    explanation_snapshot: null, content_snapshot: '普通条款。',
    current_compliance_description: '旧描述', current_actual_evidence: '相同证据',
  }, {
    standard_item_id: 'item-same', item_code_snapshot: '1.2', standard_number_snapshot: 'STD-SAME',
    explanation_snapshot: null, content_snapshot: '普通条款。',
    current_compliance_description: '相同描述',
  } ];
  const all = await repository.getReview('project-1', 'job-1');
  const onlyChanged = await repository.getReview('project-1', 'job-1', { previewChangedOnly: true });
  assert.equal(all.previewPagination.total, 2);
  assert.equal(onlyChanged.previewChangedOnly, true);
  assert.equal(onlyChanged.previewPagination.total, 1);
  assert.equal(onlyChanged.previewRows.length, 1);
  assert.equal(onlyChanged.previewRows[0].standardNumber, 'STD-CHANGED');
  assert.deepEqual(onlyChanged.previewRows[0].importFields.map(field => field.label), [
    '制度符合性描述', '实际证据', '适用性', '符合性', '备注',
  ]);
  assert.deepEqual(onlyChanged.previewRows[0].importFields.map(field => field.changed), [ true, false, false, false, false ]);
  assert.deepEqual(onlyChanged.previewRows[0].importFields.map(field => field.preservedBlank), [ false, false, true, true, true ]);
});

test('previews a branch import against the selected branch and excludes global-only fields', async () => {
  const repository = new ProjectWorkbookImportRepository({ query: async () => ({ rows: [] }) });
  repository.getJob = async () => ({ payload: {
    importMode: 'answer', importScope: 'branch', targetBranchId: 'branch-1',
    standardVersionId: 'version-1',
    rows: [ {
      sourceKind: 'answer', sourceSheet: 'Sheet1', sourceRow: 3, standardNumber: '31168-2023-07002',
      assignmentText: '不应预览的全局赋值', isKey: true,
      complianceDescription: '分支措施新描述', actualEvidence: '分支证据A\n分支证据B',
      applicability: 'applicable', answerStatus: 'satisfied', answerNotes: '分支备注',
    } ],
  } });
  repository.listProjectCloudCenters = async () => [ { id: 'branch-1', code: 'BRANCH-1', name: '抚州' } ];
  let requestedBranch = null;
  repository.listProjectStandardItems = async (projectId, branchId) => {
    requestedBranch = branchId;
    return [ {
      standard_item_id: 'item-07002', item_code_snapshot: '7.1.1 a)', standard_number_snapshot: '31168-2023-07002',
      explanation_snapshot: null, content_snapshot: '监控外部边界。',
      current_compliance_description: '旧分支描述', current_actual_evidence: '分支证据A',
      current_applicability: 'unspecified', current_status: 'unassessed',
    } ];
  };
  const review = await repository.getReview('project-1', 'job-1');
  assert.equal(requestedBranch, 'branch-1');
  assert.equal(review.branchImport, true);
  assert.equal(review.branch.name, '抚州');
  assert.equal(review.summary.importScope, 'branch');
  assert.equal(review.summary.evidenceItemCount, 2);
  assert.deepEqual(review.previewRows[0].importFields.map(field => field.label), [
    '安全措施运行情况描述', '实际证据', '适用性', '符合性', '备注',
  ]);
  assert.equal(review.previewRows[0].importFields.some(field => field.label === '应答赋值'), false);
  assert.equal(review.previewRows[0].importFields.some(field => field.label === '重点项'), false);
});

test('previews multi-branch rows against each target branch independently', async () => {
  const repository = new ProjectWorkbookImportRepository({ query: async () => ({ rows: [] }) });
  repository.getJob = async () => ({ payload: {
    importMode: 'answer', importScope: 'branches', standardVersionId: 'version-1',
    branchSheets: [
      { sheetName: '抚州', branchName: '抚州', branchCode: 'FZ', branchId: 'branch-fz', filledRowCount: 1 },
      { sheetName: '新疆', branchName: '新疆', branchCode: 'XJ', branchId: 'branch-xj', filledRowCount: 1 },
    ],
    rows: [ {
      sourceKind: 'answer', sourceSheet: '抚州', sourceRow: 3,
      standardNumber: 'STD-07002', branchName: '抚州', branchCode: 'FZ', branchId: 'branch-fz',
      complianceDescription: '抚州新措施', actualEvidence: '相同证据名称',
    }, {
      sourceKind: 'answer', sourceSheet: '新疆', sourceRow: 3,
      standardNumber: 'STD-07002', branchName: '新疆', branchCode: 'XJ', branchId: 'branch-xj',
      complianceDescription: '新疆新措施', actualEvidence: '相同证据名称',
    } ],
  } });
  repository.listProjectCloudCenters = async () => [
    { id: 'branch-fz', code: 'FZ', name: '抚州' },
    { id: 'branch-xj', code: 'XJ', name: '新疆' },
  ];
  let includeAnswers = null;
  repository.listProjectStandardItems = async (projectId, branchId, versionId, include) => {
    includeAnswers = include;
    return [ {
      standard_item_id: 'item-07002', item_code_snapshot: '7.1.1 a)',
      standard_number_snapshot: 'STD-07002', explanation_snapshot: null, content_snapshot: '条款正文。',
    } ];
  };
  repository.listProjectBranchAnswerStates = async () => [
    {
      standard_item_id: 'item-07002', cloud_center_id: 'branch-fz',
      current_compliance_description: '抚州旧措施', current_actual_evidence: '相同证据名称',
    },
    {
      standard_item_id: 'item-07002', cloud_center_id: 'branch-xj',
      current_compliance_description: '新疆旧措施', current_actual_evidence: '相同证据名称',
    },
  ];
  const review = await repository.getReview('project-1', 'job-1');
  assert.equal(includeAnswers, false);
  assert.equal(review.branchSheetImport, true);
  assert.equal(review.summary.importScope, 'branches');
  assert.equal(review.summary.branchCount, 2);
  assert.equal(review.summary.evidenceItemCount, 2);
  assert.deepEqual(review.previewRows.map(row => row.branchName), [ '抚州', '新疆' ]);
  assert.deepEqual(review.previewRows.map(row => row.importFields[0].before), [ '抚州旧措施', '新疆旧措施' ]);
  assert.deepEqual(review.previewRows.map(row => row.importFields[1].changed), [ false, false ]);
});

test('does not show global answer values when the target branch answer is empty', async () => {
  const repository = new ProjectWorkbookImportRepository({ query: async () => ({ rows: [] }) });
  repository.getJob = async () => ({ payload: {
    importMode: 'answer', importScope: 'branches', standardVersionId: 'version-1',
    branchSheets: [
      { sheetName: '抚州', branchName: '抚州', branchCode: 'FZ', branchId: 'branch-fz', filledRowCount: 1 },
    ],
    rows: [ {
      sourceKind: 'answer', sourceSheet: '抚州', sourceRow: 3,
      standardNumber: 'STD-07002', branchName: '抚州', branchCode: 'FZ', branchId: 'branch-fz',
      complianceDescription: '分支新措施', actualEvidence: '分支新证据',
      applicability: 'applicable', answerStatus: 'satisfied', answerNotes: '分支备注',
    } ],
  } });
  repository.listProjectCloudCenters = async () => [
    { id: 'branch-fz', code: 'FZ', name: '抚州' },
  ];
  repository.listProjectStandardItems = async () => [ {
    standard_item_id: 'item-07002', item_code_snapshot: '7.1.1 a)',
    standard_number_snapshot: 'STD-07002', explanation_snapshot: null, content_snapshot: '条款正文。',
    // Defensive mock: even if a global value leaks from the standard query,
    // multi-branch preview must not use it as the branch's current value.
    current_compliance_description: '不应显示的全局描述',
    current_actual_evidence: '不应显示的全局证据',
    current_applicability: 'not_applicable',
    current_status: 'not_satisfied',
    current_answer_notes: '不应显示的全局备注',
  } ];
  repository.listProjectBranchAnswerStates = async () => [];
  const review = await repository.getReview('project-1', 'job-1');
  const fields = Object.fromEntries(review.previewRows[0].importFields.map(field => [ field.key, field ]));
  assert.equal(fields.compliance_description.before, '');
  assert.equal(fields.actual_evidence.before, '');
  assert.equal(fields.applicability.before, '未标记');
  assert.equal(fields.status.before, '未标记');
  assert.equal(fields.answer_notes.before, '');
});

test('does not import an assignment value when the matched standard item has no assignment placeholder', async () => {
  const repository = new ProjectWorkbookImportRepository({ query: async () => ({ rows: [] }) });
  repository.getJob = async () => ({ payload: { importMode: 'answer', rows: [ {
    sourceKind: 'answer', sourceSheet: 'Sheet1', sourceRow: 120, standardNumber: '31168-2023-12055',
    assignmentText: '赋值：每日', assignmentDetails: [], complianceDescription: '制度要求',
  } ] } });
  repository.listProjectCloudCenters = async () => [];
  repository.listProjectStandardItems = async () => [ {
    standard_item_id: 'item-12055', item_code_snapshot: '12.5.5', standard_number_snapshot: '31168-2023-12055',
    explanation_snapshot: null, content_snapshot: '普通条款，不含占位符。',
  } ];
  const review = await repository.getReview('project-1', 'job-1');
  assert.equal(review.summary.matchedCount, 1);
  assert.equal(review.matches[0].assignmentText, '');
  assert.equal(review.matches[0].assignmentDetails.length, 0);
  assert.equal(Object.hasOwn(review.summary, 'assignmentIgnoredCount'), false);
});

test('does not match an answer to a parent explanation absent from the project snapshot', async () => {
  const repository = new ProjectWorkbookImportRepository({ query: async () => ({ rows: [] }) });
  repository.getJob = async () => ({ payload: { importMode: 'answer', rows: [ {
    sourceKind: 'answer', sourceSheet: 'Sheet1', sourceRow: 12, standardNumber: '31168-2023-08037',
    assignmentText: '云服务商定义的强制实施的访问控制策略：租户默认策略', assignmentDetails: [],
  } ] } });
  repository.listProjectCloudCenters = async () => [];
  repository.listProjectStandardItems = async () => [ {
    standard_item_id: 'item-08038', item_code_snapshot: '8.1.1 a)', standard_number_snapshot: '31168-2023-08038',
    explanation_snapshot: '云服务商应：', content_snapshot: '执行访问控制。',
  } ];
  repository.listProjectSourceItems = async () => [
    { id: 'item-08037', item_code: '8.1.1', standard_number: '31168-2023-08037', explanation: '[赋值：云服务商定义的强制实施的访问控制策略]', content: '[赋值：云服务商定义的强制实施的访问控制策略]', chapter_code: '8' },
    { id: 'item-08038', item_code: '8.1.1 a)', standard_number: '31168-2023-08038', explanation: '云服务商应：', content: '执行访问控制。', chapter_code: '8' },
  ];
  const review = await repository.getReview('project-1', 'job-1');
  assert.equal(review.summary.matchedCount, 0);
  assert.equal(review.summary.unmatchedCount, 1);
  assert.equal(review.summary.snapshotMissingCount, 1);
  assert.match(review.unmatched[0].reason, /项目快照缺少此项/);
});

test('writes assignment details, implementation requirements, and real evidence in answer-import mode', async () => {
  const calls = [];
  const payload = { importMode: 'answer', rows: [ {
    sourceKind: 'answer', standardNumber: '31168-2023-06033', clauseNumber: '6.3.1 a)',
    assignmentText: '云服务商定义的安全要求：采购合同',
    assignmentDetails: [ { type: 'assignment', label: '云服务商定义的安全要求', placeholder: '[赋值：云服务商定义的安全要求]', placeholderId: '31168-2023-06033#1', parentSelectionId: null, selected: true, value: '采购合同', reviewRequired: false } ],
    complianceDescription: '制定统一要求。', actualEvidence: '《采购管理规范》',
    cloudCenters: {}, supervision: [],
  } ] };
  const client = {
    async query(sql, values) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      calls.push({ statement, values });
      if (statement === 'BEGIN' || statement === 'COMMIT' || statement === 'ROLLBACK') return { rowCount: 0, rows: [] };
      if (statement.includes('FROM project_data_import_jobs') && statement.includes('FOR UPDATE')) {
        return { rowCount: 1, rows: [ { id: 'job-1', status: 'ready', original_filename: 'answers.xlsx', payload, cloud_mapping: {} } ] };
      }
      if (statement.includes('FROM project_cloud_centers')) return { rowCount: 0, rows: [] };
      if (statement.includes('WITH project_items AS')) return { rowCount: 1, rows: [ {
        standard_item_id: 'item-1', source_item_id: 'item-1', item_code_snapshot: '6.3.1 a)', standard_number_snapshot: '31168-2023-06033',
        explanation_snapshot: null, content_snapshot: '采购合同中提出安全要求[赋值：云服务商定义的安全要求]。',
        item_code: '6.3.1 a)', standard_number: '31168-2023-06033',
        explanation: null, content: '采购合同中提出安全要求[赋值：云服务商定义的安全要求]。',
        snapshot_missing: false,
      } ] };
      if (statement.includes('FROM project_standard_items')) return { rowCount: 1, rows: [ {
        standard_item_id: 'item-1', item_code_snapshot: '6.3.1 a)', standard_number_snapshot: '31168-2023-06033',
        explanation_snapshot: null, content_snapshot: '采购合同中提出安全要求[赋值：云服务商定义的安全要求]。',
      } ] };
      if (statement.startsWith('INSERT INTO project_standard_answers')) return { rowCount: 1, rows: [ { id: 'answer-1' } ] };
      if (statement.includes('FROM answer_evidence_descriptors')) return { rowCount: 0, rows: [] };
      if (statement.startsWith('INSERT INTO answer_evidence_descriptors')) return { rowCount: 1, rows: [ { id: `descriptor-${calls.length}` } ] };
      if (statement.startsWith('UPDATE answer_evidence_descriptors')) return { rowCount: 1, rows: [] };
      if (statement.startsWith('UPDATE project_data_import_jobs')) return { rowCount: 1, rows: [] };
      throw new Error(`Unexpected query: ${statement}`);
    },
    release() {},
  };
  const repository = new ProjectWorkbookImportRepository({ connect: async () => client });
  const result = await repository.apply({
    projectId: 'project-1', jobId: 'job-1', cloudCenterIds: [ null ],
    acknowledgeUnmatched: false, acknowledgeContentDifferences: false,
    acknowledgeAssignmentReview: false, actorId: 'user-1',
  });
  const answerWrite = calls.find(call => call.statement.startsWith('INSERT INTO project_standard_answers'));
  assert.ok(answerWrite);
  assert.equal(JSON.parse(answerWrite.values[4])[0].value, '采购合同');
  assert.equal(JSON.parse(answerWrite.values[4])[0].placeholderId, '31168-2023-06033#1');
  assert.equal(JSON.parse(answerWrite.values[4])[0].selected, true);
  assert.equal(answerWrite.values[5], '制定统一要求。');
  assert.equal(answerWrite.values[6], '《采购管理规范》');
  assert.equal(answerWrite.values[7], null);
  assert.equal(answerWrite.values[8], null);
  assert.equal(answerWrite.values[12], false);
  assert.doesNotMatch(answerWrite.statement, /expected_evidence/);
  assert.match(answerWrite.statement, /is_key = CASE WHEN \$13 THEN EXCLUDED\.is_key ELSE project_standard_answers\.is_key END/);
  assert.match(answerWrite.statement, /applicability = COALESCE\(\$8, project_standard_answers\.applicability\)/);
  assert.match(answerWrite.statement, /status = COALESCE\(\$9, project_standard_answers\.status\)/);
  assert.equal(result.matchedCount, 1);
  assert.equal(result.evidenceCount, 1);
  assert.equal(result.cloudAnswerCount, 0);
});

test('writes only the selected branch answer and its evidence during branch import', async () => {
  const calls = [];
  const payload = {
    importMode: 'answer', importScope: 'branch', targetBranchId: 'branch-1',
    standardVersionId: 'version-1',
    rows: [ {
      sourceKind: 'answer', standardNumber: '31168-2023-07002', clauseNumber: '7.1.1 a)',
      assignmentText: '不应写入的赋值', isKey: true,
      complianceDescription: '分支安全措施描述', actualEvidence: '分支证据A\n分支证据B',
      applicability: 'applicable', answerStatus: 'satisfied', answerNotes: '分支备注',
      assignmentDetails: [], cloudCenters: {}, supervision: [],
    } ],
  };
  const previewHash = branchAnswerFingerprint([ {
    branchId: 'branch-1', standardItemId: 'item-07002',
    current_compliance_description: null, current_actual_evidence: null,
    current_applicability: null, current_status: null, current_answer_notes: null,
  } ]);
  const client = {
    async query(sql, values) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      calls.push({ statement, values });
      if ([ 'BEGIN', 'COMMIT', 'ROLLBACK' ].includes(statement)) return { rowCount: 0, rows: [] };
      if (statement.includes('FROM project_data_import_jobs') && statement.includes('FOR UPDATE')) {
        return { rowCount: 1, rows: [ {
          id: 'job-1', status: 'ready', original_filename: 'branch.xlsx', payload,
          cloud_mapping: { preview: { hash: previewHash } },
        } ] };
      }
      if (statement.includes('FROM project_cloud_centers')) {
        return { rowCount: 1, rows: [ { id: 'branch-1', code: 'BRANCH-1', name: '抚州' } ] };
      }
      if (statement.includes('FROM project_standard_answers')) return { rowCount: 0, rows: [] };
      if (statement.includes('WITH project_items AS')) return { rowCount: 1, rows: [ {
        standard_item_id: 'item-07002', source_item_id: 'item-07002',
        item_code_snapshot: '7.1.1 a)', standard_number_snapshot: '31168-2023-07002',
        explanation_snapshot: null, content_snapshot: '监控外部边界。',
        item_code: '7.1.1 a)', standard_number: '31168-2023-07002',
        explanation: null, content: '监控外部边界。', snapshot_missing: false, chapter_code: '7',
      } ] };
      if (statement.startsWith('INSERT INTO project_standard_answers')) {
        return { rowCount: 1, rows: [ { id: 'branch-answer-1' } ] };
      }
      if (statement.includes('FROM answer_evidence_descriptors')) return { rowCount: 0, rows: [] };
      if (statement.startsWith('INSERT INTO answer_evidence_descriptors')) {
        return { rowCount: 1, rows: [ { id: `descriptor-${calls.length}` } ] };
      }
      if (statement.startsWith('UPDATE answer_evidence_descriptors')) return { rowCount: 1, rows: [] };
      if (statement.startsWith('UPDATE project_data_import_jobs')) return { rowCount: 1, rows: [] };
      throw new Error(`Unexpected query: ${statement}`);
    },
    release() {},
  };
  const repository = new ProjectWorkbookImportRepository({ connect: async () => client });
  const result = await repository.apply({
    projectId: 'project-1', jobId: 'job-1', cloudCenterIds: [],
    acknowledgeUnmatched: false, acknowledgeContentDifferences: false,
    acknowledgeAssignmentReview: false, actorId: 'user-1',
  });
  const answerWrite = calls.find(call => call.statement.startsWith('INSERT INTO project_standard_answers'));
  assert.ok(answerWrite);
  assert.match(answerWrite.statement, /cloud_center_id/);
  assert.doesNotMatch(answerWrite.statement, /clause_assignment|assignment_details|is_key|pending_evidence|responsible_text/);
  assert.deepEqual(answerWrite.values, [
    'project-1', 'item-07002', 'branch-1', '分支安全措施描述',
    '分支证据A\n分支证据B', 'applicable', 'satisfied', '分支备注',
  ]);
  assert.equal(calls.filter(call => call.statement.startsWith('INSERT INTO project_standard_answers')).length, 1);
  assert.equal(calls.filter(call => call.statement.startsWith('INSERT INTO answer_evidence_descriptors')).length, 2);
  assert.equal(result.importScope, 'branch');
  assert.equal(result.answerCount, 0);
  assert.equal(result.cloudAnswerCount, 1);
  assert.equal(result.evidenceCount, 2);
  assert.equal(result.definitionCount, 0);
  assert.equal(result.executionCount, 0);
});

test('branch fingerprint distinguishes an inserted answer from an empty branch state', () => {
  const previewRows = [ {
    standard_item_id: 'item-07002', cloud_center_id: 'branch-1',
    current_compliance_description: null, current_actual_evidence: null,
    current_applicability: null, current_status: null, current_answer_notes: null,
  } ];
  const currentRows = [ {
    standard_item_id: 'item-07002', cloud_center_id: 'branch-1',
    current_compliance_description: '并发修改后的措施',
    current_actual_evidence: '并发修改证据',
    current_applicability: 'applicable',
    current_status: 'partially_satisfied',
    current_answer_notes: '并发冲突测试',
  } ];
  const previewHash = branchAnswerFingerprint(previewRows.map(row => ({
    branchId: row.cloud_center_id,
    standardItemId: row.standard_item_id,
    ...answerFingerprintState(row),
  })));
  const currentHash = branchAnswerFingerprint(currentRows.map(row => ({
    branchId: row.cloud_center_id,
    standardItemId: row.standard_item_id,
    ...answerFingerprintState(row),
  })));
  assert.notEqual(previewHash, currentHash);
});

test('aborts branch import when the branch answer changed after preview', async () => {
  const calls = [];
  const payload = {
    importMode: 'answer', importScope: 'branch', targetBranchId: 'branch-1',
    standardVersionId: 'version-1',
    rows: [ {
      sourceKind: 'answer', standardNumber: 'STD-07002', clauseNumber: '7.1.1 a)',
      complianceDescription: '导入措施', actualEvidence: '导入证据',
      applicability: 'applicable', answerStatus: 'satisfied', answerNotes: '',
      assignmentDetails: [], cloudCenters: {}, supervision: [],
    } ],
  };
  const previewHash = branchAnswerFingerprint([ {
    branchId: 'branch-1', standardItemId: 'item-07002',
    current_compliance_description: '预览时措施', current_actual_evidence: null,
    current_applicability: 'applicable', current_status: 'partially_satisfied', current_answer_notes: null,
  } ]);
  const client = {
    async query(sql, values) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      calls.push({ statement, values });
      if ([ 'BEGIN', 'ROLLBACK' ].includes(statement)) return { rowCount: 0, rows: [] };
      if (statement.includes('FROM project_data_import_jobs') && statement.includes('FOR UPDATE')) {
        return { rowCount: 1, rows: [ {
          id: 'job-1', status: 'ready', original_filename: 'branch.xlsx', payload,
          cloud_mapping: { preview: { hash: previewHash } },
        } ] };
      }
      if (statement.includes('FROM project_cloud_centers')) {
        return { rowCount: 1, rows: [ { id: 'branch-1', code: 'BRANCH-1', name: '抚州' } ] };
      }
      if (statement.includes('WITH project_items AS')) return { rowCount: 1, rows: [ {
        standard_item_id: 'item-07002', source_item_id: 'item-07002',
        item_code_snapshot: '7.1.1 a)', standard_number_snapshot: 'STD-07002',
        explanation_snapshot: null, content_snapshot: '条款正文。',
        item_code: '7.1.1 a)', standard_number: 'STD-07002',
        explanation: null, content: '条款正文。', snapshot_missing: false, chapter_code: '7',
      } ] };
      if (statement.includes('FROM project_standard_answers')) {
        return { rowCount: 1, rows: [ {
          standard_item_id: 'item-07002', branch_id: 'branch-1',
          compliance_description: '预览后被其他人修改',
          actual_evidence: null,
          applicability: 'applicable',
          status: 'satisfied',
          answer_notes: null,
        } ] };
      }
      throw new Error(`Unexpected query: ${statement}`);
    },
    release() {},
  };
  const repository = new ProjectWorkbookImportRepository({ connect: async () => client });
  await assert.rejects(
    repository.apply({
      projectId: 'project-1', jobId: 'job-1', cloudCenterIds: [],
      acknowledgeUnmatched: false, acknowledgeContentDifferences: false,
      acknowledgeAssignmentReview: false, actorId: 'user-1',
    }),
    error => error.code === 'PROJECT_IMPORT_PREVIEW_STALE' && /已被修改/.test(error.message),
  );
  assert.ok(calls.some(call => call.statement === 'ROLLBACK'));
  assert.equal(calls.some(call => call.statement.startsWith('INSERT INTO project_standard_answers')), false);
});

test('writes each multi-branch sheet to its own branch and keeps same-name evidence isolated', async () => {
  const calls = [];
  const payload = {
    importMode: 'answer', importScope: 'branches', standardVersionId: 'version-1',
    rows: [ {
      sourceKind: 'answer', standardNumber: 'STD-07002', clauseNumber: '7.1.1 a)',
      sourceSheet: '抚州', branchName: '抚州', branchCode: 'FZ', branchId: 'branch-fz',
      complianceDescription: '抚州措施', actualEvidence: '同名证据',
      applicability: 'applicable', answerStatus: 'satisfied', answerNotes: '',
      assignmentDetails: [], cloudCenters: {}, supervision: [],
    }, {
      sourceKind: 'answer', standardNumber: 'STD-07002', clauseNumber: '7.1.1 a)',
      sourceSheet: '新疆', branchName: '新疆', branchCode: 'XJ', branchId: 'branch-xj',
      complianceDescription: '新疆措施', actualEvidence: '同名证据',
      applicability: 'applicable', answerStatus: 'partially_satisfied', answerNotes: '',
      assignmentDetails: [], cloudCenters: {}, supervision: [],
    } ],
  };
  const previewHash = branchAnswerFingerprint([
    {
      branchId: 'branch-fz', standardItemId: 'item-07002',
      current_compliance_description: null, current_actual_evidence: null,
      current_applicability: null, current_status: null, current_answer_notes: null,
    },
    {
      branchId: 'branch-xj', standardItemId: 'item-07002',
      current_compliance_description: null, current_actual_evidence: null,
      current_applicability: null, current_status: null, current_answer_notes: null,
    },
  ]);
  const client = {
    async query(sql, values) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      calls.push({ statement, values });
      if ([ 'BEGIN', 'COMMIT', 'ROLLBACK' ].includes(statement)) return { rowCount: 0, rows: [] };
      if (statement.includes('FROM project_data_import_jobs') && statement.includes('FOR UPDATE')) {
        return { rowCount: 1, rows: [ {
          id: 'job-1', status: 'ready', original_filename: 'branches.xlsx', payload,
          cloud_mapping: { preview: { hash: previewHash } },
        } ] };
      }
      if (statement.includes('FROM project_cloud_centers')) {
        return { rowCount: 2, rows: [
          { id: 'branch-fz', code: 'FZ', name: '抚州' },
          { id: 'branch-xj', code: 'XJ', name: '新疆' },
        ] };
      }
      if (statement.includes('FROM project_standard_answers')) return { rowCount: 0, rows: [] };
      if (statement.includes('WITH project_items AS')) return { rowCount: 1, rows: [ {
        standard_item_id: 'item-07002', source_item_id: 'item-07002',
        item_code_snapshot: '7.1.1 a)', standard_number_snapshot: 'STD-07002',
        explanation_snapshot: null, content_snapshot: '条款正文。',
        item_code: '7.1.1 a)', standard_number: 'STD-07002',
        explanation: null, content: '条款正文。', snapshot_missing: false, chapter_code: '7',
      } ] };
      if (statement.startsWith('INSERT INTO project_standard_answers')) {
        return { rowCount: 1, rows: [ { id: `answer-${values[2]}` } ] };
      }
      if (statement.includes('FROM answer_evidence_descriptors')) return { rowCount: 0, rows: [] };
      if (statement.startsWith('INSERT INTO answer_evidence_descriptors')) {
        return { rowCount: 1, rows: [ { id: `descriptor-${calls.length}` } ] };
      }
      if (statement.startsWith('UPDATE answer_evidence_descriptors')) return { rowCount: 1, rows: [] };
      if (statement.startsWith('UPDATE project_data_import_jobs')) return { rowCount: 1, rows: [] };
      throw new Error(`Unexpected query: ${statement}`);
    },
    release() {},
  };
  const repository = new ProjectWorkbookImportRepository({ connect: async () => client });
  const result = await repository.apply({
    projectId: 'project-1', jobId: 'job-1', cloudCenterIds: [],
    acknowledgeUnmatched: false, acknowledgeContentDifferences: false,
    acknowledgeAssignmentReview: false, actorId: 'user-1',
  });
  const answerWrites = calls.filter(call => call.statement.startsWith('INSERT INTO project_standard_answers'));
  const descriptorWrites = calls.filter(call => call.statement.startsWith('INSERT INTO answer_evidence_descriptors'));
  assert.deepEqual(answerWrites.map(call => call.values[2]), [ 'branch-fz', 'branch-xj' ]);
  assert.deepEqual(answerWrites.map(call => call.values[3]), [ '抚州措施', '新疆措施' ]);
  assert.equal(descriptorWrites.length, 2);
  assert.deepEqual(descriptorWrites.map(call => call.values[2]), [ 'branch-fz', 'branch-xj' ]);
  assert.equal(result.importScope, 'branches');
  assert.equal(result.targetBranchId, null);
  assert.equal(result.cloudAnswerCount, 2);
  assert.equal(result.evidenceCount, 2);
});

test('does not add a missing parent standard item during answer import', async () => {
  const calls = [];
  const payload = { importMode: 'answer', rows: [ {
    sourceKind: 'answer', standardNumber: '31168-2023-08037',
    assignmentText: '强制实施的访问控制策略：租户默认策略',
    assignmentDetails: [ { type: 'assignment', label: '云服务商定义的强制实施的访问控制策略', placeholder: '[赋值：云服务商定义的强制实施的访问控制策略]', value: '租户默认策略', reviewRequired: false } ],
    cloudCenters: {}, supervision: [],
  } ] };
  const client = {
    async query(sql) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      calls.push(statement);
      if ([ 'BEGIN', 'COMMIT', 'ROLLBACK' ].includes(statement)) return { rowCount: 0, rows: [] };
      if (statement.includes('FROM project_data_import_jobs') && statement.includes('FOR UPDATE')) return { rowCount: 1, rows: [ { status: 'ready', payload, original_filename: 'answers.xlsx' } ] };
      if (statement.includes('FROM project_cloud_centers')) return { rowCount: 0, rows: [] };
      if (statement.startsWith('WITH project_items AS')) return { rowCount: 2, rows: [
        { standard_item_id: 'parent-08037', source_item_id: 'parent-08037', item_code_snapshot: '8.1.1', standard_number_snapshot: '31168-2023-08037', explanation_snapshot: '[赋值：云服务商定义的强制实施的访问控制策略]', content_snapshot: '[赋值：云服务商定义的强制实施的访问控制策略]', item_code: '8.1.1', standard_number: '31168-2023-08037', snapshot_missing: true, chapter_code: '8' },
        { standard_item_id: 'clause-08038', source_item_id: 'clause-08038', item_code_snapshot: '8.1.1 a)', standard_number_snapshot: '31168-2023-08038', explanation_snapshot: '云服务商应：', content_snapshot: '执行访问控制。', item_code: '8.1.1 a)', standard_number: '31168-2023-08038', snapshot_missing: false, chapter_code: '8' },
      ] };
      if (statement.startsWith('INSERT INTO project_standard_items')) return { rowCount: 1, rows: [ { standard_item_id: 'parent-08037' } ] };
      if (statement.startsWith('INSERT INTO project_standard_answers')) return { rowCount: 1, rows: [ { id: 'answer-08037' } ] };
      if (statement.startsWith('UPDATE project_data_import_jobs')) return { rowCount: 1, rows: [] };
      throw new Error(`Unexpected query: ${statement}`);
    },
    release() {},
  };
  const repository = new ProjectWorkbookImportRepository({ connect: async () => client });
  await assert.rejects(
    repository.apply({
      projectId: 'project-1', jobId: 'job-1', cloudCenterIds: [],
      acknowledgeUnmatched: false, acknowledgeContentDifferences: false,
      acknowledgeAssignmentReview: false, actorId: 'user-1',
    }),
    error => error.code === 'PROJECT_IMPORT_UNMATCHED',
  );
  assert.ok(calls.includes('ROLLBACK'));
  assert.equal(calls.some(statement => statement.startsWith('INSERT INTO project_standard_items')), false);
  assert.equal(calls.some(statement => statement.startsWith('INSERT INTO project_standard_answers')), false);
});

test('blocks unresolved assignment links until the reviewer acknowledges them', async () => {
  const calls = [];
  const payload = { importMode: 'answer', rows: [ {
    sourceKind: 'answer', standardNumber: '31168-2023-06033', clauseNumber: '6.3.1 a)',
    assignmentText: '云服务商定义的安全要求：x', assignmentDetails: [ {
      type: 'assignment', label: '云服务商定义的安全要求', placeholder: '[赋值：某项]',
      value: 'x', reviewRequired: true, reviewReason: '请确认映射。',
    } ],
    cloudCenters: {}, supervision: [],
  } ] };
  const client = {
    async query(sql) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      calls.push(statement);
      if ([ 'BEGIN', 'ROLLBACK' ].includes(statement)) return { rowCount: 0, rows: [] };
      if (statement.includes('FROM project_data_import_jobs') && statement.includes('FOR UPDATE')) return { rowCount: 1, rows: [ { status: 'ready', payload } ] };
      if (statement.includes('FROM project_cloud_centers')) return { rowCount: 0, rows: [] };
      if (statement.includes('WITH project_items AS')) return { rowCount: 1, rows: [ {
        standard_item_id: 'item-1', source_item_id: 'item-1', item_code_snapshot: '6.3.1 a)',
        standard_number_snapshot: '31168-2023-06033', explanation_snapshot: null, content_snapshot: '条款[赋值：某项]',
        item_code: '6.3.1 a)', standard_number: '31168-2023-06033', explanation: null,
        content: '条款[赋值：某项]', snapshot_missing: false,
      } ] };
      if (statement.includes('FROM project_standard_items')) return { rowCount: 1, rows: [ { standard_item_id: 'item-1', item_code_snapshot: '6.3.1 a)', standard_number_snapshot: '31168-2023-06033', explanation_snapshot: null, content_snapshot: '条款[赋值：某项]' } ] };
      throw new Error(`Unexpected query: ${statement}`);
    },
    release() {},
  };
  const repository = new ProjectWorkbookImportRepository({ connect: async () => client });
  await assert.rejects(
    repository.apply({ projectId: 'project-1', jobId: 'job-1', cloudCenterIds: [], acknowledgeUnmatched: false, acknowledgeContentDifferences: false, acknowledgeAssignmentReview: false }),
    error => error.code === 'PROJECT_IMPORT_ASSIGNMENT_REVIEW',
  );
  assert.equal(calls.some(statement => statement.startsWith('INSERT INTO project_standard_answers')), false);
});

test('strict official template mode rejects non-official headers, missing clause numbers, duplicates, and ignores isKey', () => {
  // Missing 条款号 -> returns null (non-official)
  assert.equal(parseAnswerWorkbookRows([ {
    name: '非官方表',
    rows: [
      [ '标准化编号', '制度符合性描述', '实际证据' ],
      [ '31168-2023-16001', '制度描述', '证据A' ],
    ],
  } ], { strictOfficialTemplate: true }), null);

  // Filled row missing 条款号 -> throws
  assert.throws(() => parseAnswerWorkbookRows([ {
    name: '标准甲',
    rows: [
      [ '标准化编号', '条款号', '应答赋值', '制度符合性描述', '实际证据', '适用性标记', '符合性标记', '备注' ],
      [ '31168-2023-16001', '', '', '填了内容但删了条款号', '', '', '', '' ],
    ],
  } ], { strictOfficialTemplate: true }), /缺少“条款号”/);

  // Duplicate 标准化编号 -> throws
  assert.throws(() => parseAnswerWorkbookRows([ {
    name: '标准甲',
    rows: [
      [ '标准化编号', '条款号', '应答赋值', '制度符合性描述', '实际证据', '适用性标记', '符合性标记', '备注' ],
      [ '31168-2023-16001', '16.1.1 a)', '', '第一行', '', '', '', '' ],
      [ '31168-2023-16001', '16.1.1 a)', '', '第二行', '', '', '', '' ],
    ],
  } ], { strictOfficialTemplate: true }), /标准化编号.*重复/);

  // Ignores legacy 是否重点项 column when present in strict official mode
  const parsed = parseAnswerWorkbookRows([ {
    name: '标准甲',
    rows: [
      [ '标准化编号', '条款号', '是否重点项', '应答赋值', '制度符合性描述', '实际证据', '适用性标记', '符合性标记', '备注' ],
      [ '31168-2023-16001', '16.1.1 a)', '是', '', '制度描述', '', '', '', '' ],
    ],
  } ], { strictOfficialTemplate: true });
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].isKey, null);
});

test('parseProjectWorkbookFile rejects non-official legacy wide workbooks', { skip: !ExcelJS }, async () => {
  const fs = require('node:fs/promises');
  const os = require('node:os');
  const path = require('node:path');
  const tmpFile = path.join(os.tmpdir(), `non-official-${Date.now()}.xlsx`);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('安全域');
  sheet.addRow([ '标准项编号', '条款号', '标准内容', '制度符合性描述' ]);
  sheet.addRow([ 16001, '16.1.1 a)', '标准正文', '制度描述' ]);
  await workbook.xlsx.writeFile(tmpFile);
  try {
    await assert.rejects(
      parseProjectWorkbookFile(tmpFile, 'non-official.xlsx'),
      error => error.status === 400 && /官方标准化导入模板/.test(error.message),
    );
  } finally {
    await fs.unlink(tmpFile).catch(() => {});
  }
});

test('getReview and apply block clause mismatch, not_required items, and invalid assignment format', async () => {
  const payload = {
    importMode: 'answer',
    rows: [
      {
        sourceKind: 'answer', sourceSheet: '标准甲', sourceRow: 3,
        standardNumber: '31168-2023-16002', clauseNumber: '16.1.1 b)',
        complianceDescription: '错位导入测试',
        assignmentDetails: [], cloudCenters: {}, supervision: [],
      },
      {
        sourceKind: 'answer', sourceSheet: '标准甲', sourceRow: 4,
        standardNumber: '31168-2023-16001', clauseNumber: '16.1.1',
        complianceDescription: '对无需应答项强行导入',
        assignmentDetails: [], cloudCenters: {}, supervision: [],
      },
      {
        sourceKind: 'answer', sourceSheet: '标准甲', sourceRow: 5,
        standardNumber: '31168-2023-16007', clauseNumber: '16.2.1 a)',
        assignmentText: '火灾',
        assignmentDetails: [], cloudCenters: {}, supervision: [],
      },
      {
        sourceKind: 'answer', sourceSheet: '标准甲', sourceRow: 6,
        standardNumber: '31168-2023-16030', clauseNumber: '16.4.1 f)',
        assignmentText: '季度\n钥匙、门禁卡',
        assignmentDetails: [], cloudCenters: {}, supervision: [],
      },
      {
        sourceKind: 'answer', sourceSheet: '标准甲', sourceRow: 7,
        standardNumber: '31168-2023-16008', clauseNumber: '16.2.1 b)',
        assignmentText: '火灾',
        assignmentDetails: [], cloudCenters: {}, supervision: [],
      },
    ],
  };
  const items = [
    {
      standard_item_id: 'item-16002', source_item_id: 'item-16002',
      item_code_snapshot: '16.1.1 a)', standard_number_snapshot: '31168-2023-16002',
      explanation_snapshot: null, content_snapshot: '条款16.1.1 a)',
      response_requirement_snapshot: 'required',
      item_code: '16.1.1 a)', standard_number: '31168-2023-16002',
      explanation: null, content: '条款16.1.1 a)', snapshot_missing: false,
    },
    {
      standard_item_id: 'item-16001', source_item_id: 'item-16001',
      item_code_snapshot: '16.1.1', standard_number_snapshot: '31168-2023-16001',
      explanation_snapshot: null, content_snapshot: '说明项16.1.1',
      response_requirement_snapshot: 'not_required',
      item_code: '16.1.1', standard_number: '31168-2023-16001',
      explanation: null, content: '说明项16.1.1', snapshot_missing: false,
    },
    {
      standard_item_id: 'item-16007', source_item_id: 'item-16007',
      item_code_snapshot: '16.2.1 a)', standard_number_snapshot: '31168-2023-16007',
      explanation_snapshot: null, content_snapshot: '在进行计算机机房设计时，满足GB 50174 的相关规定。',
      response_requirement_snapshot: 'required',
      item_code: '16.2.1 a)', standard_number: '31168-2023-16007',
      explanation: null, content: '在进行计算机机房设计时，满足GB 50174 的相关规定。', snapshot_missing: false,
    },
    {
      standard_item_id: 'item-16030', source_item_id: 'item-16030',
      item_code_snapshot: '16.4.1 f)', standard_number_snapshot: '31168-2023-16030',
      explanation_snapshot: null,
      content_snapshot: '按照[赋值：云服务商定义的频率]对[赋值：云服务商定义的物理访问设备]进行盘点。',
      response_requirement_snapshot: 'required',
      item_code: '16.4.1 f)', standard_number: '31168-2023-16030',
      explanation: null,
      content: '按照[赋值：云服务商定义的频率]对[赋值：云服务商定义的物理访问设备]进行盘点。',
      snapshot_missing: false,
    },
    {
      standard_item_id: 'item-16008', source_item_id: 'item-16008',
      item_code_snapshot: '16.2.1 b)', standard_number_snapshot: '31168-2023-16008',
      explanation_snapshot: null,
      content_snapshot: '应对[赋值：云服务商定义的物理和环境威胁（如火灾、电磁泄漏等）]进行防护。',
      response_requirement_snapshot: 'required',
      item_code: '16.2.1 b)', standard_number: '31168-2023-16008',
      explanation: null,
      content: '应对[赋值：云服务商定义的物理和环境威胁（如火灾、电磁泄漏等）]进行防护。',
      snapshot_missing: false,
    },
  ];
  const reviewRepo = new ProjectWorkbookImportRepository({ query: async () => ({ rows: [] }) });
  reviewRepo.getJob = async () => ({ payload });
  reviewRepo.listProjectCloudCenters = async () => [];
  reviewRepo.listProjectStandardItems = async () => items;
  reviewRepo.listProjectSourceItems = async () => items.map(item => ({ ...item, id: item.standard_item_id }));

  const review = await reviewRepo.getReview('project-1', 'job-1');
  assert.equal(review.summary.validationErrorCount, 4);
  assert.deepEqual(review.validationErrors.map(error => error.code), [
    'CLAUSE_MISMATCH',
    'NOT_REQUIRED_ITEM',
    'UNEXPECTED_ASSIGNMENT',
    'INVALID_ASSIGNMENT_FORMAT',
  ]);
  assert.match(review.validationErrors[3].example, /云服务商定义的频率：具体内容\n云服务商定义的物理访问设备：具体内容/);

  const calls = [];
  const client = {
    async query(sql) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      calls.push(statement);
      if ([ 'BEGIN', 'ROLLBACK' ].includes(statement)) return { rowCount: 0, rows: [] };
      if (statement.includes('FROM project_data_import_jobs') && statement.includes('FOR UPDATE')) {
        return { rowCount: 1, rows: [ { id: 'job-1', status: 'ready', payload } ] };
      }
      if (statement.includes('FROM project_cloud_centers')) return { rowCount: 0, rows: [] };
      if (statement.includes('WITH project_items AS')) return { rowCount: items.length, rows: items };
      throw new Error(`Unexpected query: ${statement}`);
    },
    release() {},
  };
  const applyRepo = new ProjectWorkbookImportRepository({ connect: async () => client });
  await assert.rejects(
    applyRepo.apply({
      projectId: 'project-1', jobId: 'job-1', cloudCenterIds: [],
      acknowledgeUnmatched: false, acknowledgeContentDifferences: false,
      acknowledgeAssignmentReview: false, actorId: 'user-1',
    }),
    error => error.code === 'PROJECT_IMPORT_VALIDATION_FAILED',
  );
  assert.ok(calls.includes('ROLLBACK'));
  assert.equal(calls.some(statement => statement.startsWith('INSERT INTO project_standard_answers')), false);
});

test('branch import preserves existing applicability, status, and notes when cells are left blank', async () => {
  const calls = [];
  const payload = {
    importMode: 'answer', importScope: 'branch', targetBranchId: 'branch-1',
    standardVersionId: 'version-1',
    rows: [ {
      sourceKind: 'answer', standardNumber: 'STD-07002', clauseNumber: '7.1.1 a)',
      complianceDescription: '仅更新运行描述', actualEvidence: '',
      applicability: null, answerStatus: null, answerNotes: '',
      assignmentDetails: [], cloudCenters: {}, supervision: [],
    } ],
  };
  const previewHash = branchAnswerFingerprint([ {
    branchId: 'branch-1', standardItemId: 'item-07002',
    ...answerFingerprintState({
      current_compliance_description: '旧描述', current_actual_evidence: '旧证据',
      current_applicability: 'applicable', current_status: 'satisfied', current_answer_notes: '旧备注',
    }),
  } ]);
  const client = {
    async query(sql, values) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      calls.push({ statement, values });
      if ([ 'BEGIN', 'COMMIT', 'ROLLBACK' ].includes(statement)) return { rowCount: 0, rows: [] };
      if (statement.includes('FROM project_data_import_jobs') && statement.includes('FOR UPDATE')) {
        return { rowCount: 1, rows: [ {
          id: 'job-1', status: 'ready', original_filename: 'branch.xlsx', payload,
          cloud_mapping: { preview: { hash: previewHash } },
        } ] };
      }
      if (statement.includes('FROM project_cloud_centers')) {
        return { rowCount: 1, rows: [ { id: 'branch-1', code: 'BRANCH-1', name: '抚州' } ] };
      }
      if (statement.includes('WITH project_items AS')) return { rowCount: 1, rows: [ {
        standard_item_id: 'item-07002', source_item_id: 'item-07002',
        item_code_snapshot: '7.1.1 a)', standard_number_snapshot: 'STD-07002',
        explanation_snapshot: null, content_snapshot: '条款正文。',
        response_requirement_snapshot: 'required',
        item_code: '7.1.1 a)', standard_number: 'STD-07002',
        explanation: null, content: '条款正文。', snapshot_missing: false, chapter_code: '7',
      } ] };
      if (statement.includes('FROM project_standard_answers')) {
        return { rowCount: 1, rows: [ {
          standard_item_id: 'item-07002', branch_id: 'branch-1',
          compliance_description: '旧描述', actual_evidence: '旧证据',
          applicability: 'applicable', status: 'satisfied', answer_notes: '旧备注',
        } ] };
      }
      if (statement.startsWith('INSERT INTO project_standard_answers')) return { rowCount: 1, rows: [ { id: 'answer-1' } ] };
      if (statement.startsWith('UPDATE project_data_import_jobs')) return { rowCount: 1, rows: [] };
      throw new Error(`Unexpected query: ${statement}`);
    },
    release() {},
  };
  const repository = new ProjectWorkbookImportRepository({ connect: async () => client });
  await repository.apply({
    projectId: 'project-1', jobId: 'job-1', cloudCenterIds: [],
    acknowledgeUnmatched: false, acknowledgeContentDifferences: false,
    acknowledgeAssignmentReview: false, actorId: 'user-1',
  });
  const answerWrite = calls.find(call => call.statement.startsWith('INSERT INTO project_standard_answers'));
  assert.ok(answerWrite);
  assert.equal(answerWrite.values[5], null);
  assert.equal(answerWrite.values[6], null);
  assert.equal(answerWrite.values[7], null);
  assert.match(answerWrite.statement, /COALESCE\(\$6, 'unspecified'\)/);
  assert.match(answerWrite.statement, /COALESCE\(\$7, 'unassessed'\)/);
  assert.match(answerWrite.statement, /applicability = COALESCE\(\$6, project_standard_answers\.applicability\)/);
  assert.match(answerWrite.statement, /status = COALESCE\(\$7, project_standard_answers\.status\)/);
});

test('data-import-review view renders validation errors and disables submit button', async t => {
  let ejs;
  try {
    ejs = require('ejs');
  } catch (error) {
    if (error.code === 'MODULE_NOT_FOUND') {
      t.skip('ejs not installed locally');
      return;
    }
    throw error;
  }
  const path = require('node:path');
  const html = await ejs.renderFile(
    path.join(__dirname, '../app/view/projects/data-import-review.ejs'),
    {
      project: { id: 'project-1', name: '测试项目' },
      job: { id: 'job-1', status: 'ready', original_filename: 'chapter16.xlsx', payload: { importMode: 'answer' }, result: null },
      branch: null,
      branchSheets: [],
      cloudGroups: [],
      cloudCenters: [],
      matches: [],
      previewRows: [ {
        standardNumber: '31168-2023-16002',
        clauseNumber: '16.1.1 a)',
        sourceSheet: '标准甲',
        importFields: [ {
          key: 'applicability',
          label: '适用性',
          beforeSegments: [ { text: '适用', changed: false } ],
          afterSegments: [ { text: '适用', changed: false } ],
          changed: false,
          preservedBlank: true,
        } ],
      } ],
      previewChangedOnly: false,
      previewPagination: { page: 1, pageSize: 20, total: 0, pageCount: 1, first: 0, last: 0 },
      validationErrors: [ {
        code: 'INVALID_ASSIGNMENT_FORMAT',
        sourceSheet: '标准甲',
        sourceRow: 3,
        standardNumber: '31168-2023-16030',
        clauseNumber: '16.4.1 f)',
        reason: '本条款含多个或选择/嵌套占位符，必须逐行按“赋值键：赋值内容”格式填写',
        example: '参考写法（每行一项，使用中文冒号“：”）：\n云服务商定义的频率：具体内容\n云服务商定义的物理访问设备：具体内容',
      } ],
      unmatched: [],
      contentDifferences: [],
      summary: {
        importMode: 'answer',
        importScope: 'project',
        rowCount: 1,
        matchedCount: 1,
        unmatchedCount: 0,
        validationErrorCount: 1,
        contentDifferenceCount: 0,
        assignmentReviewCount: 0,
        changedMatchCount: 0,
        changedFieldCount: 0,
        previewMatchCount: 0,
        previewFieldCount: 0,
        evidenceItemCount: 0,
        supervisionDefinitionCount: 0,
        supervisionObservationCount: 0,
      },
      csrf: 'csrf-test',
    },
    { async: true },
  );
  assert.match(html, /导入校验未通过/);
  assert.match(html, /云服务商定义的物理访问设备：具体内容/);
  assert.match(html, /留空不变/);
  assert.match(html, /disabled\s+id="applyImportButton"/);
});
