'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const { validatePeriodName } = require('../app/lib/evidenceFolderPeriodicity');

test('unified evidence folders persist referenceability and branch/public markers', () => {
  const migration = fs.readFileSync(path.join(root, 'db/migrations/051_unified_evidence_folders.js'), 'utf8');
  const repository = fs.readFileSync(path.join(root, 'app/repository/evidence.js'), 'utf8');
  const view = fs.readFileSync(path.join(root, 'app/view/evidence/index.ejs'), 'utf8');
  assert.match(migration, /is_referenceable/);
  assert.match(migration, /reference_visibility/);
  assert.match(migration, /reference_cloud_center_id/);
  assert.match(fs.readFileSync(path.join(root, 'db/migrations/054_virtual_evidence_folders.js'), 'utf8'), /is_virtual/);
  assert.match(migration, /evidence_category_id/);
  assert.match(repository, /reference_package_version_id/);
  assert.match(repository, /target_type, target\.package_version_id/);
  assert.match(view, /可作为最终证据/);
  assert.match(view, /分支特有/);
  assert.match(view, /公共/);
});

test('folder targets are available to descriptor matching and hide their member files', () => {
  const descriptorRepository = fs.readFileSync(path.join(root, 'app/repository/answerEvidenceDescriptors.js'), 'utf8');
  const matchRepository = fs.readFileSync(path.join(root, 'app/repository/evidenceMatch.js'), 'utf8');
  const descriptorView = fs.readFileSync(path.join(root, 'app/view/projects/partials/evidence-descriptors.ejs'), 'utf8');
  assert.match(descriptorRepository, /folderSuggestions/);
  assert.match(descriptorRepository, /evidence_category_id/);
  assert.match(descriptorRepository, /category_path/);
  assert.match(matchRepository, /folder_category_id/);
  assert.match(matchRepository, /category_path/);
  assert.match(descriptorView, /证据文件夹/);
  assert.match(fs.readFileSync(path.join(root, 'app/lib/evidenceVirtualFolders.js'), 'utf8'), /visibleFolderChildren/);
});

test('validates periodic folder member names at the configured granularity', () => {
  assert.equal(validatePeriodName('202601.pdf', 'monthly', '文件'), '202601');
  assert.equal(validatePeriodName('20260131.docx', 'monthly', '文件'), '20260131');
  assert.equal(validatePeriodName('202604', 'quarterly', '文件夹'), '202604');
  assert.equal(validatePeriodName('20260731', 'half_yearly', '文件'), '20260731');
  assert.equal(validatePeriodName('202601', 'yearly', '文件夹'), '202601');
  assert.throws(() => validatePeriodName('202602', 'quarterly', '文件夹'), /周期/);
  assert.throws(() => validatePeriodName('20260231.pdf', 'monthly', '文件'), /有效日期/);
});
