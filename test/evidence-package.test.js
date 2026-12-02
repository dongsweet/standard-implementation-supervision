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

test('package pages use formal names and explicit branch slots', () => {
  const list = fs.readFileSync(path.join(root, 'app/view/evidence/packages.ejs'), 'utf8');
  const detail = fs.readFileSync(path.join(root, 'app/view/evidence/package-detail.ejs'), 'utf8');
  assert.match(list, /证据事项/);
  assert.match(list, /暂缺/);
  assert.match(list, /个文件/);
  assert.match(detail, /来源位置/);
  assert.match(detail, /包内成员/);
  assert.match(detail, /首次来源/);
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
  assert.match(view, /查看所属包/);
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
