'use strict';

function dateText(value) {
  if (!value) return '';
  if (typeof value === 'string') return value.slice(0, 10);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
}

// 编辑弹窗只提交名称、原始来源和说明；未提交的字段一律沿用当前记录，
// 避免不相关的目录、周期、保密级别、日期等被表单缺省值清空。
function mergeEditableEvidenceFields(current, body = {}) {
  let description = body.description !== undefined ? body.description : current.description;
  // 编辑弹窗不展示由来源路径自动生成的“来源：...”说明（显示为空）。
  // 仅提交名称/原始来源时，不应把这条自动说明清掉。
  const autoSourceDescription = typeof current.description === 'string'
    && current.description.trim().startsWith('来源：');
  if (body.description !== undefined && autoSourceDescription
      && String(body.description || '').trim() === '') {
    description = current.description;
  }
  return {
    ...body,
    name: body.name !== undefined ? body.name : current.name,
    code: body.code !== undefined ? body.code : current.code,
    categoryId: body.categoryId !== undefined ? body.categoryId : current.category_id,
    topic: body.topic !== undefined ? body.topic : current.topic,
    period: body.period !== undefined ? body.period : current.evidence_period,
    description,
    confidentiality: body.confidentiality !== undefined ? body.confidentiality : current.confidentiality,
    effectiveFrom: body.effectiveFrom !== undefined ? body.effectiveFrom : dateText(current.effective_from),
    effectiveTo: body.effectiveTo !== undefined ? body.effectiveTo : dateText(current.effective_to),
    cloudCenterId: body.cloudCenterId !== undefined ? body.cloudCenterId : current.cloud_center_id,
  };
}

function normalizeSourcePathsInput(sourcePaths) {
  if (sourcePaths === undefined) return undefined;
  const values = Array.isArray(sourcePaths)
    ? sourcePaths
    : String(sourcePaths || '').split(/\r?\n/);
  const paths = [];
  const seen = new Set();
  for (const raw of values) {
    const item = String(raw || '').trim().replace(/\s+/g, ' ');
    if (!item) continue;
    if (item.length > 1000) {
      const error = new Error('原始来源单条路径不能超过1000个字符');
      error.code = 'INVALID_EVIDENCE_SOURCE_PATHS';
      throw error;
    }
    if (seen.has(item)) continue;
    seen.add(item);
    paths.push(item);
  }
  if (paths.length > 50) {
    const error = new Error('原始来源最多记录50处');
    error.code = 'INVALID_EVIDENCE_SOURCE_PATHS';
    throw error;
  }
  return paths;
}

module.exports = { mergeEditableEvidenceFields, normalizeSourcePathsInput, dateText };
