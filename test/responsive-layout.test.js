'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '../app/view');

test('passes project management capability to the project overview template', () => {
  const controller = fs.readFileSync(path.join(__dirname, '../app/controller/project.js'), 'utf8');
  assert.match(controller, /canManageProject: canManageProject\(this\.ctx\.state\.roles \|\| \[\], currentProject\.id\)/);
});

test('keeps the standard catalog detail table within the 1440 desktop content width', () => {
  const view = fs.readFileSync(path.join(root, 'standards/version.ejs'), 'utf8');
  assert.match(view, /\.standard-items-table \{ width:100%; min-width:68rem; table-layout:fixed; \}/);
  assert.match(view, /\.standard-items-table \.standard-col-requirement \{ width:6\.25rem; \}/);
  assert.match(view, /<col class="standard-col-requirement">/);
  assert.doesNotMatch(view, /min-width:72rem/);
});

test('keeps PDF review actions on one desktop row with readable button widths', () => {
  const view = fs.readFileSync(path.join(root, 'standards/pdf-import-review.ejs'), 'utf8');
  assert.match(view, /\.pdf-review-controls \.pdf-review-action-row \.btn \{ flex: 0 0 auto; white-space: nowrap; \}/);
  assert.match(view, /\.pdf-review-controls \.pdf-review-granularity \{ flex: 0 0 auto; width: 66\.666667%; \}/);
  assert.match(view, /\.pdf-review-controls \.pdf-review-selection \{ flex: 0 0 auto; width: 33\.333333%; \}/);
  assert.match(view, /class="pdf-review-action-row d-flex flex-wrap justify-content-end gap-2"/);
  assert.equal((view.match(/class="col-12 col-xl-5 d-flex justify-content-end gap-2"/g) || []).length, 0);
});

test('renders field-level import comparisons with partial highlighting', () => {
  const view = fs.readFileSync(path.join(root, 'projects/data-import-review.ejs'), 'utf8');
  const overviewView = fs.readFileSync(path.join(root, 'projects/answer-overview.ejs'), 'utf8');
  const importModal = fs.readFileSync(path.join(root, 'projects/partials/answer-import-modal.ejs'), 'utf8');
  const manageView = fs.readFileSync(path.join(root, 'projects/manage.ejs'), 'utf8');
  assert.match(overviewView, /include\('\.\/partials\/answer-import-modal'/);
  assert.match(importModal, /按单元格导入/);
  assert.match(manageView, /其他应答列只有填写的单元格会更新/);
  assert.match(view, /导入内容预览/);
  assert.match(view, /isBranchImport \? '分支当前值' : '当前值'/);
  assert.match(view, /isBranchImport \? '导入后分支值' : '导入后'/);
  assert.match(view, /<th>结果<\/th>/);
  assert.match(view, /renderImportDiff\(change\.beforeSegments\)/);
  assert.match(view, /renderImportDiff\(change\.afterSegments\)/);
  assert.match(view, /\.import-diff-fragment \{ color:#b42318/);
  assert.match(view, /没有填写任何应答字段的可预览行/);
  assert.match(view, /有变化.*无变化/);
  assert.match(view, /aria-label="导入预览分页"/);
  assert.match(view, /\[20,50,100\]/);
  assert.match(view, /按单元格导入/);
  assert.match(view, /id="previewChangedOnly"/);
  assert.match(view, /仅显示有变化的行/);
  assert.match(view, /previewChangedOnlyUrl/);
  assert.match(view, /这些行的无变化字段仍会保留/);
});

test('uses non-blocking toasts for normal success and keeps modal notices for exceptions', () => {
  const layout = fs.readFileSync(path.join(root, 'layout.ejs'), 'utf8');
  const helper = fs.readFileSync(path.join(__dirname, '../app/lib/redirectNotice.js'), 'utf8');
  assert.match(layout, /id="appNoticeToast"/);
  assert.match(layout, /window\.showAppToast = message =>/);
  assert.match(layout, /bootstrap\.Toast\.getOrCreateInstance/);
  assert.match(layout, /noticeKind === 'toast'/);
  assert.match(helper, /noticeKind=toast/);
  assert.match(helper, /settings\.kind === 'modal'/);
});

test('allows each environment to use a distinct session cookie name', () => {
  const config = fs.readFileSync(path.join(__dirname, '../config/config.default.js'), 'utf8');
  assert.match(config, /key: process\.env\.SESSION_COOKIE_NAME \|\| 'security_supervision\.sid'/);
});

test('requires only a branch name and uses a maintained type list', () => {
  const view = fs.readFileSync(path.join(root, 'cloud-centers/index.ejs'), 'utf8');
  assert.doesNotMatch(view, /id="newCloudCenterCode"[^>]*required/);
  assert.match(view, /编码由系统自动生成/);
  assert.match(view, /id="newCloudCenterShortName" name="shortName" maxlength="50"/);
  assert.match(view, /id="editCloudCenterShortName" name="shortName" maxlength="50"/);
  assert.match(view, /data-short-name=/);
  assert.match(view, /<select class="form-select" id="newCloudCenterType" name="centerType">/);
  assert.match(view, /<select class="form-select" id="editCloudCenterType" name="centerType">/);
  assert.match(view, /branchTypes\.forEach\(type =>/);
});

test('removes joint-review entries and not-required counts from the chapter answer overview', () => {
  const view = fs.readFileSync(path.join(root, 'projects/answer-overview.ejs'), 'utf8');
  assert.doesNotMatch(view, />标准联合核对</);
  assert.doesNotMatch(view, />联合核对</);
  assert.doesNotMatch(view, /<th>无需应答<\/th>|response_not_required_count/);
  assert.match(view, /<th>需要应答<\/th><th>已填写<\/th>/);
  assert.match(view, /colspan="8"/);
});

test('keeps the compact answer table inside the viewport without horizontal navigation', () => {
  const view = fs.readFileSync(path.join(root, 'projects/answer-standard.ejs'), 'utf8');
  assert.match(view, /\.answer-page-shell, \.answer-page-shell > \.card, \.answer-items-table-wrap \{ min-width: 0; max-width: 100%; \}/);
  assert.match(view, /\.answer-items-table-wrap \{ overflow-x: auto; overscroll-behavior-inline: contain;/);
  const sharedStyle = fs.readFileSync(path.join(root, 'projects/partials/answer-table-style.ejs'), 'utf8');
  assert.match(sharedStyle, /\.answer-shared-table \{ width:100%; min-width:0; table-layout:fixed; font-size:\.93rem; \}/);
  assert.match(view, /include\('\.\/partials\/answer-table-style'\)/);
  assert.doesNotMatch(view, /answer-item-row > td:last-child \{ position:sticky/);
  assert.doesNotMatch(view, /id="scrollAnswerActions"/);
  assert.match(view, /<col class="answer-col-identification"><col class="answer-col-content">/);
  assert.match(view, /<th>标准项 \/ 编号<\/th>/);
  assert.match(view, /\.answer-item-number \{ display:block; font-family:var\(--bs-font-monospace\); line-height:1\.35; overflow-wrap:anywhere;/);
  assert.match(view, /\.answer-item-code \{ display:block; margin-top:\.2rem;/);
  assert.match(view, /const chapterPageUrl = page => buildUrl\(\{ chapterPage: page \}\);/);
  assert.match(view, /include\('\.\/partials\/chapter-filter-pagination'/);
  assert.match(view, /controlMode: 'answer'/);
  assert.match(view, /<div class="answer-page-shell">/);
  const filterPartial = fs.readFileSync(path.join(root, 'projects/partials/chapter-filter-pagination.ejs'), 'utf8');
  assert.match(filterPartial, /typeof controlHiddenFields !== 'undefined'/);
  assert.match(view, /include\('\.\/partials\/chapter-heading-groups'/);
  assert.match(view, /controlMode: 'answer'/);
});

test('keeps the shared answer editor compact with a fixed footer and wider description', () => {
  const view = fs.readFileSync(path.join(root, 'projects/partials/answer-editor.ejs'), 'utf8');
  assert.match(view, /\.answer-editor-modal \.answer-editor-form > \.modal-body \{ min-height:0; overflow-y:auto; \}/);
  assert.match(view, /\.answer-editor-modal \.answer-editor-form > \.modal-footer \{ position:sticky; bottom:0; z-index:2; flex:0 0 auto; background:#fff;/);
  const markerRow = view.match(/<div class="row g-2">[\s\S]*?name="isKey"[\s\S]*?<\/select>\s*<\/div>/)?.[0] || '';
  assert.match(markerRow, /适用性标记/);
  assert.match(markerRow, /name="applicability"/);
  assert.match(markerRow, /符合性标记/);
  assert.match(markerRow, /name="status"/);
  assert.match(markerRow, /重点项标记/);
  assert.match(view, /<%= editorShowPriority \? 'col-md-4' : 'col-md-6' %>/);
  assert.equal((view.match(/class="col-md-4"/g) || []).length, 2);
  assert.match(view, /<div class="col-md-8">[\s\S]*name="complianceDescription" rows="7"/);
  assert.match(view, /<div class="col-md-4">[\s\S]*name="actualEvidence" rows="7"/);
  assert.doesNotMatch(view, /expectedEvidence|所需证据/);
  assert.match(view, /\.answer-editor-modal \.answer-editor-description \{ min-height:9rem; \}/);
  assert.match(view, /\.answer-editor-modal \.answer-editor-summary \{[\s\S]*font-size:\.89rem/);
});

test('shares one answer editor between chapter answers and chapter review', () => {
  const answerView = fs.readFileSync(path.join(root, 'projects/answer-standard.ejs'), 'utf8');
  const reviewView = fs.readFileSync(path.join(root, 'projects/standard-matrix.ejs'), 'utf8');
  assert.match(answerView, /include\('\.\/partials\/answer-editor'\)/);
  assert.match(reviewView, /include\('\.\/partials\/answer-editor'\)/);
  assert.doesNotMatch(answerView, /id="answerEditorModal-/);
  assert.doesNotMatch(reviewView, /id="answerEditorModal-/);
  assert.doesNotMatch(reviewView, /matrixAnswerModal|name="expectedEvidence"/);
});

test('shares chapter filters, footer pagination, and heading controls', () => {
  const partial = fs.readFileSync(path.join(root, 'projects/partials/chapter-filter-pagination.ejs'), 'utf8');
  const headingPartial = fs.readFileSync(path.join(root, 'projects/partials/chapter-heading-groups.ejs'), 'utf8');
  const answerView = fs.readFileSync(path.join(root, 'projects/answer-standard.ejs'), 'utf8');
  const reviewView = fs.readFileSync(path.join(root, 'projects/standard-matrix.ejs'), 'utf8');
  assert.match(partial, /id="<%= chapterControlMode === 'answer' \? 'answerApplicability' : chapterControlIdPrefix \+ 'Applicability' %>" name="applicability"/);
  assert.match(partial, /visiblePages/);
  assert.match(partial, /chapterControlPageUrl/);
  assert.doesNotMatch(partial, /const controlIdPrefix =/);
  assert.match(partial, /const controlPrefix =/);
  assert.match(partial, /<%= controlPrefix %>CollapseGroups/);
  assert.match(partial, /<%= controlPrefix %>ExpandGroups/);
  assert.match(partial, /<div class="card-footer py-2">/);
  const filterBody = partial.match(/<div class="card-body">([\s\S]*?)<\/div>\s*<div class="card-footer py-2">/)?.[1] || '';
  assert.match(filterBody, /chapter-filter-panel/);
  assert.doesNotMatch(filterBody, /<nav aria-label="章节分页">/);
  assert.match(answerView, /controlMode: 'answer'/);
  assert.match(reviewView, /controlMode: 'review'/);
  assert.match(reviewView, /class="matrix-item-row" data-heading-path=/);
  assert.match(headingPartial, /chapter-heading-group-row/);
  assert.match(headingPartial, /collapseButtonId/);
  assert.match(headingPartial, /expandButtonId/);
  assert.doesNotMatch(reviewView, /chapter-pagination-bar bottom/);
});

test('provides a persistent desktop sidebar collapse control and mobile drawer toggle', () => {
  const layout = fs.readFileSync(path.join(root, 'layout.ejs'), 'utf8');
  assert.match(layout, /id="sidebarToggleButton" aria-controls="appSidebar"/);
  assert.match(layout, /<aside class="app-sidebar bg-dark shadow" id="appSidebar"/);
  assert.match(layout, /localStorage\.getItem\('appSidebarCollapsed'\) === 'true'/);
  assert.match(layout, /localStorage\.setItem\('appSidebarCollapsed', String\(collapsed\)\)/);
  assert.match(layout, /document\.body\.classList\.toggle\('sidebar-open'\)/);
  assert.match(layout, /\.app-content \{ min-width:0; padding:1rem 1\.5rem 1\.5rem; \}/);
  assert.match(layout, /\.app-content > \.container-fluid \{ min-width:0; width:100%; \}/);
});

test('uses a compact 14px base typography scale across layout and login views', () => {
  const layout = fs.readFileSync(path.join(root, 'layout.ejs'), 'utf8');
  const login = fs.readFileSync(path.join(root, 'auth/login.ejs'), 'utf8');
  assert.match(layout, /html \{ font-size:87\.5%; \}/);
  assert.match(layout, /--lte-sidebar-width:220px;/);
  assert.match(layout, /\.badge \{ --bs-badge-font-size:\.84em; font-size:clamp\(11\.5px,var\(--bs-badge-font-size\),13px\); \}/);
  assert.match(layout, /\.app-content-header h3 \{ font-size:1\.45rem; \}/);
  assert.match(login, /html\{font-size:87\.5%;\}/);
});
