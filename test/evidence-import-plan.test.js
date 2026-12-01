'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildPlan,
  inferChapter,
  normalizePeriod,
  parseCsv,
} = require('../app/lib/evidenceImportPlan');

const categories = [
  { EvidenceCategory: '基础资质', SourceGroup: '资质', Center: '公共/项目级', Period: 'baseline', Handling: '单文件或普通目录' },
  { EvidenceCategory: '制度规范', SourceGroup: '制度', Center: '公共/项目级', Period: 'baseline', Handling: '单文件或普通目录' },
  { EvidenceCategory: '方案、计划与架构', SourceGroup: '方案', Center: '公共/项目级', Period: 'baseline', Handling: '单文件或普通目录' },
  { EvidenceCategory: '运行维护记录', SourceGroup: '6 章节', Center: '统一运维中心', Period: '2026-01', Handling: '单文件或普通目录' },
  { EvidenceCategory: '配置与资产', SourceGroup: '6 章节\\配置', Center: '统一运维中心', Period: '2026-01', Handling: '单文件或普通目录' },
  { EvidenceCategory: '审计报告', SourceGroup: '审计', Center: '公共/项目级', Period: 'baseline', Handling: '单文件或普通目录' },
  { EvidenceCategory: '漏洞扫描与渗透测试', SourceGroup: '6 章节\\漏扫报告', Center: '统一运维中心', Period: '2026-01', Handling: '报告包' },
  { EvidenceCategory: '人员与培训', SourceGroup: '人员', Center: '公共/项目级', Period: 'baseline', Handling: '图片/人员组' },
  { EvidenceCategory: '物理和环境安全', SourceGroup: '物理', Center: '公共/项目级', Period: 'baseline', Handling: '压缩包组' },
  { EvidenceCategory: '合同、资质与供应链', SourceGroup: '合同', Center: '公共/项目级', Period: 'baseline', Handling: '压缩包组' },
  { EvidenceCategory: '验收材料', SourceGroup: '验收', Center: '公共/项目级', Period: 'baseline', Handling: '单文件或普通目录' },
].map((scope, index) => ({
  ...scope,
  Chapter: scope.SourceGroup.split('\\')[0],
  Subdirectory: scope.SourceGroup.split('\\').slice(1).join('\\') || scope.SourceGroup,
  Scope: '章节专项',
  Files: 0,
  MB: 0,
}));

function file(relativePath, sizeBytes = 10) {
  return {
    RelativePath: relativePath,
    SizeBytes: String(sizeBytes),
    Extension: relativePath.endsWith('.html') ? '.html' : '.pdf',
  };
}

test('parses quoted CSV fields and periods consistently', () => {
  const rows = parseCsv('Name,Size\r\n"A,B",12\r\n"C""D",13\r\n');
  assert.deepEqual(rows, [ { Name: 'A,B', Size: '12' }, { Name: 'C"D', Size: '13' } ]);
  assert.equal(normalizePeriod('2026.5'), '2026.5');
  assert.equal(normalizePeriod('2026-05'), '2026-05');
  assert.equal(normalizePeriod(''), 'baseline');
});

test('infers chapter candidates and assigns files to the deepest scope', () => {
  assert.equal(inferChapter('6 系统开发与供应链安全\\供应链\\file.pdf'), '6');
  assert.equal(inferChapter('文档2基础信息证据材料\\file.pdf'), null);
  assert.equal(require('../app/lib/evidenceImportPlan').normalizeRelative('10 配置管理 / 第二次抽查备选资料'),
    '10 配置管理\\第二次抽查备选资料');

  const scopes = categories.map(scope => ({ ...scope, Files: 1, MB: 1 }));
  const plan = buildPlan({
    files: [ file('6 章节\\配置\\资产.pdf') ],
    scopes,
    packageHashes: [],
  });
  assert.equal(plan.validation.ok, true);
  assert.equal(plan.summary.assignedFiles, 1);
  assert.equal(plan.files[0].evidenceCategory, '配置与资产');
});

test('keeps an HTML report package atomic while counting its files once', () => {
  const scopes = categories.map(scope => ({ ...scope, Files: 1, MB: 1 }));
  const plan = buildPlan({
    files: [
      file('6 章节\\漏扫报告\\index.html', 100),
      file('6 章节\\漏扫报告\\assets\\image.png', 200),
      file('6 章节\\配置\\资产.pdf', 300),
    ],
    scopes,
    packageHashes: [ { ReportPackage: '6 章节\\漏扫报告', PackageSHA256: 'a'.repeat(64) } ],
  });
  assert.equal(plan.validation.ok, true);
  assert.equal(plan.summary.assignedFiles, 3);
  assert.equal(plan.summary.reportPackages, 1);
  assert.equal(plan.summary.filesInReportPackages, 2);
  assert.equal(plan.summary.filesOutsideReportPackages, 1);
  assert.ok(plan.batches.some(batch => batch.handling === '报告包'));
  const packageFiles = plan.files.filter(entry => entry.itemType === 'report-package');
  assert.equal(packageFiles.length, 2);
  assert.equal(packageFiles[0].batchId, packageFiles[1].batchId);
  assert.equal(packageFiles[0].packageHash, 'a'.repeat(64));
});

test('flags zero-byte and oversized files without uploading or associating them', () => {
  const scopes = categories.map(scope => ({ ...scope, Files: 1, MB: 1 }));
  const plan = buildPlan({
    files: [
      file('资质\\empty.pdf', 0),
      file('方案\\large.pdf', 51 * 1024 * 1024),
    ],
    scopes,
    uploadLimitBytes: 50 * 1024 * 1024,
  });
  assert.equal(plan.validation.ok, true);
  assert.equal(plan.summary.zeroByteFiles, 1);
  assert.equal(plan.summary.oversizeFiles, 1);
  assert.equal(plan.uploadPerformed, false);
  assert.equal(plan.associationPerformed, false);
  assert.ok(plan.files.every(entry => entry.uploadState === 'not_uploaded'));
  assert.ok(plan.files.every(entry => entry.associationState === 'candidate_only'));
});

test('rejects unassigned files and duplicate manifest paths', () => {
  const scopes = categories.map(scope => ({ ...scope, Files: 1, MB: 1 }));
  const plan = buildPlan({
    files: [ file('未知\\file.pdf'), file('未知\\file.pdf') ],
    scopes,
  });
  assert.equal(plan.validation.ok, false);
  assert.match(plan.validation.errors.join('\n'), /文件清单重复/);
  assert.match(plan.validation.errors.join('\n'), /未分类文件/);
});

test('splits ordinary files into bounded batches while preserving each file once', () => {
  const scopes = categories.map(scope => ({ ...scope, Files: 1, MB: 1 }));
  const plan = buildPlan({
    files: [
      file('资质\\one.pdf', 700),
      file('资质\\two.pdf', 700),
      file('资质\\three.pdf', 700),
    ],
    scopes,
    maxBatchBytes: 1000,
  });
  assert.equal(plan.validation.ok, true);
  const batchIds = new Set(plan.files.map(entry => entry.batchId));
  assert.equal(batchIds.size, 3);
  assert.equal(plan.files.length, 3);
});
