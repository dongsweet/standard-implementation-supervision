'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { Readable } = require('node:stream');
const {
  buildAnswerArchiveEntries,
  buildInstructionText,
  evidenceExportFilename,
  sanitizeFileName,
  ARCHIVE_INSTRUCTION_FILE,
  WORKBOOK_FILE,
} = require('../app/lib/answerExport');
const { createTarStream } = require('../app/lib/tarArchive');

async function concatStream(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

test('tar writer emits GNU long-name records for long paths', async () => {
  const longPath = `6.1.1 a)/${'很长的证据文件名称'.repeat(12)}.pdf`;
  const entries = [
    { type: 'file', path: longPath, size: 3, data: Buffer.from('abc') },
  ];
  const tar = await concatStream(createTarStream(entries));
  assert.ok(tar.includes(Buffer.from('././@LongLink')));
  assert.ok(tar.includes(Buffer.from(`${longPath}\0`, 'utf8')));
  assert.ok(tar.includes(Buffer.from('very', 'utf8')) === false);
});

test('answer archive deduplicates identical evidence with a hard link', async () => {
  const content = Buffer.from('shared evidence content');
  const items = [
    { item_code_snapshot: '6.1.1 a)', files: [
      { name: '证据A.pdf', sha256: 'sha-a', sizeBytes: content.length },
      { name: '证据B.pdf', sha256: 'sha-b', sizeBytes: Buffer.from('other').length },
    ], missing: [] },
    { item_code_snapshot: '6.1.1 b)', files: [
      { name: '证据A.pdf', sha256: 'sha-a', sizeBytes: content.length },
    ], missing: [] },
  ];
  const entries = buildAnswerArchiveEntries({
    workbookBuffer: Buffer.from('xlsx'),
    instructionText: '说明',
    items,
    openFile: async file => Readable.from([ file.sha256 === 'sha-a' ? content : Buffer.from('other') ]),
  });
  const names = entries.map(entry => `${entry.type}:${entry.path}`);
  assert.ok(names.includes(`file:${ARCHIVE_INSTRUCTION_FILE}`));
  assert.ok(names.includes(`file:${WORKBOOK_FILE}`));
  assert.ok(names.includes('dir:6.1.1 a)'));
  assert.ok(names.includes('file:6.1.1 a)/证据A.pdf'));
  assert.ok(names.includes('file:6.1.1 a)/证据B.pdf'));
  assert.ok(names.includes('link:6.1.1 b)/证据A.pdf'));
  const link = entries.find(entry => entry.type === 'link');
  assert.equal(link.linkname, '6.1.1 a)/证据A.pdf');
  // 只有一个真实文件条目拥有数据读取实现。
  const fileEntries = entries.filter(entry => entry.type === 'file');
  assert.equal(fileEntries.filter(entry => typeof entry.open === 'function').length, 2);
});

test('answer archive omits folders without evidence and records missing items', () => {
  const entries = buildAnswerArchiveEntries({
    workbookBuffer: Buffer.from('xlsx'),
    instructionText: '说明',
    items: [
      { item_code_snapshot: '6.1.1 a)', files: [], missing: [ '证据A（尚未关联证据）' ] },
      { item_code_snapshot: '6.1.1 b)', files: [ { name: '证据B.pdf', sha256: 'b', sizeBytes: 1 } ], missing: [] },
    ],
  });
  assert.ok(!entries.some(entry => entry.path.startsWith('6.1.1 a)')));
  assert.ok(entries.some(entry => entry.path === '6.1.1 b)/证据B.pdf'));
  const instruction = buildInstructionText({
    project: { project_name: '多云统管', standard_code: 'STD' },
    chapters: [ { code: '6', name: '系统开发与供应链' } ],
    items: [ { item_code_snapshot: '6.1.1 a)', missing: [ '证据A（尚未关联证据）' ] } ],
  });
  assert.match(instruction, /缺失证据项/);
  assert.match(instruction, /6\.1\.1 a\)：证据A（尚未关联证据）/);
  assert.match(instruction, /硬链接/);
});

test('duplicate item codes and filenames are disambiguated', () => {
  const entries = buildAnswerArchiveEntries({
    workbookBuffer: Buffer.from('xlsx'),
    instructionText: '说明',
    items: [
      { item_code_snapshot: '6.1.1 a)', files: [ { name: '证据.pdf', sha256: 'a', sizeBytes: 1 }, { name: '证据.pdf', sha256: 'b', sizeBytes: 1 } ], missing: [] },
      { item_code_snapshot: '6.1.1 a)', files: [ { name: '证据.pdf', sha256: 'a', sizeBytes: 1 } ], missing: [] },
    ],
  });
  assert.ok(entries.some(entry => entry.path === '6.1.1 a)/证据.pdf'));
  assert.ok(entries.some(entry => entry.path === '6.1.1 a)/证据 (2).pdf'));
  assert.ok(entries.some(entry => entry.path === '6.1.1 a) (2)/证据.pdf'));
  assert.ok(entries.some(entry => entry.type === 'link' && entry.path === '6.1.1 a) (2)/证据.pdf'));
});

test('evidence file names use evidence name and original extension', () => {
  assert.equal(
    evidenceExportFilename('2012-统一运维中心网络拓扑', '证据文件\\03-运行维护记录\\baseline\\2012-统一运维中心网络拓扑.vsdx'),
    '2012-统一运维中心网络拓扑.vsdx'
  );
  assert.equal(evidenceExportFilename('报告.docx', 'source.pdf'), '报告.docx');
  assert.equal(sanitizeFileName('a/b:c?.pdf'), 'a_b_c_.pdf');
});

test('export routes and modal checkbox selection are wired', () => {
  const root = path.join(__dirname, '..');
  const router = fs.readFileSync(path.join(root, 'app/router.js'), 'utf8');
  const modal = fs.readFileSync(path.join(root, 'app/view/projects/partials/answer-export-modal.ejs'), 'utf8');
  const chapterView = fs.readFileSync(path.join(root, 'app/view/projects/answer-standard.ejs'), 'utf8');
  const branchView = fs.readFileSync(path.join(root, 'app/view/projects/branch-answers.ejs'), 'utf8');
  assert.match(router, /router\.post\('\/chapter-answers\/:standardVersionId\/export\/excel', controller\.answerExport\.chapterExcel\)/);
  assert.match(router, /router\.post\('\/chapter-answers\/:standardVersionId\/export\/archive', controller\.answerExport\.chapterArchive\)/);
  assert.match(router, /router\.post\('\/branch-answers\/:standardVersionId\/:branchId\/export\/excel'/);
  assert.match(router, /router\.post\('\/branch-answers\/:standardVersionId\/:branchId\/export\/archive'/);
  assert.match(router, /export\/excel/);
  assert.match(modal, /name="chapterCodes"/);
  assert.match(modal, /data-answer-export-all>全选/);
  assert.match(modal, /data-answer-export-none>清空/);
  assert.match(modal, /formaction="<%= exportActionExcel %>"/);
  assert.match(modal, /formaction="<%= exportActionArchive %>"/);
  assert.match(modal, /硬链接/);
  assert.match(chapterView, /data-bs-target="#answerExportModal">导出</);
  assert.match(chapterView, /include\('\.\/partials\/answer-export-modal'/);
  assert.match(chapterView, /defaultChapterCodes: chapters\.map\(chapter => chapter\.code\)/);
  assert.match(branchView, /data-bs-target="#answerExportModal">导出</);
  assert.match(branchView, /include\('\.\/partials\/answer-export-modal'/);
  assert.match(branchView, /defaultChapterCodes: data\.chapters\.map\(chapter => chapter\.code\)/);
});

test('chapter answer header exposes import and template download without chapter check', () => {
  const root = path.join(__dirname, '..');
  const chapterView = fs.readFileSync(path.join(root, 'app/view/projects/answer-standard.ejs'), 'utf8');
  const overviewView = fs.readFileSync(path.join(root, 'app/view/projects/answer-overview.ejs'), 'utf8');
  const importModal = fs.readFileSync(path.join(root, 'app/view/projects/partials/answer-import-modal.ejs'), 'utf8');
  const importController = fs.readFileSync(path.join(root, 'app/controller/projectWorkbookImport.js'), 'utf8');
  assert.doesNotMatch(chapterView, /href="\/standard-joint-check\//);
  assert.doesNotMatch(chapterView, />章节核对<\/a>/);
  assert.match(chapterView, /data-bs-target="#answerExportModal">导出<\/button>/);
  assert.match(chapterView, /data-bs-target="#answerImportModal">导入<\/button>/);
  assert.match(chapterView, /include\('\.\/partials\/answer-import-modal'/);
  assert.match(overviewView, /data-bs-target="#answerExportModal">导出<\/button>/);
  assert.match(overviewView, /data-bs-target="#answerImportModal">导入<\/button>/);
  assert.doesNotMatch(overviewView, />下载应答导入模板<\/a>/);
  assert.doesNotMatch(overviewView, />导入应答数据<\/button>/);
  assert.match(overviewView, /include\('\.\/partials\/answer-export-modal'/);
  assert.match(overviewView, /include\('\.\/partials\/answer-import-modal'/);
  assert.match(importModal, /id="answerImportModal"/);
  assert.match(importModal, /href="\/projects\/<%= importProjectId %>\/answer-template">下载导入模板<\/a>/);
  assert.match(importModal, /赋值键：赋值内容/);
  assert.match(importController, /工作簿中存在空值或无效值/);
});

test('answer-overview renders aligned export/import controls and shared modals', async t => {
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
  const html = await ejs.renderFile(
    path.join(__dirname, '../app/view/projects/answer-overview.ejs'),
    {
      project: { id: 'proj-1', name: '多云统管' },
      standards: [ {
        standard_version_id: 'sv-1',
        standard_code: 'GB/T 31168',
        standard_name: '信息安全技术 云计算服务安全能力要求',
        version: '2023',
        item_count: 653,
        response_required_count: 527,
        answered_count: 527,
        satisfied_count: 513,
        partially_satisfied_count: 6,
        not_satisfied_count: 3,
      } ],
      exportStandards: [ {
        standardVersionId: 'sv-1',
        scopeLabel: 'GB/T 31168 · 信息安全技术 云计算服务安全能力要求 · 2023',
        actionExcel: '/chapter-answers/sv-1/export/excel',
        actionArchive: '/chapter-answers/sv-1/export/archive',
        chapterOptions: [ { code: '16', name: '物理与环境安全' } ],
      } ],
      canImport: true,
      csrf: 'csrf-token',
    },
    { async: true },
  );
  assert.match(html, /data-bs-target="#answerExportModal">导出<\/button>/);
  assert.match(html, /data-bs-target="#answerImportModal">导入<\/button>/);
  assert.match(html, /id="answerExportModal"/);
  assert.match(html, /id="answerImportModal"/);
  assert.match(html, /action="\/projects\/proj-1\/data-imports"/);
  assert.match(html, /href="\/projects\/proj-1\/answer-template">下载导入模板<\/a>/);
  assert.doesNotMatch(html, /下载应答导入模板/);
});

test('export 与页面筛选互不影响', () => {
  const controller = fs.readFileSync(path.join(__dirname, '../app/controller/answerExport.js'), 'utf8');
  const service = fs.readFileSync(path.join(__dirname, '../app/service/answerExport.js'), 'utf8');
  assert.match(controller, /async chapterExcel\(\)/);
  assert.match(controller, /async chapterArchive\(\)/);
  assert.match(controller, /async branchExcel\(\)/);
  assert.match(controller, /async branchArchive\(\)/);
  assert.match(controller, /chapterCodes/);
  assert.match(service, /getVersionInfo/);
  assert.match(service, /listChapters/);
  assert.match(service, /listItems/);
  assert.match(service, /listAnswerDescriptors/);
  assert.match(service, /listEvidenceFiles/);
  assert.match(service, /listFilesByCategory/);
  assert.match(service, /createGzip/);
  assert.match(service, /listFilesByCategory/);
  const repository = fs.readFileSync(path.join(__dirname, '../app/repository/answerExport.js'), 'utf8');
  assert.match(repository, /psa\.cloud_center_id IS NOT DISTINCT FROM \$3::uuid/);
  assert.match(repository, /e\.status NOT IN \('archived', 'rejected'\)/);
});
