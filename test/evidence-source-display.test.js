'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

const {
  buildDuplicateSourceIndex,
  originalSourcesFor,
} = require('../app/lib/evidenceSources');

test('evidence records store all original sources separately from staged paths', () => {
  const migration = fs.readFileSync(path.join(root, 'db/migrations/045_evidence_import_source.js'), 'utf8');
  const repository = fs.readFileSync(path.join(root, 'app/repository/evidence.js'), 'utf8');
  const importer = fs.readFileSync(path.join(root, 'scripts/import-staged-evidence.js'), 'utf8');
  const backfill = fs.readFileSync(path.join(root, 'scripts/backfill-evidence-import-sources.js'), 'utf8');
  assert.match(migration, /import_source_paths/);
  assert.match(migration, /type: 'jsonb'/);
  assert.match(migration, /import_staged_path/);
  assert.match(repository, /e\.import_source_paths, e\.import_staged_path/);
  assert.match(importer, /JSON\.stringify\(\[ String\(row\.source/);
  assert.match(importer, /String\(row\.stagedPath \|\| ''\)\.slice\(0, 4000\) \|\| null/);
  assert.match(importer, /CAST\(CAST\(\$11 AS text\) AS jsonb\), \$12, now\(\)/);
  assert.doesNotMatch(importer, /\$11::jsonb, \$12, \$13, now\(\)/);
  assert.doesNotMatch(importer, /category_id, category,/);
  assert.doesNotMatch(backfill, /updated_at\s*=\s*now\(\)/);
});

test('keeps every duplicate physical source for a canonical report package', () => {
  const duplicateIndex = buildDuplicateSourceIndex([
    { canonicalSource: 'chapter\\canonical', duplicateSource: 'chapter\\copy-b' },
    { canonicalSource: 'chapter\\canonical', duplicateSource: 'chapter\\copy-a' },
  ]);
  assert.deepEqual(originalSourcesFor('chapter\\canonical', duplicateIndex), [
    'chapter\\canonical',
    'chapter\\copy-a',
    'chapter\\copy-b',
  ]);
});

test('evidence list shows every original source instead of the staged folder path', () => {
  const view = fs.readFileSync(path.join(root, 'app/view/evidence/index.ejs'), 'utf8');
  assert.match(view, /原始来源/);
  assert.match(view, /row\.import_source_paths/);
  assert.match(view, /originalSources\.forEach/);
  assert.match(view, /<%= originalSources\.length %> 处/);
  assert.doesNotMatch(view, /row\.import_staged_path/);
  assert.doesNotMatch(view, /row\.original_filename/);
});

test('evidence preview subtitle shows current folder path and evidence name instead of original filename', () => {
  const view = fs.readFileSync(path.join(root, 'app/view/evidence/index.ejs'), 'utf8');
  assert.match(view, /const previewSubtitle = \[ rowCategoryPath, row\.name \]\.filter\(Boolean\)\.join\(' \/ '\)/);
  assert.match(view, /data-evidence-subtitle="<%= previewSubtitle %>"/);
  assert.match(view, /previewSubtitle\.textContent = button\.dataset\.evidenceSubtitle/);
  assert.match(view, /previewMeta\.textContent = previewFormatBytes\(info\.sizeBytes\)/);
  assert.doesNotMatch(view, /data-preview-filename/);
  assert.doesNotMatch(view, /previewFilename/);
  assert.doesNotMatch(view, /payload\.evidence\?\.filename/);
  assert.doesNotMatch(view, /info\.evidence\?\.filename/);
});

test('evidence list collapses original sources to one line with an expand control', () => {
  const view = fs.readFileSync(path.join(root, 'app/view/evidence/index.ejs'), 'utf8');
  assert.match(view, /sourceIndex >= 1 \? ' hidden' : ''/);
  assert.match(view, /data-source-list/);
  assert.match(view, /data-source-toggle aria-expanded="false">展开全部（<%= originalSources\.length %>）/);
  assert.match(view, /const sourceToggle = event\.target\.closest\('\[data-source-toggle\]'\)/);
  assert.match(view, /item\.hidden = !expand && index >= 1/);
  assert.match(view, /expand \? '收起来源'/);
  assert.match(view, /\.evidence-source-path\[hidden\] \{ display:none; \}/);
});
