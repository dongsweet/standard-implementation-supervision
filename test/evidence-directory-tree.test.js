'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  moveEvidenceTargets,
  moveFolderTargets,
} = require('../app/lib/evidenceDirectoryTree');

const categories = [
  { id: 'root-a', parent_id: null, name: 'A', path_ids: [ 'root-a' ], is_active: true, is_virtual: false },
  { id: 'subject', parent_id: 'root-a', name: '事项', path_ids: [ 'root-a', 'subject' ], is_active: true, is_virtual: false },
  { id: 'folder', parent_id: 'subject', name: '当前目录', path_ids: [ 'root-a', 'subject', 'folder' ], is_active: true, is_virtual: false },
  { id: 'child', parent_id: 'folder', name: '子目录', path_ids: [ 'root-a', 'subject', 'folder', 'child' ], is_active: true, is_virtual: false },
  { id: 'sibling', parent_id: 'subject', name: '兄弟目录', path_ids: [ 'root-a', 'subject', 'sibling' ], is_active: true, is_virtual: true },
  { id: 'root-b', parent_id: null, name: 'B', path_ids: [ 'root-b' ], is_active: true, is_virtual: false },
  { id: 'other', parent_id: 'root-b', name: '其他事项', path_ids: [ 'root-b', 'other' ], is_active: true, is_virtual: false },
];

test('evidence move targets include active virtual and ordinary categories', () => {
  assert.deepEqual(moveEvidenceTargets(categories).map(item => item.id), categories.map(item => item.id));
});

test('category tree endpoint applies folder move target filtering', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const controller = fs.readFileSync(
    path.join(__dirname, '../app/controller/evidence.js'),
    'utf8'
  );
  assert.match(controller, /folderMoveId = String\(this\.ctx\.query\.folderMoveId/);
  assert.match(controller, /data = moveFolderTargets\(tree/);
  assert.match(controller, /rootId: folder\.root_id/);
  assert.match(controller, /data = moveEvidenceTargets\(tree\)/);
});

test('folder move targets exclude current folder descendants and other roots', () => {
  const targets = moveFolderTargets(categories, {
    id: 'folder',
    rootId: 'root-a',
    pathIds: [ 'root-a', 'subject', 'folder' ],
  }).map(item => item.id);
  assert.deepEqual(targets, [ 'root-a', 'subject', 'sibling' ]);
  assert.deepEqual(moveFolderTargets(categories, {
    id: 'folder',
    rootId: 'root-a',
    path_ids: [ 'root-a', 'subject', 'folder' ],
  }).map(item => item.id), [ 'root-a', 'subject', 'sibling' ]);
  assert.ok(!targets.includes('folder'));
  assert.ok(!targets.includes('child'));
  assert.ok(!targets.includes('root-b'));
  assert.ok(!targets.includes('other'));
});
