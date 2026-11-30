'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '../app/view');

test('keeps wide answer tables inside the viewport with an independently scrollable table region', () => {
  const view = fs.readFileSync(path.join(root, 'projects/answer-standard.ejs'), 'utf8');
  assert.match(view, /\.answer-page-shell, \.answer-page-shell > \.card, \.answer-items-table-wrap \{ min-width: 0; max-width: 100%; \}/);
  assert.match(view, /\.answer-items-table-wrap \{ overflow-x: auto; overscroll-behavior-inline: contain;/);
  assert.match(view, /\.answer-items-table \{ width: 96rem; min-width: 96rem;/);
  assert.match(view, /\.answer-items-table \.answer-item-row > td:last-child \{ position:sticky; right:0;/);
  assert.match(view, /\.answer-items-table thead th:last-child \{ position:sticky; right:0;/);
  assert.match(view, /id="scrollAnswerActions" type="button">查看操作列/);
  assert.match(view, /wrapper\.scrollTo\(\{ left: wrapper\.scrollWidth, behavior: 'smooth' \}\)/);
  assert.match(view, /@media \(max-width: 575\.98px\) \{[\s\S]*\.answer-filter-form \{ grid-template-columns: 1fr; \}/);
  assert.match(view, /<div class="answer-page-shell">/);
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
