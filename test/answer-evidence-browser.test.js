'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const ProjectRepository = require('../app/repository/project');

const root = path.join(__dirname, '..');

test('registers JSON and fallback browser routes before the generic chapter answer route', async () => {
  const router = await fs.readFile(path.join(root, 'app/router.js'), 'utf8');
  const api = router.indexOf("router.get('/api/chapter-answers/:standardVersionId/answers/:answerId/evidence'");
  const specific = router.indexOf("router.get('/chapter-answers/:standardVersionId/answers/:answerId/evidence'");
  const generic = router.indexOf("router.get('/chapter-answers/:standardVersionId'");
  assert.ok(api >= 0);
  assert.ok(specific > api);
  assert.ok(generic > specific);
  const controller = await fs.readFile(path.join(root, 'app/controller/project.js'), 'utf8');
  assert.match(controller, /async apiAnswerEvidenceBrowser\(\)/);
  assert.match(controller, /this\.ctx\.body = \{ data: detail \}/);
});

test('query keeps answer evidence in authored ordinal order and validates project context', async () => {
  const calls = [];
  const context = {
    answer_id: 'answer-1', standard_version_id: 'version-1',
    standard_number_snapshot: '1.1', item_code_snapshot: '1.1 a)',
    chapter_code_snapshot: '01', chapter_name: '制度规范',
  };
  const items = [
    { descriptor_id: 'descriptor-1', ordinal: 1, evidence_id: 'evidence-1' },
    { descriptor_id: 'descriptor-2', ordinal: 2, evidence_category_id: 'folder-1' },
  ];
  const repository = new ProjectRepository({
    async query(sql, values) {
      calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), values });
      return calls.length === 1
        ? { rows: [ context ], rowCount: 1 }
        : { rows: items, rowCount: items.length };
    },
  });
  const result = await repository.getProjectAnswerEvidenceBrowser({
    projectId: 'project-1',
    standardVersionId: 'version-1',
    answerId: 'answer-1',
  });
  assert.deepEqual(result, { context, items });
  assert.doesNotMatch(calls[0].sql, /pa\.cloud_center_id IS NULL/);
  assert.match(calls[0].sql, /pa\.id = \$3/);
  assert.match(calls[0].sql, /si\.standard_version_id = \$2/);
  assert.match(calls[1].sql, /e\.project_id = \$1/);
  assert.match(calls[1].sql, /fc\.project_id = \$1/);
  assert.match(calls[1].sql, /ORDER BY d\.ordinal, d\.id$/);
  assert.deepEqual(calls[1].values, [ 'project-1', 'answer-1' ]);
});

test('defines a browsable viewer with mouse, keyboard, deep-link, and folder fallback controls', async () => {
  const template = path.join(root, 'app/view/projects/answer-evidence-browser.ejs');
  const source = await fs.readFile(template, 'utf8');
  assert.match(source, /const initialIndex = Math\.max\(0, browserItems\.findIndex/);
  assert.match(source, /data-browser-prev/);
  assert.match(source, /data-browser-next/);
  assert.match(source, /event\.key === 'ArrowLeft'/);
  assert.match(source, /event\.key === 'ArrowRight'/);
  assert.match(source, /data-film-index/);
  assert.match(source, /url\.searchParams\.set\('descriptorId'/);
  assert.match(source, /当前证据点关联的是证据目录/);
  assert.match(source, /preview-info/);
  assert.match(source, /targetType: item\.evidence_id \? 'file' : 'folder'/);
  assert.match(source, /JSON\.stringify\(browserItems\)\.replace/);
});

test('chapter answer evidence points open the modal without navigating away', async () => {
  const source = await fs.readFile(path.join(root, 'app/view/projects/answer-standard.ejs'), 'utf8');
  const descriptorPartial = await fs.readFile(path.join(root, 'app/view/projects/partials/evidence-descriptors.ejs'), 'utf8');
  assert.match(source, /include\('\.\/partials\/evidence-descriptors'/);
  assert.match(source, /standardVersionId: project\.standard_version_id/);
  assert.match(descriptorPartial, /data-answer-evidence-open/);
  assert.match(descriptorPartial, /data-answer-id="<%= item\.answer_id %>"/);
  assert.match(descriptorPartial, /data-standard-version-id="<%= typeof standardVersionId === 'undefined' \? '' : standardVersionId %>"/);
  assert.match(descriptorPartial, /data-descriptor-id="<%= descriptor\.id %>"/);
  assert.match(source, /include\('\.\/partials\/answer-evidence-browser-modal'\)/);
  assert.match(source, /addEventListener\('show\.bs\.modal', async event =>/);
  assert.match(source, /const getModal = \(\) =>/);
  assert.match(source, /getModal\(\)\.show\(\)/);
  assert.doesNotMatch(source, /const modal = bootstrap\.Modal\.getOrCreateInstance\(modalElement\)/);
  assert.doesNotMatch(source, /const answerEvidenceBrowserUrl/);
  assert.doesNotMatch(source, /\/evidence\?descriptorId=/);
  assert.doesNotMatch(source, /answers\/' \+ encodeURIComponent\(source\.answer_id\)/);
});

test('modal loads answer evidence by API and preserves navigation inside the dialog', async () => {
  const source = await fs.readFile(
    path.join(root, 'app/view/projects/partials/answer-evidence-browser-modal.ejs'),
    'utf8'
  );
  assert.match(source, /id="answerEvidenceBrowserModal"/);
  assert.match(source, /\.answer-evidence-browser-modal,\s*\n\s*\.answer-evidence-browser \{ --aeb-panel:#20252b; min-width:0; \}/);
  assert.match(source, /\.answer-evidence-browser-state \{ background:var\(--aeb-panel\); \}/);
  assert.match(source, /const getModal = \(\) =>/);
  assert.match(source, /getModal\(\)\.show\(\)/);
  assert.doesNotMatch(source, /^  const modal = bootstrap\.Modal/m);
  assert.match(source, /event\.target\.closest\('\[data-answer-evidence-open\]'\)/);
  assert.match(source, /event\.preventDefault\(\)/);
  assert.match(source, /fetch\(`\/api\/chapter-answers\/\$\{encodeURIComponent\(standardVersionId\)\}/);
  assert.match(source, /item\.descriptorId === initialDescriptorId/);
  assert.match(source, /event\.key === 'ArrowLeft'/);
  assert.match(source, /event\.key === 'ArrowRight'/);
  assert.match(source, /data-aeb-filmstrip/);
  assert.match(source, /当前证据点关联的是证据目录/);
  assert.match(source, /preview-info/);
  assert.match(source, /\[ 502, 503, 504 \]\.includes\(response\.status\) && retryCount < 8/);
  assert.match(source, /服务正在重新连接，预览稍后自动恢复/);
  assert.match(source, /split\(\/\[\\\\\/\]\/\)\.pop\(\)/);
  assert.match(source, /if \(statusNode\) statusNode\.textContent = ''/);
  assert.doesNotMatch(source, /history\.(pushState|replaceState)/);
});
