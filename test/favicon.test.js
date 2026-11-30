'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('serves a recognizable SVG favicon on application and login pages', () => {
  const icon = fs.readFileSync(path.join(root, 'app/public/favicon.svg'), 'utf8');
  const layout = fs.readFileSync(path.join(root, 'app/view/layout.ejs'), 'utf8');
  const login = fs.readFileSync(path.join(root, 'app/view/auth/login.ejs'), 'utf8');
  const iconLink = /<link rel="icon" type="image\/svg\+xml" href="\/public\/favicon\.svg\?v=1">/;
  assert.match(icon, /viewBox="0 0 64 64"/);
  assert.match(icon, /<rect width="64" height="64" rx="14" fill="#0d6efd"\/>/);
  assert.match(icon, /<path fill="#ffffff"/);
  assert.match(icon, /stroke="#0d6efd"/);
  assert.match(layout, iconLink);
  assert.match(login, iconLink);
  assert.match(layout, /<meta name="theme-color" content="#0d6efd">/);
  assert.match(login, /<meta name="theme-color" content="#0d6efd">/);
});
