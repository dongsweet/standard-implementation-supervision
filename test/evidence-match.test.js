'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Repository = require('../app/repository/evidenceMatch');

test('creates a chapter evidence match job only when descriptors exist', async () => {
  const calls = [];
  const repository = new Repository({
    async query(sql, values) {
      calls.push({ statement: sql.replace(/\s+/g, ' ').trim(), values });
      return { rows: [ { id: 'job-1', total_count: 12, status: 'queued' } ], rowCount: 1 };
    },
  });
  const result = await repository.createJob({ projectId: 'project-1', standardVersionId: 'version-1', chapterCode: '6', createdBy: 'user-1' });
  assert.equal(result.id, 'job-1');
  assert.match(calls[0].statement, /WITH scoped AS/);
  assert.match(calls[0].statement, /total_count > 0/);
  assert.deepEqual(calls[0].values, [ 'project-1', 'version-1', '6', 'user-1' ]);
});

test('chapter answer view exposes an explicit evidence match action and lazy evidence search', () => {
  const view = fs.readFileSync(path.join(__dirname, '../app/view/projects/answer-standard.ejs'), 'utf8');
  const modal = fs.readFileSync(path.join(__dirname, '../app/view/projects/partials/descriptor-link-modal.ejs'), 'utf8');
  const descriptors = fs.readFileSync(path.join(__dirname, '../app/view/projects/partials/evidence-descriptors.ejs'), 'utf8');
  assert.match(view, /匹配本章节证据/);
  assert.match(view, /api\/chapter-answers/);
  assert.match(view, /api\/evidence-match-jobs/);
  assert.match(modal, /请输入关键词后搜索/);
  assert.match(descriptors, /查看候选/);
});
