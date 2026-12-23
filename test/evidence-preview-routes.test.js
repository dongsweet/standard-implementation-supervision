'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('exposes preview metadata and streamed content routes before evidence detail routes', () => {
  const router = fs.readFileSync(path.join(root, 'app/router.js'), 'utf8');
  const info = router.indexOf("router.get('/api/evidence/:evidenceId/preview-info'");
  const content = router.indexOf("router.get('/evidence/:evidenceId/preview-content'");
  assert.ok(info >= 0);
  assert.ok(content >= 0);
  assert.ok(content < router.indexOf("router.get('/evidence/:evidenceId/download'"));
});

test('preview service uses the same conversion limit for UI and content requests', () => {
  const service = fs.readFileSync(path.join(root, 'app/service/evidence.js'), 'utf8');
  const config = fs.readFileSync(path.join(root, 'config/config.default.js'), 'utf8');
  assert.match(config, /previewConvertMaxMb: Number\(process\.env\.EVIDENCE_PREVIEW_CONVERT_MAX_MB \|\| 50\)/);
  assert.match(service, /previewKind\(file, maxConvertBytes\)/);
  assert.match(service, /queuePreview\(\{ blobId: file\.blob_id \}\)/);
  assert.match(service, /storage\.createReadStream\(preview\.storage\.key, range \|\| \{\}\)/);
  assert.match(service, /this\.requireRead\(projectId\)/);
});

test('preview worker marks completed jobs as done and migration repairs prior successes', () => {
  const worker = fs.readFileSync(path.join(root, 'scripts/evidence-preview-worker.js'), 'utf8');
  const migration = fs.readFileSync(path.join(root, 'db/migrations/061_preview_job_done_status.js'), 'utf8');
  assert.match(worker, /SET status='done', locked_at=NULL, locked_by=NULL, last_error=NULL/);
  assert.match(worker, /WHERE id=\$1 AND status='processing'/);
  assert.match(migration, /status IN \('pending','processing','done','failed'\)/);
  assert.match(migration, /asset\.status = 'ready'/);
  assert.match(migration, /job\.status = 'failed'/);
});

test('preview controller sends inline content with safe response headers', () => {
  const controller = fs.readFileSync(path.join(root, 'app/controller/evidence.js'), 'utf8');
  assert.match(controller, /async previewInfo\(\)/);
  assert.match(controller, /async previewContent\(\)/);
  assert.match(controller, /Content-Disposition', `inline;/);
  assert.match(controller, /preview\.file\.evidence_name/);
  assert.match(controller, /preview\.kind === 'convert' \? `\$\{displayName\}\.pdf`/);
  assert.doesNotMatch(controller, /const filename = String\(preview\.file\.original_filename/);
  assert.match(controller, /X-Content-Type-Options/);
  assert.match(controller, /Cache-Control', 'private, no-store'/);
  assert.match(controller, /Cache-Control', 'private, max-age=300'/);
  const view = fs.readFileSync(path.join(root, 'app/view/evidence/index.ejs'), 'utf8');
  assert.match(view, /const versionKey = info\.evidence\?\.sha256 \|\| Date\.now\(\)/);
  assert.match(view, /previewFrame\.src = `\/evidence\/\$\{encodeURIComponent\(id\)\}\/preview-content\?v=\$\{encodeURIComponent\(versionKey\)\}`/);
});

test('evidence download uses the evidence name and keeps the original extension', () => {
  const controller = fs.readFileSync(path.join(root, 'app/controller/evidence.js'), 'utf8');
  const download = controller.slice(
    controller.indexOf('async download()'),
    controller.indexOf('async previewInfo()'),
  );
  assert.match(download, /String\(evidence\.name \|\| ''\)/);
  assert.match(download, /split\(\/\[\\\\\/\]\/\)\.pop\(\)/);
  assert.match(download, /const extension = \(originalFilename\.match/);
  assert.match(download, /`\$\{displayName\}\$\{extension\}`/);
  assert.doesNotMatch(download, /const filename = String\(evidence\.original_filename \|\| 'evidence'\)/);
});
