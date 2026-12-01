'use strict';

// Temporary source of truth until branch types move into the system dictionary.
const BRANCH_TYPES = Object.freeze([
  { value: 'branch', label: '分支机构' },
  { value: 'regional_branch', label: '区域分支' },
  { value: 'subsidiary', label: '子公司' },
  { value: 'functional_department', label: '职能部门' },
  { value: 'project_office', label: '项目部' },
  { value: 'other', label: '其他' },
]);

const BRANCH_TYPE_VALUES = new Set(BRANCH_TYPES.map(item => item.value));

function normalizeBranchType(value) {
  const normalized = String(value || '').trim();
  return BRANCH_TYPE_VALUES.has(normalized) ? normalized : null;
}

function branchTypeLabel(value) {
  return BRANCH_TYPES.find(item => item.value === value)?.label || value || '-';
}

module.exports = { BRANCH_TYPES, BRANCH_TYPE_VALUES, branchTypeLabel, normalizeBranchType };
