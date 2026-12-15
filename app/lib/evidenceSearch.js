'use strict';

const MAX_SEARCH_TERMS = 10;

// 多个关键词用空白分隔，默认按 AND 处理；限制数量避免生成过深的查询条件。
function splitSearchTerms(value) {
  return String(value || '').trim().split(/[\s\u3000]+/).filter(Boolean).slice(0, MAX_SEARCH_TERMS);
}

// 兼容“和/与”两种连接词：第二个模式把连接词当作任意单字。
function searchTermPatterns(term) {
  const text = String(term || '');
  return [ `%${text}%`, `%${text.replace(/[与和]/g, '_')}%` ];
}

module.exports = {
  MAX_SEARCH_TERMS,
  searchTermPatterns,
  splitSearchTerms,
};
