'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const configFactory = require('../config/config.default');
const {
  ALLOWED_EXTENSIONS,
  detectEvidenceFileType,
  normalizeOriginalFilename,
  validateEvidenceFile,
} = require('../app/lib/evidenceFile');

const OLE2_HEADER = Buffer.from([ 0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00 ]);
const ZIP_HEADER = Buffer.from([ 0x50, 0x4b, 0x03, 0x04, 0x00 ]);

test('accepts supported evidence signatures and reports server-detected MIME types', () => {
  assert.equal(detectEvidenceFileType(Buffer.from('%PDF-1.7\n'), 'report.pdf').mimeType, 'application/pdf');
  assert.equal(detectEvidenceFileType(
    Buffer.from([ 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00 ]),
    'proof.png'
  ).mimeType, 'image/png');
  assert.equal(detectEvidenceFileType(ZIP_HEADER, 'list.xlsx').mimeType,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.equal(detectEvidenceFileType(ZIP_HEADER, '拓扑图-抚州.vsdx').mimeType, 'application/vnd.ms-visio.drawing');
  assert.equal(detectEvidenceFileType(OLE2_HEADER, '拓扑图-旧版.vsd').mimeType, 'application/vnd.visio');
  assert.equal(detectEvidenceFileType(OLE2_HEADER, '方案.doc').mimeType, 'application/msword');
  assert.equal(detectEvidenceFileType(OLE2_HEADER, '台账.xls').mimeType, 'application/vnd.ms-excel');
  assert.equal(detectEvidenceFileType(OLE2_HEADER, '文档.wps').mimeType, 'application/kswps');
  assert.equal(detectEvidenceFileType(ZIP_HEADER, '电子签章.ofd').mimeType, 'application/ofd');
  assert.equal(detectEvidenceFileType(ZIP_HEADER, '架构图.xmind').mimeType, 'application/vnd.xmind.workbook');
  assert.equal(detectEvidenceFileType(ZIP_HEADER, '材料包.zip').mimeType, 'application/zip');
  assert.equal(detectEvidenceFileType(Buffer.from([ 0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00 ]), 'archive.rar').mimeType,
    'application/vnd.rar');
  assert.equal(detectEvidenceFileType(Buffer.from([ 0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0x00 ]), 'archive.7z').mimeType,
    'application/x-7z-compressed');
  assert.equal(detectEvidenceFileType(Buffer.from([ 0x1f, 0x8b, 0x08, 0x00 ]), 'logs.tar.gz').mimeType, 'application/gzip');
  const tarBuffer = Buffer.alloc(512);
  tarBuffer.write('ustar', 257, 'ascii');
  assert.equal(detectEvidenceFileType(tarBuffer, 'backup.tar').mimeType, 'application/x-tar');
  assert.equal(detectEvidenceFileType(Buffer.from('GIF89a...'), 'anim.gif').mimeType, 'image/gif');
  assert.equal(detectEvidenceFileType(Buffer.from([ 0x42, 0x4d, 0x00 ]), 'screen.bmp').mimeType, 'image/bmp');
  assert.equal(detectEvidenceFileType(Buffer.from([ 0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d ]), 'demo.mp4').mimeType,
    'video/mp4');
  assert.equal(detectEvidenceFileType(Buffer.from([ 0x0a, 0x0d, 0x0d, 0x0a, 0x00 ]), 'capture.pcapng').mimeType,
    'application/vnd.tcpdump.pcap');
  assert.equal(detectEvidenceFileType(Buffer.from('ITSF\x03\x00\x00\x00'), 'manual.chm').mimeType,
    'application/vnd.ms-htmlhelp');
  assert.equal(detectEvidenceFileType(Buffer.from('制度正文'), 'policy.txt').mimeType, 'text/plain');
  assert.equal(detectEvidenceFileType(Buffer.from([ 0xb2, 0xe2, 0xca, 0xd4 ]), 'gbk-export.csv').mimeType, 'text/csv');
  assert.equal(detectEvidenceFileType(Buffer.from('<mxfile></mxfile>'), 'topo.drawio').mimeType, 'application/xml');
  assert.equal(detectEvidenceFileType(Buffer.from('{"ok":true}'), 'config.json').mimeType, 'application/json');
});

test('rejects extension spoofing and unsafe preview types', () => {
  assert.throws(
    () => detectEvidenceFileType(Buffer.from('<html><script>alert(1)</script>'), 'proof.pdf'),
    /扩展名与文件内容不匹配/
  );
  assert.throws(
    () => detectEvidenceFileType(Buffer.from('<html><script>alert(1)</script>'), 'fake.vsdx'),
    /扩展名与文件内容不匹配/
  );
  assert.throws(
    () => detectEvidenceFileType(Buffer.from('not-a-zip'), 'fake.zip'),
    /扩展名与文件内容不匹配/
  );
  assert.throws(
    () => detectEvidenceFileType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'proof.svg'),
    /不支持/
  );
  assert.throws(
    () => detectEvidenceFileType(Buffer.from('<script>alert(1)</script>'), 'proof.html'),
    /不支持/
  );
  assert.throws(
    () => detectEvidenceFileType(Buffer.from('MZ...'), 'tool.exe'),
    /不支持/
  );
});

test('keeps multipart whitelist and evidence upload inputs synchronized with allowed extensions', () => {
  const config = configFactory({ name: 'test-app', baseDir: process.cwd() });
  const view = fs.readFileSync(path.join(__dirname, '../app/view/evidence/index.ejs'), 'utf8');
  const expectedAccept = Array.from(ALLOWED_EXTENSIONS).join(',');
  for (const ext of ALLOWED_EXTENSIONS) {
    assert.equal(config.multipart.fileExtensions.includes(ext), true, `missing ${ext} in multipart.fileExtensions`);
  }
  assert.equal(view.includes(`id="evidenceFile" name="file" type="file" accept="${expectedAccept}"`), true);
  assert.equal(view.includes(`id="evidenceReplaceFile" name="file" type="file" accept="${expectedAccept}"`), true);
});

test('normalizes client filenames and enforces file size limits', () => {
  assert.equal(normalizeOriginalFilename('C:\\fakepath\\证据.pdf'), '证据.pdf');
  assert.equal(normalizeOriginalFilename('../policy.txt'), 'policy.txt');
  assert.throws(() => validateEvidenceFile({
    buffer: Buffer.from('%PDF-1.7\n'),
    filename: 'large.pdf',
    maxBytes: 3,
  }), /超过大小限制/);
});
