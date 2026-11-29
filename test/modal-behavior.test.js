'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('uses a transparent backdrop and enables title-bar dragging for every modal', () => {
  const layout = fs.readFileSync(path.join(__dirname, '../app/view/layout.ejs'), 'utf8');
  assert.match(layout, /--bs-backdrop-bg: transparent/);
  assert.match(layout, /--bs-backdrop-opacity: 1/);
  assert.match(layout, /\.modal-backdrop \{ background-color: transparent !important; \}/);
  assert.match(layout, /\.modal\.show \.modal-header \{ cursor: move; touch-action: none; user-select: none; \}/);
  assert.match(layout, /document\.addEventListener\('pointerdown'/);
  assert.match(layout, /document\.addEventListener\('shown\.bs\.modal', event => \{[\s\S]*dialog\.style\.transition = 'none'/);
  assert.match(layout, /setPointerCapture/);
  assert.match(layout, /translate3d\(\$\{Math\.round\(x\)\}px, \$\{Math\.round\(y\)\}px, 0\)/);
  assert.match(layout, /modalPositions\.set\(dialog/);
});
