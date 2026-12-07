'use strict';

function parseByteRange(value, sizeBytes) {
  const size = Number(sizeBytes);
  if (!Number.isSafeInteger(size) || size <= 0) return null;
  const match = String(value || '').match(/^bytes=(\d*)-(\d*)$/);
  if (!match) return null;
  let start = match[1] === '' ? null : Number(match[1]);
  let end = match[2] === '' ? size - 1 : Number(match[2]);
  if (start === null) {
    const suffix = end;
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)
    || start < 0 || end < start || start >= size) return null;
  end = Math.min(end, size - 1);
  return { start, end, size, length: end - start + 1 };
}

module.exports = { parseByteRange };
