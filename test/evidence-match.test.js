'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Repository = require('../app/repository/evidenceMatch');
const { normalizeDuplicateName, groupDuplicateFiles } = require('../app/lib/evidenceDuplicate');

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
  assert.doesNotMatch(view, /匹配本章节证据/);
  assert.doesNotMatch(view, /evidence-match-button/);
  assert.doesNotMatch(view, /id="evidenceMatchModal"/);
  assert.match(modal, /curatedOnly: '1'/);
  assert.match(view, /快速匹配证据/);
  assert.match(view, /evidence-quick-match-modal/);
  assert.match(descriptors, /evidence-lookup-button/);
});

test('normalizes numbered and copy-suffixed evidence names into one duplicate group key', () => {
  assert.equal(
    normalizeDuplicateName('1601-曙光云计算集团股份有限公司-云平台规划和建设管理规范 (4).docx'),
    normalizeDuplicateName('005曙光云计算集团股份有限公司-云平台规划和建设管理规范.docx'),
  );
});

test('keeps same-name evidence versions as review candidates instead of merging them', () => {
  const groups = groupDuplicateFiles([
    { id: 'a', name: '制度A', sha256: 'a'.repeat(64) },
    { id: 'b', name: '制度A (2)', sha256: 'b'.repeat(64) },
    { id: 'c', name: '制度B', sha256: 'c'.repeat(64) },
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].sameContent, false);
  assert.deepEqual(groups[0].items.map(item => item.id), [ 'a', 'b' ]);
});
