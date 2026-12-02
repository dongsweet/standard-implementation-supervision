'use strict';

function normalizeDuplicateName(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/\.[a-z0-9]{1,8}$/i, '')
    .replace(/\s*[（(]\d+[）)]\s*$/u, '')
    .replace(/^\s*\d{2,6}\s*[-—_：:]?\s*/u, '')
    .replace(/[《》〈〉【】\[\]（）()·•\-—_:：,，.。\/\\\s'"“”‘’]/g, '')
    .toLowerCase();
}

function groupDuplicateFiles(rows) {
  const groups = new Map();
  for (const row of rows || []) {
    const key = normalizeDuplicateName(row.name || row.original_filename);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [ ...groups.entries() ]
    .filter(([, items]) => items.length > 1)
    .map(([key, items]) => ({
      key,
      items,
      sameContent: new Set(items.map(item => item.sha256)).size === 1,
    }))
    .sort((left, right) => right.items.length - left.items.length || left.key.localeCompare(right.key, 'zh-CN'));
}

module.exports = { normalizeDuplicateName, groupDuplicateFiles };
