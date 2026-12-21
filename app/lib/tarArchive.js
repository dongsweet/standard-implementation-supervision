'use strict';

const { Readable } = require('node:stream');

const BLOCK_SIZE = 512;

function byteLength(value) {
  return Buffer.byteLength(String(value || ''), 'utf8');
}

function truncateUtf8(value, maxBytes) {
  const text = String(value || '');
  const buffer = Buffer.from(text, 'utf8');
  if (buffer.length <= maxBytes) return text;
  let end = maxBytes;
  // 不要从 UTF-8 多字节字符中间截断。
  while (end > 0 && (buffer[end] & 0xc0) === 0x80) end -= 1;
  return buffer.subarray(0, end).toString('utf8');
}

function writeString(buffer, value, offset, length) {
  const bytes = Buffer.from(String(value ?? ''), 'utf8').subarray(0, length);
  bytes.copy(buffer, offset);
}

function writeNumeric(buffer, value, offset, length) {
  const numeric = Math.max(0, Math.floor(Number(value) || 0));
  const octal = numeric.toString(8);
  if (octal.length <= length - 1) {
    writeString(buffer, octal.padStart(length - 1, '0'), offset, length - 1);
    buffer[offset + length - 1] = 0;
    return;
  }
  // 超出八进制范围时使用 base-256（tar 规范允许）。
  buffer[offset] = 0x80;
  let remaining = BigInt(numeric);
  for (let index = length - 1; index >= 1; index -= 1) {
    buffer[offset + index] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
}

function createHeader({ name, typeflag, mode, size = 0, linkname = '' }) {
  const header = Buffer.alloc(BLOCK_SIZE);
  writeString(header, truncateUtf8(name, 100), 0, 100);
  writeNumeric(header, mode, 100, 8);
  writeNumeric(header, 0, 108, 8);
  writeNumeric(header, 0, 116, 8);
  writeNumeric(header, size, 124, 12);
  writeNumeric(header, Math.floor(Date.now() / 1000), 136, 12);
  header.fill(0x20, 148, 156);
  header.write(typeflag, 156, 1, 'ascii');
  writeString(header, truncateUtf8(linkname, 100), 157, 100);
  writeString(header, 'ustar', 257, 6);
  writeString(header, '00', 263, 2);
  writeNumeric(header, 0, 329, 8);
  writeNumeric(header, 0, 337, 8);
  let checksum = 0;
  for (const byte of header) checksum += byte;
  header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
  return header;
}

function paddingLength(size) {
  const remainder = size % BLOCK_SIZE;
  return remainder === 0 ? 0 : BLOCK_SIZE - remainder;
}

function paxRecord(key, value) {
  const line = ` ${key}=${value}\n`;
  // 长度包含长度数字本身，所以需要迭代到稳定值。
  let length = byteLength(line) + 1;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const record = `${length}${line}`;
    const actual = byteLength(record);
    if (actual === length) return record;
    length = actual;
  }
  throw new Error(`无法生成 PAX 记录：${key}`);
}

function paxEntry({ path, linkname = '' }) {
  const records = [];
  if (path && (byteLength(path) > 100 || /[^\x20-\x7e]/.test(path))) {
    records.push(paxRecord('path', path));
  }
  if (linkname && (byteLength(linkname) > 100 || /[^\x20-\x7e]/.test(linkname))) {
    records.push(paxRecord('linkpath', linkname));
  }
  return records.join('');
}

function asciiPlaceholder(value, fallback) {
  const text = String(value || '');
  if (byteLength(text) <= 100 && /^[\x20-\x7e]*$/.test(text)) return text;
  return fallback;
}

function normalizePath(value) {
  const path = String(value || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  const segments = path.split('/').filter(segment => segment && segment !== '.');
  if (!segments.length || segments.some(segment => segment === '..')) {
    throw new Error(`无效的归档路径：${value}`);
  }
  return segments.join('/');
}

async function* tarChunks(entries) {
  let counter = 0;
  for (const entry of entries) {
    const path = normalizePath(entry.path);
    if (entry.type === 'dir') {
      const name = path.endsWith('/') ? path : `${path}/`;
      const pax = paxEntry({ path: name });
      if (pax) {
        const data = Buffer.from(pax, 'utf8');
        counter += 1;
        yield createHeader({ name: `PaxHeaders/${counter}`, typeflag: 'x', mode: 0o600, size: data.length });
        yield data;
        if (paddingLength(data.length)) yield Buffer.alloc(paddingLength(data.length));
      }
      yield createHeader({
        name: asciiPlaceholder(name, `LongDir-${counter}`),
        typeflag: '5',
        mode: 0o755,
        size: 0,
      });
      continue;
    }
    if (entry.type === 'link') {
      const linkname = normalizePath(entry.linkname || '');
      const pax = paxEntry({ path, linkname });
      if (pax) {
        const data = Buffer.from(pax, 'utf8');
        counter += 1;
        yield createHeader({ name: `PaxHeaders/${counter}`, typeflag: 'x', mode: 0o600, size: data.length });
        yield data;
        if (paddingLength(data.length)) yield Buffer.alloc(paddingLength(data.length));
      }
      yield createHeader({
        name: asciiPlaceholder(path, `LongPath-${counter}`),
        typeflag: '1',
        mode: 0o644,
        size: 0,
        linkname: asciiPlaceholder(linkname, `LongLink-${counter}`),
      });
      continue;
    }
    if (entry.type !== 'file') throw new Error(`不支持的归档条目类型：${entry.type}`);
    const size = Number(entry.size);
    if (!Number.isSafeInteger(size) || size < 0) {
      throw new Error(`归档文件大小无效：${entry.path}`);
    }
    const pax = paxEntry({ path });
    if (pax) {
      const data = Buffer.from(pax, 'utf8');
      counter += 1;
      yield createHeader({ name: `PaxHeaders/${counter}`, typeflag: 'x', mode: 0o600, size: data.length });
      yield data;
      if (paddingLength(data.length)) yield Buffer.alloc(paddingLength(data.length));
    }
    yield createHeader({
      name: asciiPlaceholder(path, `LongPath-${counter}`),
      typeflag: '0',
      mode: 0o644,
      size,
    });
    let written = 0;
    if (entry.data) {
      const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
      written = data.length;
      if (data.length) yield data;
    } else if (typeof entry.open === 'function') {
      const stream = await entry.open();
      for await (const chunk of stream) {
        const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        written += data.length;
        if (data.length) yield data;
      }
    }
    if (written !== size) {
      throw new Error(`归档文件大小不一致：${entry.path}（期望 ${size}，实际 ${written}）`);
    }
    const padding = paddingLength(size);
    if (padding) yield Buffer.alloc(padding);
  }
  yield Buffer.alloc(BLOCK_SIZE * 2);
}

function createTarStream(entries) {
  return Readable.from(tarChunks(entries), { objectMode: false });
}

module.exports = {
  BLOCK_SIZE,
  byteLength,
  createHeader,
  createTarStream,
  normalizePath,
  paddingLength,
  paxRecord,
  truncateUtf8,
};
