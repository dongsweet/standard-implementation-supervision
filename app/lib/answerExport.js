'use strict';

const { formatSubmittedDetails } = require('./answerAssignment');

const APPLICABILITY_LABELS = {
  applicable: '适用',
  not_applicable: '不适用',
  unspecified: '未标记',
};

const STATUS_LABELS = {
  satisfied: '符合',
  partially_satisfied: '部分符合',
  not_satisfied: '不符合',
  unassessed: '未标记',
};

const ARCHIVE_INSTRUCTION_FILE = '导出说明.txt';
const WORKBOOK_FILE = '应答列表.xlsx';
const MISSING_FILE = '缺失证据.txt';

function text(value) {
  return String(value ?? '').trim();
}

function sanitizePathSegment(value, fallback = '未命名') {
  const normalized = text(value)
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^\.+/, '')
    .trim();
  return normalized.slice(0, 120) || fallback;
}

function sanitizeFileName(value, fallback = '未命名文件') {
  const raw = text(value);
  const dot = raw.lastIndexOf('.');
  const extension = dot > 0 ? raw.slice(dot) : '';
  const stem = dot > 0 ? raw.slice(0, dot) : raw;
  const safeStem = sanitizePathSegment(stem, fallback.replace(/\.[^.]+$/, '') || '未命名文件')
    .slice(0, Math.max(1, 110 - extension.length));
  return `${safeStem}${extension}`.slice(0, 120);
}

function evidenceExportFilename(name, originalFilename) {
  const original = text(originalFilename).split(/[\\/]/).pop();
  const extension = (original.match(/\.[A-Za-z0-9]+$/) || [ '' ])[0];
  const displayName = text(name).replace(/[\\/]/g, '_') || 'evidence';
  const filename = extension && !/\.[A-Za-z0-9]+$/.test(displayName)
    ? `${displayName}${extension}`
    : displayName;
  return sanitizeFileName(filename, 'evidence');
}

function sheetNameFor(chapter, usedNames) {
  const base = sanitizePathSegment(`${text(chapter.code)} ${text(chapter.name)}`.trim(), '章节')
    .replace(/[\[\]]/g, ' ')
    .slice(0, 31);
  let candidate = base;
  let index = 2;
  while (usedNames.has(candidate)) {
    candidate = `${base.slice(0, 28)} (${index})`;
    index += 1;
  }
  usedNames.add(candidate);
  return candidate;
}

function assignmentText(item) {
  const details = Array.isArray(item.assignment_details) ? item.assignment_details : [];
  if (details.length) {
    const visible = details.filter(detail => detail && detail.selected !== false);
    const formatted = formatSubmittedDetails(visible).clauseAssignment;
    if (formatted) return formatted;
  }
  return text(item.clause_assignment);
}

function clauseContent(item) {
  const explanation = text(item.explanation_snapshot);
  const content = text(item.content_snapshot);
  const repeated = explanation && content && explanation === content;
  return [
    explanation ? `说明：${explanation}` : '',
    content && !repeated ? content : '',
  ].filter(Boolean).join('\n');
}

function evidenceText(item) {
  const descriptors = Array.isArray(item.evidence_descriptors) ? item.evidence_descriptors : [];
  if (descriptors.length) {
    return descriptors.map(descriptor => text(descriptor.value)).filter(Boolean).join('\n');
  }
  return text(item.actual_evidence);
}

function filesText(item) {
  const lines = (Array.isArray(item.files) ? item.files : [])
    .map(file => text(file.name))
    .filter(Boolean);
  const missing = Array.isArray(item.missing) ? item.missing : [];
  missing.forEach(value => lines.push(`缺失：${text(value)}`));
  return lines.join('\n');
}

function headersFor(mode) {
  const common = [ '章节', '标准化编号', '条款号', '条款标题', '条款说明与标准内容' ];
  if (mode === 'branch') {
    return [
      ...common,
      '适用性',
      '符合性',
      '实际证据',
      '安全措施运行情况描述',
      '备注',
      '证据文件',
    ];
  }
  return [
    ...common,
    '应答赋值',
    '适用性',
    '符合性',
    '实际证据',
    '制度符合性描述',
    '备注',
    '证据文件',
  ];
}

function widthsFor(mode) {
  return mode === 'branch'
    ? [ 14, 22, 14, 28, 60, 10, 10, 32, 48, 30, 40 ]
    : [ 14, 22, 14, 28, 60, 32, 10, 10, 32, 48, 30, 40 ];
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

async function buildAnswerWorkbook({ mode = 'chapter', project = {}, branch = null, chapters = [], items = [] } = {}) {
  const ExcelJS = require('exceljs');
  const workbook = new ExcelJS.Workbook();
  workbook.creator = '安全规范落实与持续监管系统';
  workbook.created = new Date();
  const headers = headersFor(mode);
  const widths = widthsFor(mode);
  const lastColumnLetter = String.fromCharCode(64 + headers.length);
  const usedNames = new Set();
  const standardTitle = [
    text(project.standard_name) || text(project.standard_code) || '规范',
    text(project.standard_code),
    text(project.version),
  ].filter(Boolean).join(' · ');
  const scopeTitle = mode === 'branch' && branch
    ? `分支机构：${text(branch.name)}（${text(branch.code)}）`
    : '章节应答';

  for (const chapter of chapters) {
    const chapterItems = items.filter(item => text(item.chapter_code_snapshot) === text(chapter.code));
    const sheet = workbook.addWorksheet(sheetNameFor(chapter, usedNames), {
      views: [ { state: 'frozen', ySplit: 2 } ],
    });
    sheet.addRow([
      `${sheetNameForTitle(chapter)} · ${standardTitle} · ${scopeTitle} · ${text(project.project_name)}`,
      ...Array(headers.length - 1).fill(''),
    ]);
    sheet.mergeCells(`A1:${lastColumnLetter}1`);
    sheet.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FF1F4D36' } };
    sheet.getCell('A1').alignment = { vertical: 'middle', wrapText: true };
    sheet.getRow(1).height = 30;
    sheet.addRow(headers);
    styleHeader(sheet.getRow(2));

    for (const item of chapterItems) {
      const values = mode === 'branch'
        ? [
          `${text(chapter.code)} ${text(chapter.name)}`.trim(),
          text(item.standard_number_snapshot),
          text(item.item_code_snapshot),
          text(item.title),
          clauseContent(item),
          APPLICABILITY_LABELS[item.applicability] || text(item.applicability),
          STATUS_LABELS[item.answer_status] || text(item.answer_status),
          evidenceText(item),
          text(item.compliance_description),
          text(item.answer_notes),
          filesText(item),
        ]
        : [
          `${text(chapter.code)} ${text(chapter.name)}`.trim(),
          text(item.standard_number_snapshot),
          text(item.item_code_snapshot),
          text(item.title),
          clauseContent(item),
          assignmentText(item),
          APPLICABILITY_LABELS[item.applicability] || text(item.applicability),
          STATUS_LABELS[item.answer_status] || text(item.answer_status),
          evidenceText(item),
          text(item.compliance_description),
          text(item.answer_notes),
          filesText(item),
        ];
      const row = sheet.addRow(values);
      row.alignment = { vertical: 'top', wrapText: true };
    }
    widths.forEach((width, index) => {
      sheet.getColumn(index + 1).width = width;
    });
    sheet.autoFilter = `A2:${lastColumnLetter}2`;
  }

  if (!chapters.length) {
    const sheet = workbook.addWorksheet('应答列表');
    sheet.addRow([ '没有可导出的章节' ]);
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function sheetNameForTitle(chapter) {
  return `${text(chapter.code)} ${text(chapter.name)}`.trim() || '章节';
}

function buildInstructionText({ project = {}, branch = null, chapters = [], items = [], generatedAt = new Date() } = {}) {
  const lines = [
    '导出说明',
    `项目：${text(project.project_name)}`,
    `规范：${[ text(project.standard_code), text(project.standard_name), text(project.version) ].filter(Boolean).join(' · ')}`,
    `范围：${chapters.map(chapter => `${text(chapter.code)} ${text(chapter.name)}`.trim()).join('、')}`,
  ];
  if (branch) lines.push(`分支机构：${text(branch.name)}（${text(branch.code)}）`);
  lines.push(`导出时间：${formatDateTime(generatedAt)}`);
  lines.push('');
  lines.push('说明：');
  lines.push(`1. 根目录“${WORKBOOK_FILE}”为所选章节的应答明细，每个章节一个工作表。`);
  lines.push('2. 每个编号文件夹对应一条标准项应答，文件夹内是该应答关联的证据文件。');
  lines.push('3. 相同内容的证据在压缩包内只保存一份数据，其他位置通过硬链接引用。');
  lines.push('4. 请使用支持硬链接的 tar 解压工具（例如 tar、7-Zip、WinRAR）解压；解压后每个编号文件夹下都会出现完整文件。');
  lines.push(`5. 关联证据缺失或未能读取时，不会中断导出，会在对应编号文件夹内生成“${MISSING_FILE}”记录。`);
  const missingLines = [];
  for (const item of items) {
    const missing = Array.isArray(item.missing) ? item.missing : [];
    if (!missing.length) continue;
    missingLines.push(`- ${text(item.item_code_snapshot) || '未编号'}：${missing.map(value => text(value)).join('；')}`);
  }
  if (missingLines.length) {
    lines.push('');
    lines.push('缺失证据项：');
    lines.push(...missingLines);
  }
  return lines.join('\n');
}

function formatDateTime(date) {
  const value = date instanceof Date ? date : new Date(date);
  const pad = number => String(number).padStart(2, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())} ${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}`;
}

/**
 * 生成 tar 条目。相同内容（sha256）只写一个真实文件，其余位置写硬链接；
 * 解压后所有路径都会得到完整文件。
 */
function buildAnswerArchiveEntries({
  workbookBuffer = null,
  instructionText = '',
  items = [],
  openFile = null,
} = {}) {
  const entries = [];
  const firstPathBySha = new Map();
  const usedFolders = new Set();

  if (instructionText) {
    const data = Buffer.from(instructionText, 'utf8');
    entries.push({ type: 'file', path: ARCHIVE_INSTRUCTION_FILE, size: data.length, data });
  }
  if (workbookBuffer) {
    const data = Buffer.isBuffer(workbookBuffer) ? workbookBuffer : Buffer.from(workbookBuffer);
    entries.push({ type: 'file', path: WORKBOOK_FILE, size: data.length, data });
  }

  items.forEach((item, index) => {
    const baseCode = text(item.item_code_snapshot) || `标准项-${index + 1}`;
    let folder = sanitizePathSegment(baseCode, `标准项-${index + 1}`);
    if (usedFolders.has(folder)) {
      let suffix = 2;
      while (usedFolders.has(`${folder} (${suffix})`)) suffix += 1;
      folder = `${folder} (${suffix})`;
    }
    usedFolders.add(folder);
    entries.push({ type: 'dir', path: folder });

    const usedNames = new Map();
    const files = Array.isArray(item.files) ? item.files : [];
    for (const file of files) {
      const baseName = sanitizeFileName(file.name, '证据文件');
      let fileName = baseName;
      if (usedNames.has(fileName)) {
        if (usedNames.get(fileName) === file.sha256) continue;
        const dot = baseName.lastIndexOf('.');
        const stem = dot > 0 ? baseName.slice(0, dot) : baseName;
        const extension = dot > 0 ? baseName.slice(dot) : '';
        let suffix = 2;
        do {
          fileName = `${stem} (${suffix})${extension}`;
          suffix += 1;
        } while (usedNames.has(fileName));
      }
      usedNames.set(fileName, file.sha256);

      const path = `${folder}/${fileName}`;
      const dedupeKey = file.sha256 || `${file.evidenceId || ''}:${file.storageKey || fileName}`;
      const firstPath = firstPathBySha.get(dedupeKey);
      if (firstPath) {
        entries.push({ type: 'link', path, linkname: firstPath });
        continue;
      }
      firstPathBySha.set(dedupeKey, path);
      entries.push({
        type: 'file',
        path,
        size: Number(file.sizeBytes || 0),
        open: () => {
          if (typeof openFile !== 'function') throw new Error('缺少文件读取实现');
          return openFile(file);
        },
      });
    }

    const missing = Array.isArray(item.missing) ? item.missing : [];
    if (missing.length) {
      const missingName = usedNames.has(MISSING_FILE)
        ? MISSING_FILE.replace(/\.txt$/, '（补充）.txt')
        : MISSING_FILE;
      const content = [
        `标准项：${text(item.standard_number_snapshot)} ${text(item.item_code_snapshot)} ${text(item.title)}`.trim(),
        '以下证据未能导出：',
        ...missing.map(value => `- ${text(value)}`),
        '',
      ].join('\n');
      const data = Buffer.from(content, 'utf8');
      entries.push({
        type: 'file',
        path: `${folder}/${missingName}`,
        size: data.length,
        data,
      });
    }
  });

  return entries;
}

module.exports = {
  APPLICABILITY_LABELS,
  ARCHIVE_INSTRUCTION_FILE,
  MISSING_FILE,
  STATUS_LABELS,
  WORKBOOK_FILE,
  assignmentText,
  buildAnswerArchiveEntries,
  buildAnswerWorkbook,
  buildInstructionText,
  evidenceExportFilename,
  sanitizeFileName,
  sanitizePathSegment,
};
