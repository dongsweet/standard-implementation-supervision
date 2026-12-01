'use strict';

const path = require('node:path');

const CATEGORY_NAMES = Object.freeze([
  '制度规范',
  '方案、计划与架构',
  '运行维护记录',
  '配置与资产',
  '审计报告',
  '漏洞扫描与渗透测试',
  '人员与培训',
  '物理和环境安全',
  '合同、资质与供应链',
  '验收材料',
  '基础资质',
]);

const WAVES = Object.freeze({
  '基础资质': 1,
  '制度规范': 1,
  '方案、计划与架构': 1,
  '验收材料': 1,
  '人员与培训': 2,
  '物理和环境安全': 2,
  '配置与资产': 3,
  '运行维护记录': 3,
  '审计报告': 4,
  '漏洞扫描与渗透测试': 4,
  '合同、资质与供应链': 5,
});

function parseCsv(input) {
  const text = String(input || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let value = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        value += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        value += character;
      }
    } else if (character === '"') {
      quoted = true;
    } else if (character === ',') {
      row.push(value);
      value = '';
    } else if (character === '\n') {
      row.push(value.replace(/\r$/, ''));
      if (row.some(cell => cell !== '')) rows.push(row);
      row = [];
      value = '';
    } else {
      value += character;
    }
  }
  if (value || row.length) {
    row.push(value.replace(/\r$/, ''));
    if (row.some(cell => cell !== '')) rows.push(row);
  }
  if (!rows.length) return [];
  const headers = rows.shift().map(header => header.trim());
  return rows.map(cells => Object.fromEntries(headers.map((header, index) => [ header, cells[index] ?? '' ])));
}

function normalizeRelative(value) {
  return String(value || '')
    .replace(/\s+\/\s+/g, '\\')
    .replace(/\//g, '\\')
    .replace(/^\\+/, '')
    .replace(/\\+$/, '');
}

function isWithin(relativePath, prefix) {
  const file = normalizeRelative(relativePath);
  const root = normalizeRelative(prefix);
  return file === root || file.startsWith(root + '\\');
}

function inferChapter(relativePath) {
  const top = normalizeRelative(relativePath).split('\\')[0] || '';
  const match = top.match(/^(\d+)/);
  return match ? match[1] : null;
}

function normalizePeriod(value) {
  const period = String(value || '').trim();
  if (!period || period.toLowerCase() === 'baseline') return 'baseline';
  if (/^\d{4}-\d{2}$/.test(period)) return period;
  if (/^\d{4}-Q[1-4]$/.test(period)) return period;
  if (/^\d{4}$/.test(period)) return period;
  return period;
}

function makeScopes(scopes) {
  return scopes.map((scope, index) => {
    const sourceGroup = normalizeRelative(scope.SourceGroup);
    return {
      ...scope,
      index,
      sourceGroup,
      category: String(scope.EvidenceCategory || '').trim(),
      handling: String(scope.Handling || '').trim() || '单文件或普通目录',
      files: Number(scope.Files) || 0,
      mb: Number(scope.MB) || 0,
      period: normalizePeriod(scope.Period),
      center: String(scope.Center || '').trim(),
      chapter: String(scope.Chapter || '').trim(),
    };
  });
}

function validateCategories(scopes, categories = CATEGORY_NAMES) {
  const errors = [];
  const allowed = new Set(categories);
  const seen = new Set(scopes.map(scope => scope.category));
  for (const category of allowed) {
    if (!seen.has(category)) errors.push(`分类没有落位范围：${category}`);
  }
  for (const category of seen) {
    if (!allowed.has(category)) errors.push(`存在未知分类：${category}`);
    if (!WAVES[category]) errors.push(`分类没有导入波次：${category}`);
  }
  return errors;
}

function buildPlan({
  files,
  scopes,
  packageHashes = [],
  maxBatchBytes = 1024 * 1024 * 1024,
  uploadLimitBytes = 50 * 1024 * 1024,
}) {
  const normalizedFiles = files.map(file => ({
    ...file,
    relativePath: normalizeRelative(file.RelativePath),
    sizeBytes: Number(file.SizeBytes) || 0,
    extension: String(file.Extension || '').toLowerCase(),
  }));
  const normalizedScopes = makeScopes(scopes);
  const errors = validateCategories(normalizedScopes);
  const seenFiles = new Set();
  for (const file of normalizedFiles) {
    if (seenFiles.has(file.relativePath)) errors.push(`文件清单重复：${file.relativePath}`);
    seenFiles.add(file.relativePath);
    if (path.isAbsolute(file.relativePath) || file.relativePath.split('\\').includes('..')) {
      errors.push(`文件路径不安全：${file.relativePath}`);
    }
  }

  const packageScopes = normalizedScopes
    .filter(scope => scope.handling === '报告包')
    .sort((left, right) => right.sourceGroup.length - left.sourceGroup.length);
  const packagePrefixes = new Set(packageScopes.map(scope => scope.sourceGroup));
  const packageHashByPath = new Map(packageHashes.map(row => [
    normalizeRelative(row.ReportPackage),
    String(row.PackageSHA256 || ''),
  ]));
  const ordinaryScopes = normalizedScopes
    .filter(scope => scope.handling !== '报告包')
    .sort((left, right) => right.sourceGroup.length - left.sourceGroup.length);

  const fileAssignments = [];
  const unassigned = [];
  for (const file of normalizedFiles) {
    const packageScope = packageScopes.find(scope => isWithin(file.relativePath, scope.sourceGroup));
    const scope = packageScope || ordinaryScopes.find(item => isWithin(file.relativePath, item.sourceGroup));
    if (!scope) {
      unassigned.push(file.relativePath);
      continue;
    }
    fileAssignments.push({
      relativePath: file.relativePath,
      sizeBytes: file.sizeBytes,
      extension: file.extension,
      category: scope.category,
      sourceGroup: scope.sourceGroup,
      handling: scope.handling,
      center: scope.center,
      period: scope.period,
      chapter: inferChapter(file.relativePath),
      packageRoot: packageScope?.sourceGroup || null,
      packageHash: packageScope ? packageHashByPath.get(packageScope.sourceGroup) || null : null,
      zeroByte: file.sizeBytes === 0,
      oversize: file.sizeBytes > uploadLimitBytes,
    });
  }
  if (unassigned.length) errors.push(`未分类文件：${unassigned.length}`);

  const items = [];
  const packages = new Map();
  for (const assignment of fileAssignments) {
    if (!assignment.packageRoot) {
      items.push({
        itemType: 'file',
        category: assignment.category,
        handling: assignment.handling,
        sourceGroup: assignment.sourceGroup,
        center: assignment.center,
        period: assignment.period,
        files: [ assignment ],
        sizeBytes: assignment.sizeBytes,
        oversize: assignment.oversize,
        zeroByte: assignment.zeroByte,
      });
      continue;
    }
    if (!packages.has(assignment.packageRoot)) {
      const first = assignment;
      packages.set(assignment.packageRoot, {
        itemType: 'report-package',
        category: first.category,
        handling: '报告包',
        sourceGroup: first.sourceGroup,
        center: first.center,
        period: first.period,
        files: [],
        sizeBytes: 0,
        oversize: false,
        zeroByte: false,
        packageHash: first.packageHash,
      });
    }
    const item = packages.get(assignment.packageRoot);
    item.files.push(assignment);
    item.sizeBytes += assignment.sizeBytes;
    item.zeroByte ||= assignment.zeroByte;
  }
  items.push(...packages.values());

  const grouped = new Map();
  for (const item of items) {
    const key = [ WAVES[item.category], item.category, item.handling ].join('|');
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(item);
  }

  const batches = [];
  const batchFiles = [];
  let serial = 0;
  const sortedGroups = [ ...grouped.entries() ].sort(([ left ], [ right ]) => left.localeCompare(right, 'zh-CN', { numeric: true }));
  for (const [ key, groupItems ] of sortedGroups) {
    const [ wave, category, handling ] = key.split('|');
    let current = { wave: Number(wave), category, handling, items: [], sourceFiles: 0, sizeBytes: 0 };
    const flush = () => {
      if (!current.items.length) return;
      serial += 1;
      const batchId = `W${current.wave}-${String(serial).padStart(3, '0')}`;
      const batch = {
        batchId,
        wave: current.wave,
        category: current.category,
        handling: current.handling,
        scopes: new Set(current.items.map(item => item.sourceGroup)).size,
        items: current.items.length,
        sourceFiles: current.sourceFiles,
        sizeBytes: current.sizeBytes,
        status: 'planned',
        requiresUploadReview: current.items.some(item => item.oversize),
        containsZeroByte: current.items.some(item => item.zeroByte),
      };
      batches.push(batch);
      for (const item of current.items) {
        for (const file of item.files) {
          batchFiles.push({
            batchId,
            itemType: item.itemType,
            sourcePath: file.relativePath,
            evidenceCategory: item.category,
            handling: item.handling,
            sourceGroup: item.sourceGroup,
            chapterCandidate: file.chapter,
            center: item.center,
            period: item.period,
            sizeBytes: file.sizeBytes,
            packageRoot: file.packageRoot || '',
            packageHash: item.packageHash || '',
            zeroByte: file.zeroByte,
            oversize: file.oversize,
            uploadState: 'not_uploaded',
            associationState: 'candidate_only',
          });
        }
      }
      current = { wave: Number(wave), category, handling, items: [], sourceFiles: 0, sizeBytes: 0 };
    };
    for (const item of groupItems.sort((left, right) => left.sourceGroup.localeCompare(right.sourceGroup, 'zh-CN'))) {
      const wouldExceed = current.items.length && current.sizeBytes + item.sizeBytes > maxBatchBytes;
      if (wouldExceed) flush();
      current.items.push(item);
      current.sourceFiles += item.files.length;
      current.sizeBytes += item.sizeBytes;
    }
    flush();
  }

  return {
    generatedAt: new Date().toISOString(),
    mode: 'dry-run',
    uploadPerformed: false,
    associationPerformed: false,
    categories: CATEGORY_NAMES,
    summary: {
      inputFiles: normalizedFiles.length,
      assignedFiles: fileAssignments.length,
      unassignedFiles: unassigned.length,
      duplicateInputPaths: normalizedFiles.length - seenFiles.size,
      reportPackages: packageScopes.length,
      filesInReportPackages: fileAssignments.filter(item => item.packageRoot).length,
      filesOutsideReportPackages: fileAssignments.filter(item => !item.packageRoot).length,
      zeroByteFiles: fileAssignments.filter(item => item.zeroByte).length,
      oversizeFiles: fileAssignments.filter(item => item.oversize).length,
      batches: batches.length,
      waves: new Set(batches.map(batch => batch.wave)).size,
    },
    validation: {
      ok: errors.length === 0 && unassigned.length === 0,
      errors,
      unassigned,
      packageRoots: packageScopes.map(scope => scope.sourceGroup),
      packagePrefixes: [ ...packagePrefixes ],
    },
    batches,
    files: batchFiles,
  };
}

module.exports = {
  CATEGORY_NAMES,
  WAVES,
  buildPlan,
  inferChapter,
  isWithin,
  normalizePeriod,
  normalizeRelative,
  parseCsv,
};
