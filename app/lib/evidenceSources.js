'use strict';

function normalizeSourcePath(value) {
  return String(value || '')
    .replace(/\//g, '\\')
    .replace(/\\+/g, '\\')
    .replace(/^\\|\\$/g, '')
    .trim();
}

function buildDuplicateSourceIndex(rows = []) {
  const index = new Map();
  for (const row of rows) {
    const canonical = normalizeSourcePath(row.canonicalSource);
    const duplicate = normalizeSourcePath(row.duplicateSource);
    if (!canonical || !duplicate || canonical === duplicate) continue;
    if (!index.has(canonical)) index.set(canonical, new Set());
    index.get(canonical).add(duplicate);
  }
  return new Map(
    Array.from(index, ([ canonical, duplicates ]) => [
      canonical,
      Array.from(duplicates).sort((left, right) => left.localeCompare(right, 'zh-CN')),
    ]),
  );
}

function originalSourcesFor(source, duplicateIndex = new Map()) {
  const canonical = normalizeSourcePath(source);
  if (!canonical) return [];
  return [ canonical, ...(duplicateIndex.get(canonical) || []) ];
}

module.exports = {
  buildDuplicateSourceIndex,
  normalizeSourcePath,
  originalSourcesFor,
};
