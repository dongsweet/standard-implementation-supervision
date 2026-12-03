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

test('package members may retain metadata without storing each member as a blob', () => {
  const migration = fs.readFileSync(path.join(root, 'db/migrations/057_package_members_without_blobs.js'), 'utf8');
  assert.match(migration, /alterColumn\('evidence_package_members', 'blob_id', \{ notNull: false \}\)/);
  assert.match(migration, /blob_id IS NULL/);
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
  assert.match(evidenceView, /packageMembers/);
  assert.match(evidenceView, /member\.relative_path\.split\('\/'\)\.pop\(\)/);
  assert.match(evidenceView, /selectedCategory\?\.is_virtual \? '<虚拟目录> · 分支：' \+ folderBranchLabel/);
  assert.match(evidenceView, /periodLabel\(member\.evidence_period\)/);
  assert.doesNotMatch(evidenceView, /归档目录包/);
  assert.match(descriptorView, /descriptor\.package_directory_id/);
  assert.match(descriptorView, /尚未归入目录/);
});

test('virtual directory breadcrumbs remain visible with branch attributes', () => {
  const controller = fs.readFileSync(path.join(root, 'app/controller/evidence.js'), 'utf8');
  const view = fs.readFileSync(path.join(root, 'app/view/evidence/index.ejs'), 'utf8');
  assert.doesNotMatch(controller, /filter\(category => !category\.is_virtual\)/);
  assert.match(view, /category\.is_virtual.*&lt;虚拟目录&gt;/s);
  assert.match(view, /分支：<%= folderBranchLabel\(category\) %>/);
  assert.match(view, /当前：.*&lt;虚拟目录&gt; · 分支：/s);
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
  assert.match(view, /包成员/);
  assert.doesNotMatch(view, /查看所属包/);
});

test('descriptor linking supports a pinned package version as a distinct target', () => {
  const repository = fs.readFileSync(path.join(root, 'app/repository/evidencePackage.js'), 'utf8');
  const service = fs.readFileSync(path.join(root, 'app/service/answerEvidenceDescriptors.js'), 'utf8');
  const router = fs.readFileSync(path.join(root, 'app/router.js'), 'utf8');
  assert.match(repository, /packageSuggestions/);
  assert.match(repository, /package_version_id/);
  assert.match(repository, /package:.*id/s);
  assert.match(service, /package:/);
  assert.match(router, /\/evidence\/packages\/:packageId\/download/);
});
