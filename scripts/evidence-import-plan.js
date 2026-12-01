'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { buildPlan, parseCsv } = require('../app/lib/evidenceImportPlan');

function argument(name, fallback) {
  const prefix = `--${name}=`;
  const found = process.argv.slice(2).find(value => value.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function writeCsv(file, rows, headers) {
  const lines = [ headers.join(',') ];
  for (const row of rows) lines.push(headers.map(header => csvCell(row[header])).join(','));
  fs.writeFileSync(file, lines.join('\r\n') + '\r\n', 'utf8');
}

function ensureSafeOutput(root) {
  const resolved = path.resolve(root);
  const allowed = path.resolve('F:\\temp');
  if (resolved !== allowed && !resolved.startsWith(allowed + path.sep)) {
    throw new Error(`输出目录必须位于 F:\\temp 下：${resolved}`);
  }
  return resolved;
}

function main() {
  const root = ensureSafeOutput(argument('out', 'F:\\temp\\evidence-analysis-20261201\\executable-plan'));
  const filesPath = path.resolve(argument('files', 'F:\\temp\\evidence-analysis-20261201\\files.csv'));
  const scopesPath = path.resolve(argument('scopes', 'F:\\temp\\evidence-analysis-20261201\\import-scope-items-final.csv'));
  const packagesPath = path.resolve(argument('packages', 'F:\\temp\\evidence-analysis-20261201\\html-package-hashes.csv'));
  const maxBatchBytes = Number(argument('max-batch-mb', '1024')) * 1024 * 1024;
  if (!Number.isFinite(maxBatchBytes) || maxBatchBytes < 1024 * 1024) throw new Error('批次上限必须至少为 1 MB');

  const files = parseCsv(fs.readFileSync(filesPath, 'utf8'));
  const scopes = parseCsv(fs.readFileSync(scopesPath, 'utf8'));
  const packageHashes = fs.existsSync(packagesPath) ? parseCsv(fs.readFileSync(packagesPath, 'utf8')) : [];
  const plan = buildPlan({ files, scopes, packageHashes, maxBatchBytes });
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify(plan, null, 2), 'utf8');
  writeCsv(path.join(root, 'batches.csv'), plan.batches.map(batch => ({
    ...batch,
    sizeMB: Math.round(batch.sizeBytes / 1024 / 1024 * 100) / 100,
  })), [ 'batchId', 'wave', 'category', 'handling', 'scopes', 'items', 'sourceFiles', 'sizeBytes', 'sizeMB', 'status', 'requiresUploadReview', 'containsZeroByte' ]);
  writeCsv(path.join(root, 'batch-files.csv'), plan.files, [
    'batchId', 'itemType', 'sourcePath', 'evidenceCategory', 'handling', 'sourceGroup',
    'chapterCandidate', 'center', 'period', 'sizeBytes', 'packageRoot', 'packageHash',
    'zeroByte', 'oversize', 'uploadState', 'associationState',
  ]);
  writeCsv(path.join(root, 'zero-byte-files.csv'), plan.files.filter(file => file.zeroByte), [
    'batchId', 'sourcePath', 'evidenceCategory', 'chapterCandidate', 'center', 'period', 'uploadState',
  ]);
  writeCsv(path.join(root, 'oversize-files.csv'), plan.files.filter(file => file.oversize), [
    'batchId', 'sourcePath', 'evidenceCategory', 'handling', 'packageRoot', 'sizeBytes', 'uploadState',
  ]);
  const associationCandidates = plan.files.filter(file => file.chapterCandidate);
  writeCsv(path.join(root, 'association-candidates.csv'), associationCandidates, [
    'batchId', 'sourcePath', 'evidenceCategory', 'chapterCandidate', 'center', 'period', 'associationState',
  ]);
  const scopeMap = [ ...plan.files.reduce((map, file) => {
    const key = [ file.batchId, file.sourceGroup ].join('|');
    const current = map.get(key) || {
      batchId: file.batchId,
      sourceGroup: file.sourceGroup,
      evidenceCategory: file.evidenceCategory,
      handling: file.handling,
      center: file.center,
      period: file.period,
      files: 0,
      sizeBytes: 0,
    };
    current.files += 1;
    current.sizeBytes += Number(file.sizeBytes) || 0;
    map.set(key, current);
    return map;
  }, new Map()).values() ];
  writeCsv(path.join(root, 'batch-scope-map.csv'), scopeMap, [
    'batchId', 'sourceGroup', 'evidenceCategory', 'handling', 'center', 'period', 'files', 'sizeBytes',
  ]);
  const associationSummary = [ ...associationCandidates.reduce((map, file) => {
    const key = [ file.batchId, file.evidenceCategory, file.chapterCandidate, file.center, file.period ].join('|');
    const current = map.get(key) || {
      batchId: file.batchId,
      evidenceCategory: file.evidenceCategory,
      chapterCandidate: file.chapterCandidate,
      center: file.center,
      period: file.period,
      candidateFiles: 0,
    };
    current.candidateFiles += 1;
    map.set(key, current);
    return map;
  }, new Map()).values() ];
  writeCsv(path.join(root, 'association-summary.csv'), associationSummary, [
    'batchId', 'evidenceCategory', 'chapterCandidate', 'center', 'period', 'candidateFiles',
  ]);
  const batchDirectory = path.join(root, 'batches');
  fs.mkdirSync(batchDirectory, { recursive: true });
  for (const batch of plan.batches) {
    const batchManifest = {
      ...batch,
      mode: 'dry-run',
      uploadPerformed: false,
      associationPerformed: false,
      files: plan.files.filter(file => file.batchId === batch.batchId),
    };
    fs.writeFileSync(
      path.join(batchDirectory, `${batch.batchId}.json`),
      JSON.stringify(batchManifest, null, 2),
      'utf8'
    );
  }
  if (!plan.validation.ok) process.exitCode = 2;
  process.stdout.write(JSON.stringify({
    output: root,
    validation: plan.validation.ok,
    summary: plan.summary,
    errors: plan.validation.errors.slice(0, 20),
  }, null, 2) + '\n');
}

if (require.main === module) main();

module.exports = { argument, csvCell, ensureSafeOutput, main, writeCsv };
