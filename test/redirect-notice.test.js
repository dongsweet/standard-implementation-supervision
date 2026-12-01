'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { appendNotice } = require('../app/lib/redirectNotice');

test('uses a toast marker by default for successful navigation notices', () => {
  assert.equal(
    appendNotice('/cloud-centers', '分支机构已保存'),
    '/cloud-centers?notice=%E5%88%86%E6%94%AF%E6%9C%BA%E6%9E%84%E5%B7%B2%E4%BF%9D%E5%AD%98&noticeKind=toast'
  );
  assert.equal(
    appendNotice('/projects?tab=members', '成员已保存'),
    '/projects?tab=members&notice=%E6%88%90%E5%91%98%E5%B7%B2%E4%BF%9D%E5%AD%98&noticeKind=toast'
  );
});

test('keeps blocking modal notices for failures and warnings', () => {
  const url = appendNotice('/standards', '导入失败：格式错误', { kind: 'modal' });
  assert.match(url, /notice=/);
  assert.doesNotMatch(url, /noticeKind=toast/);
});
