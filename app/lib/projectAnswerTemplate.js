'use strict';

const ExcelJS = require('exceljs');

const SUMMARY_HEADERS = [
  '标准化编号',
  '条款号',
  '应答赋值',
  '制度符合性描述',
  '实际证据',
  '适用性标记',
  '符合性标记',
  '备注',
];

const BRANCH_SUMMARY_HEADERS = [
  '标准化编号',
  '条款号',
  '安全措施运行情况描述',
  '实际证据',
  '适用性标记',
  '符合性标记',
  '备注',
];

const APPLICABILITY_LABELS = {
  unspecified: '未标记',
  applicable: '适用',
  not_applicable: '不适用',
};

const STATUS_LABELS = {
  unassessed: '未标记',
  satisfied: '符合',
  partially_satisfied: '部分符合',
  not_satisfied: '不符合',
};

function text(value) {
  return String(value ?? '').trim();
}

function styleHeader(row) {
  row.height = 28;
  row.eachCell(cell => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF28744A' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = { bottom: { style: 'thin', color: { argb: 'FFB7D8C5' } } };
  });
}

function setColumns(worksheet, widths) {
  widths.forEach((width, index) => {
    worksheet.getColumn(index + 1).width = width;
  });
}

function addInstructionSheet(workbook, { branchWorkbook = false } = {}) {
  const sheet = workbook.addWorksheet('填写说明', { views: [ { state: 'frozen', ySplit: 1 } ] });
  sheet.addRow([ branchWorkbook ? '分支应答汇总导入模板填写说明' : '项目应答导入模板填写说明' ]);
  sheet.mergeCells('A1:B1');
  sheet.getCell('A1').font = { bold: true, size: 15, color: { argb: 'FF1F4D36' } };
  sheet.getCell('A1').alignment = { vertical: 'middle' };
  sheet.getRow(1).height = 30;
  const rows = branchWorkbook ? [
    [ '工作表', '说明' ],
    [ '两类应答', '全局章节应答用于公司制度、统一规范和总体方案；分支应答只记录该分支机构实际如何落实、运行证据及现场适用/符合情况。' ],
    [ '数据隔离', '本模板只读取和更新各分支机构自己的应答，不读取、不覆盖全局章节应答。' ],
    [ '分支工作表', '每个分支机构一个工作表，第一行必须保留“分支机构：名称（编码）”标题。' ],
    [ '空白工作表', '没有填写任何应答字段的分支机构 Sheet 会被忽略，不会清空已有内容。' ],
    [ '条款号', '已按当前项目标准快照预填，用于定位条款，请勿修改。' ],
    [ '部分导入', '只填写本次需要修改的单元格即可；留空字段保持该分支的现有值。' ],
    [ '实际证据', '填写该分支机构实际形成的证据名称，每行一条或使用分号分隔；系统会建立分支应答证据关联。' ],
    [ '适用性标记', '可填：未标记、适用、不适用。留空保持现有值；填写“未标记”才会清空。' ],
    [ '符合性标记', '可填：未标记、符合、部分符合、不符合。留空保持现有值；填写“未标记”才会清空。' ],
    [ '空白行', '未填写任何应答字段的条款会被忽略，不会清空该分支中的现有值。' ],
    [ '标准化编号', '按当前项目预填，用于精确匹配标准项，请勿删除或修改。' ],
  ] : [
    [ '工作表', '说明' ],
    [ '官方模板要求', '仅支持使用本系统下载的官方标准化导入模板，不支持非官方格式工作簿导入。' ],
    [ '标准工作表', '每个标准单独一个工作表，工作表名称就是可读的标准名称。' ],
    [ '定位列防呆', '“标准化编号”与“条款号”已按当前项目标准快照预填，导入时会交叉核验两者必须一一对应，请勿修改、删除或下拉填充。' ],
    [ '部分导入', '只填写本次需要修改的单元格即可；留空字段（含适用性标记、符合性标记、备注等）均保持项目中的现有值。' ],
    [ '空白应答', '模板不导出项目中的现有应答；所有应答相关列均为空白。' ],
    [ '应答赋值', '无占位符的条款必须留空；仅含 1 个赋值项的条款可直接填值（也可写“赋值键：赋值内容”）；含多个或选择/嵌套占位符的条款须单元格内换行、每行一项，用中文冒号“：”分隔键值。' ],
    [ '赋值示例', '单赋值项示例：“火灾”；多赋值项示例（换行）：“云服务商定义的频率：每季度” + 换行 + “云服务商定义的物理访问设备：钥匙、门禁卡”；选择/嵌套示例：“选择：云服务商定义的频率” + 换行 + “云服务商定义的频率：每年一次”。' ],
    [ '适用性标记', '可填：未标记、适用、不适用。留空保持现有值；填写“未标记”才会清空。' ],
    [ '符合性标记', '可填：未标记、符合、部分符合、不符合。留空保持现有值；填写“未标记”才会清空。' ],
    [ '空白行', '未填写任何应答字段的条款会被忽略，不会清空项目中的现有值。' ],
  ];
  rows.forEach((values, index) => {
    const row = sheet.addRow(values);
    if (index === 0) styleHeader(row);
    else row.alignment = { vertical: 'top', wrapText: true };
  });
  setColumns(sheet, [ 22, 100 ]);
  sheet.autoFilter = 'A1:B1';
}

function standardKey(row) {
  return [
    text(row.standard_code),
    text(row.standard_name),
    text(row.standard_version),
  ].join('|');
}

function safeSheetBase(rows) {
  const sample = rows[0] || {};
  const readableName = text(sample.standard_name)
    || text(sample.standard_code)
    || '标准应答';
  return readableName.replace(/[\\/:*?\[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31)
    || '标准应答';
}

function uniqueSheetName(base, usedNames, version = '') {
  if (!usedNames.has(base)) {
    usedNames.add(base);
    return base;
  }
  const suffix = version ? `（${text(version)}）` : `（${usedNames.size + 1}）`;
  const shortened = base.slice(0, Math.max(1, 31 - suffix.length));
  let candidate = `${shortened}${suffix}`.slice(0, 31);
  let index = 2;
  while (usedNames.has(candidate)) {
    const retrySuffix = `${index}`;
    candidate = `${base.slice(0, Math.max(1, 31 - retrySuffix.length))}${retrySuffix}`;
    index += 1;
  }
  usedNames.add(candidate);
  return candidate;
}

function addStandardSheet(workbook, rows, sheetName, {
  branchFormat = false,
  sheetTitle = '',
} = {}) {
  const sheet = workbook.addWorksheet(sheetName, { views: [ { state: 'frozen', ySplit: 2 } ] });
  const sample = rows[0] || {};
  const standardTitle = [
    text(sample.standard_name) || text(sample.standard_code) || '标准应答',
    text(sample.standard_code),
    text(sample.standard_version),
  ].filter(Boolean).join(' · ');
  const headers = branchFormat ? BRANCH_SUMMARY_HEADERS : SUMMARY_HEADERS;
  const lastColumn = headers.length;
  const lastColumnLetter = String.fromCharCode(64 + lastColumn);
  sheet.addRow([ sheetTitle || standardTitle ]);
  sheet.mergeCells(`A1:${lastColumnLetter}1`);
  sheet.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FF1F4D36' } };
  sheet.getCell('A1').alignment = { vertical: 'middle' };
  sheet.getRow(1).height = 28;
  sheet.addRow(headers);
  styleHeader(sheet.getRow(2));

  for (const row of rows) {
    sheet.addRow([
      text(row.standardNumber || row.standard_number_snapshot),
      text(row.clauseNumber || row.item_code_snapshot),
      ...Array(Math.max(0, lastColumn - 2)).fill(''),
    ]);
  }
  const dataEnd = Math.max(3, sheet.rowCount);
  for (let rowNumber = 3; rowNumber <= dataEnd; rowNumber += 1) {
    const excelRow = sheet.getRow(rowNumber);
    excelRow.alignment = { vertical: 'top', wrapText: true };
    for (const lockedCol of [ 1, 2 ]) {
      excelRow.getCell(lockedCol).fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFF3F4F6' },
      };
    }
  }
  setColumns(
    sheet,
    branchFormat
      ? [ 23, 16, 58, 38, 13, 13, 32 ]
      : [ 23, 16, 44, 58, 38, 13, 13, 32 ],
  );
  sheet.autoFilter = `A2:${lastColumnLetter}2`;
  const applicabilityColumn = branchFormat ? 'E' : 'F';
  const statusColumn = branchFormat ? 'F' : 'G';
  sheet.dataValidations.add(`${applicabilityColumn}3:${applicabilityColumn}${dataEnd}`, {
    type: 'list', allowBlank: true, formulae: [ '"未标记,适用,不适用"' ],
  });
  sheet.dataValidations.add(`${statusColumn}3:${statusColumn}${dataEnd}`, {
    type: 'list', allowBlank: true, formulae: [ '"未标记,符合,部分符合,不符合"' ],
  });
  return sheet;
}

function branchSheetName(branch) {
  return text(branch.name || branch.code || '分支机构')
    .replace(/[\\/:*?\[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 31) || '分支机构';
}

async function buildBranchAnswerWorkbook({ branches = [], rows = [] } = {}) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = '安全规范落实与持续监管系统';
  workbook.created = new Date();
  addInstructionSheet(workbook, { branchWorkbook: true });
  const standardTitle = [
    text(rows[0]?.standard_name) || text(rows[0]?.standard_code) || '分支应答',
    text(rows[0]?.standard_code),
    text(rows[0]?.standard_version),
  ].filter(Boolean).join(' · ');
  const usedNames = new Set([ '填写说明' ]);
  for (const branch of branches) {
    const sheetName = uniqueSheetName(branchSheetName(branch), usedNames);
    addStandardSheet(workbook, rows, sheetName, {
      branchFormat: true,
      sheetTitle: `分支机构：${text(branch.name)}（${text(branch.code)}） · ${standardTitle}`,
    });
  }
  if (!branches.length) {
    const sheet = workbook.addWorksheet('分支机构');
    sheet.addRow([ '当前项目没有可导入的分支机构' ]);
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

async function buildProjectAnswerWorkbook({ rows = [], complianceDescriptionLabel = '制度符合性描述' } = {}) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = '安全规范落实与持续监管系统';
  workbook.created = new Date();
  addInstructionSheet(workbook);
  const grouped = new Map();
  for (const row of rows) {
    if (row.response_requirement_snapshot === 'not_required' || row.response_requirement === 'not_required') continue;
    const key = standardKey(row);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(row);
  }
  const usedNames = new Set([ '填写说明' ]);
  for (const standardRows of grouped.values()) {
    const base = safeSheetBase(standardRows);
    const sheetName = uniqueSheetName(base, usedNames, standardRows[0]?.standard_version);
    addStandardSheet(workbook, standardRows, sheetName);
  }
  if (!grouped.size) {
    const sheet = workbook.addWorksheet('标准应答');
    sheet.addRow([ '没有可生成模板的标准项' ]);
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

module.exports = {
  APPLICABILITY_LABELS,
  STATUS_LABELS,
  SUMMARY_HEADERS,
  buildBranchAnswerWorkbook,
  buildProjectAnswerWorkbook,
};
