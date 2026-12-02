'use strict';

const IGNORED_EVIDENCE_VALUES = new Set([
  '0',
  '无',
  '暂无',
  '不适用',
  '不存在该情况',
  '-',
  '—',
  '/',
]);

function normalizeDescriptorValue(value) {
  return String(value || '')
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/[《》〈〉【】\[\]（）()·•\-—_:：,，.。\/\\'"“”‘’\s]/g, '');
}

function splitDescriptorValues(value) {
  const text = String(value || '').replace(/\r\n?/g, '\n').trim();
  if (!text) return [];
  const values = [];
  const lines = text.split(/\n|；|;/).map(item => item.trim()).filter(Boolean);
  for (const line of lines) {
    if (/^(?:制度文件目录|制度文档目录|系统开发根目录|代码审查)\s*[:：]?$/.test(line)) continue;
    if (line.endsWith('：') || line.endsWith(':')) continue;
    if (IGNORED_EVIDENCE_VALUES.has(line)) continue;
    const bracketMatches = line.match(/《[^》]{2,}》/g) || [];
    if (bracketMatches.length > 1) {
      values.push(...bracketMatches);
    } else {
      for (const part of line.split(/(?=《[^》]{2,}》)/).map(item => item.trim()).filter(Boolean)) {
        if (IGNORED_EVIDENCE_VALUES.has(part) || part.endsWith('：') || part.endsWith(':')) continue;
        values.push(part);
      }
    }
  }
  return [ ...new Map(values.map(value => [ normalizeDescriptorValue(value), value ])).entries() ]
    .map(([ normalized, original ]) => ({ value: original, normalized }))
    .filter(item => item.normalized);
}

function parseDescriptorValue(value) {
  const original = String(value || '').trim().replace(/^《|》$/g, '').trim();
  const codeMatch = original.match(/^([A-Z]{0,3}\d{2,6})(?=\D|$)/i);
  return {
    value: String(value || '').trim(),
    normalizedValue: normalizeDescriptorValue(value),
    normalizedTitle: normalizeDescriptorValue(
      original.replace(/^[A-Z]{0,3}\d{2,6}\s*[-—:]?\s*/i, ''),
    ),
    evidenceCode: codeMatch ? codeMatch[1].toLowerCase() : null,
    evidenceTitle: normalizeDescriptorValue(original.replace(/^[A-Z]{0,3}\d{2,6}\s*[-—:]?\s*/i, '')),
  };
}

function evidenceAliases({ name, originalFilename, sourcePaths = [] }) {
  const aliases = new Set();
  const add = value => {
    const raw = String(value || '').replace(/\\/g, '/').split('/').pop();
    const withoutExtension = raw.replace(/\.[a-z0-9]{1,8}$/i, '');
    for (const candidate of [ raw, withoutExtension ]) {
      const normalized = normalizeDescriptorValue(candidate);
      if (normalized.length >= 2) aliases.add(normalized);
    }
  };
  add(name);
  add(originalFilename);
  for (const sourcePath of sourcePaths) {
    add(sourcePath);
  }
  return [ ...aliases ];
}

module.exports = {
  evidenceAliases,
  normalizeDescriptorValue,
  parseDescriptorValue,
  splitDescriptorValues,
};
