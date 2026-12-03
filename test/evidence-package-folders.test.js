'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const normalizedPath = value => String(value || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
const directoryPath = value => normalizedPath(value).split('/').slice(0, -1);

test('normalizes package member paths into ordinary directory paths', () => {
  assert.equal(normalizedPath('2026\\服务器\\照片.jpg'), '2026/服务器/照片.jpg');
  assert.deepEqual(directoryPath('2026\\服务器\\照片.jpg'), [ '2026', '服务器' ]);
  assert.deepEqual(directoryPath('根目录照片.jpg'), []);
});

test('package member migration is dry-run by default and preserves package provenance', () => {
  const script = fs.readFileSync(
    path.join(root, 'scripts/normalize-package-members-to-evidence.js'),
    'utf8'
  );
  assert.match(script, /mode: options\.apply \? 'apply' : 'dry-run'/);
  assert.match(script, /EXPECTED_CURRENT_MEMBERS = 447/);
  assert.match(script, /packageMemberId: member\.memberId/);
  assert.match(script, /packageVersionId: member\.packageVersionId/);
  assert.match(script, /packageTreeSha256: member\.packageTreeSha256/);
  assert.match(script, /sourceEvidenceId: member\.sourceEvidenceId/);
  assert.doesNotMatch(script, /INSERT INTO evidence_blobs/i);
  assert.match(script, /member\.blobId/);
  assert.match(script, /candidate_eligible,updated_at/);
  assert.match(script, /false,now\(\)/);
  assert.match(script, /const parentKey = parent\.id \|\| parent\.key/);
  assert.match(script, /categoriesByParent\.get\(parentKey\)/);
  assert.match(script, /packageLinksToMigrate/);
  assert.match(script, /packageLinkMigrations/);
  assert.match(script, /virtualCandidatesDisabled/);
  assert.match(script, /candidate_eligible=false/);
});

test('unified evidence view has no package-member display branch', () => {
  const controller = fs.readFileSync(path.join(root, 'app/controller/evidence.js'), 'utf8');
  const view = fs.readFileSync(path.join(root, 'app/view/evidence/index.ejs'), 'utf8');
  const service = fs.readFileSync(path.join(root, 'app/service/evidence.js'), 'utf8');
  assert.doesNotMatch(controller, /packageMemberContext|packageMemberCounts|packageMembers/);
  assert.doesNotMatch(view, /packageMemberContext|packageMemberCounts|packageMembers/);
  assert.doesNotMatch(service, /packageMembers\(/);
  assert.match(view, /下载目录内容/);
});
