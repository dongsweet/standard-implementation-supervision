'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('defines evidence subjects, branch slots, package versions, sources, members, and aliases', () => {
  const migration = fs.readFileSync(path.join(root, 'db/migrations/049_evidence_packages.js'), 'utf8');
  assert.match(migration, /evidence_subjects/);
  assert.match(migration, /evidence_packages/);
  assert.match(migration, /evidence_package_versions/);
  assert.match(migration, /evidence_package_sources/);
  assert.match(migration, /evidence_package_members/);
  assert.match(migration, /evidence_package_aliases/);
  assert.match(migration, /package_version_id/);
  assert.match(migration, /state IN \('ready','missing','superseded'\)/);
});

test('legacy package routes redirect into the unified evidence directory', () => {
  const controller = fs.readFileSync(path.join(root, 'app/controller/evidencePackage.js'), 'utf8');
  const repository = fs.readFileSync(path.join(root, 'app/repository/evidencePackage.js'), 'utf8');
  const evidenceView = fs.readFileSync(path.join(root, 'app/view/evidence/index.ejs'), 'utf8');
  const descriptorView = fs.readFileSync(path.join(root, 'app/view/projects/partials/evidence-descriptors.ejs'), 'utf8');
  assert.match(controller, /categoryForPackage/);
  assert.match(controller, /redirect\(`\/evidence\?categoryId=/);
  assert.match(controller, /this\.ctx\.redirect\('\/evidence'\)/);
  assert.match(repository, /findCategoryForPackage/);
  assert.match(repository, /reference_cloud_center_ids @> jsonb_build_array/);
  assert.doesNotMatch(evidenceView, /const categoryHref/);
  assert.doesNotMatch(evidenceView, />证据事项<\/a>/);
  assert.match(evidenceView, /下载目录内容/);
  assert.doesNotMatch(evidenceView, /packageMembers|packageMemberCounts/);
  assert.doesNotMatch(evidenceView, /member\.relative_path\.split/);
  assert.doesNotMatch(evidenceView, /归档目录包/);
  assert.doesNotMatch(descriptorView, /descriptor\.package_directory_id|linkedPackage/);
  assert.match(descriptorView, /descriptor\.evidence_category_id/);
});

test('virtual directory breadcrumbs remain visible with branch attributes', () => {
  const controller = fs.readFileSync(path.join(root, 'app/controller/evidence.js'), 'utf8');
  const view = fs.readFileSync(path.join(root, 'app/view/evidence/index.ejs'), 'utf8');
  assert.doesNotMatch(controller, /filter\(category => !category\.is_virtual\)/);
  assert.match(view, /const virtualFolderLabel = category =>/);
  assert.match(view, /virtualFolderLabel\(category\)/);
  assert.match(view, /return branch === '公共' \? '<虚拟目录>' : `分支：\$\{branch\}`/);
});

test('package members have an explicit non-candidate system marker', () => {
  const migration = fs.readFileSync(path.join(root, 'db/migrations/050_evidence_candidate_eligibility.js'), 'utf8');
  const descriptorRepo = fs.readFileSync(path.join(root, 'app/repository/answerEvidenceDescriptors.js'), 'utf8');
  const evidenceRepo = fs.readFileSync(path.join(root, 'app/repository/evidence.js'), 'utf8');
  const matchRepo = fs.readFileSync(path.join(root, 'app/repository/evidenceMatch.js'), 'utf8');
  const view = fs.readFileSync(path.join(root, 'app/view/evidence/index.ejs'), 'utf8');
  assert.match(migration, /candidate_eligible/);
  assert.match(migration, /source_evidence_id/);
  assert.match(migration, /package_member/);
  assert.match(descriptorRepo, /e\.candidate_eligible = true/g);
  assert.match(evidenceRepo, /e\.candidate_eligible = true/);
  assert.match(matchRepo, /e\.candidate_eligible = true/);
  assert.match(view, /目录成员/);
  assert.doesNotMatch(view, /查看所属包/);
});

test('package models remain import provenance and archive download only', () => {
  const repository = fs.readFileSync(path.join(root, 'app/repository/evidencePackage.js'), 'utf8');
  const service = fs.readFileSync(path.join(root, 'app/service/answerEvidenceDescriptors.js'), 'utf8');
  const evidenceService = fs.readFileSync(path.join(root, 'app/service/evidence.js'), 'utf8');
  const router = fs.readFileSync(path.join(root, 'app/router.js'), 'utf8');
  assert.doesNotMatch(repository, /packageSuggestions|linkDescriptor/);
  assert.doesNotMatch(service, /package:|packageSuggestions|linkDescriptor/);
  assert.doesNotMatch(evidenceService, /listPackageMembers|packageMembers/);
  assert.match(router, /\/evidence\/packages\/:packageId\/download/);
});
