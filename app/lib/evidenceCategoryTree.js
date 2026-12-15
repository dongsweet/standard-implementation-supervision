'use strict';

function categoryDescendantIds(categories, categoryId) {
  if (!categoryId) return [];
  const ids = new Set([ categoryId ]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const category of categories) {
      if (category.parent_id && ids.has(category.parent_id) && !ids.has(category.id)) {
        ids.add(category.id);
        changed = true;
      }
    }
  }
  return [ ...ids ];
}

// Category codes fall into two groups:
// - meaningful chapter numbers such as "01".."11" that users recognise;
// - generated internal identifiers such as "CUSTOM-MX6XASG6",
//   "BRANCH-DIR-XJ-MX8OGFCL-1" or "SCAN-FZ-3" that carry no user value.
// Only the first group should reach the interface.
const INTERNAL_CATEGORY_CODE = /^(?:CUSTOM|BRANCH-DIR|SCAN|PHYS|TRAINING|EDU|DEPARTURE|EXT-DEVICE|UNSORTED-EVIDENCE|ORIGINAL-SOURCE-EVIDENCE-TREE)(?:-|$)/i;

function categoryCodeIsInternal(code) {
  const value = String(code || '').trim();
  if (!value) return true;
  return INTERNAL_CATEGORY_CODE.test(value);
}

function categoryDisplayCode(code) {
  return categoryCodeIsInternal(code) ? '' : String(code || '').trim();
}

function categoryDisplayTitle(category) {
  if (!category) return '';
  const code = categoryDisplayCode(category.code);
  return code ? `${code} · ${category.name}` : String(category.name || '');
}

const REFERENCE_TREE_NAME = '原始来源证据树（临时参照）';

function categoryPathIds(category) {
  if (Array.isArray(category?.path_ids)) return category.path_ids.map(String);
  return String(category?.path_ids || '').replace(/[{}]/g, '').split(',').filter(Boolean);
}

// 原始来源证据树只用于人工对照，不参与日常查找与统计。
function referenceTreeCategoryIds(categories) {
  const root = (categories || []).find(category =>
    category.name === REFERENCE_TREE_NAME || category.code === 'ORIGINAL-SOURCE-EVIDENCE-TREE');
  return root ? categoryDescendantIds(categories, root.id) : [];
}

// 分支筛选需要覆盖虚拟目录本身及其全部后代；
// 分支范围从最近的祖先分支声明继承，不能只在目录自身查找中心。
function branchCategoryIdsForCenter(categories, centerId) {
  const target = String(centerId || '').trim();
  if (!target) return [];
  const byId = new Map((categories || []).map(category => [ String(category.id), category ]));
  const ids = [];
  for (const category of categories || []) {
    const pathIds = categoryPathIds(category);
    for (let index = pathIds.length - 1; index >= 0; index -= 1) {
      const node = byId.get(pathIds[index]);
      if (!node) continue;
      const centerIds = Array.isArray(node.reference_cloud_center_ids)
        ? node.reference_cloud_center_ids.map(String)
        : (node.reference_cloud_center_id ? [ String(node.reference_cloud_center_id) ] : []);
      if (!centerIds.length) continue;
      const branch = node.reference_visibility === 'branch' || node.is_virtual;
      if (branch) {
        if (centerIds.includes(target)) ids.push(category.id);
        break;
      }
    }
  }
  return ids;
}

function categoryPathLabel(category) {
  if (!category) return '';
  const names = Array.isArray(category.path_names) && category.path_names.length
    ? category.path_names
    : [ category.name ];
  return names.join(' / ');
}

function categoryTreeRows(categories) {
  const childrenByParent = new Map();
  for (const category of categories) {
    const key = category.parent_id || null;
    if (!childrenByParent.has(key)) childrenByParent.set(key, []);
    childrenByParent.get(key).push(category);
  }
  return [ ...(childrenByParent.get(null) || []) ];
}

function categoryDescendantDepth(categories, categoryId) {
  const byParent = new Map();
  for (const category of categories) {
    if (!category.parent_id) continue;
    if (!byParent.has(category.parent_id)) byParent.set(category.parent_id, []);
    byParent.get(category.parent_id).push(category);
  }
  let maximum = 0;
  const visit = (id, depth) => {
    maximum = Math.max(maximum, depth);
    for (const child of byParent.get(id) || []) visit(child.id, depth + 1);
  };
  visit(categoryId, 0);
  return maximum;
}

function categoryMoveIsValid(categories, categoryId, parentId, rootCategoryId) {
  if (!parentId) return true;
  if (parentId === categoryId) return false;
  const parent = categories.find(category => category.id === parentId);
  if (!parent) return false;
  if ((parent.root_id || parent.id) !== rootCategoryId) return false;
  return !categoryDescendantIds(categories, categoryId).includes(parentId);
}

function categoryPathIsUsable(categories, categoryId) {
  const category = categories.find(item => item.id === categoryId);
  if (!category) return false;
  const pathIds = category.path_ids?.length ? category.path_ids : [ category.id ];
  return pathIds.every(id => categories.find(item => item.id === id)?.is_active === true);
}

module.exports = {
  branchCategoryIdsForCenter,
  categoryCodeIsInternal,
  categoryDescendantDepth,
  categoryDescendantIds,
  categoryDisplayCode,
  categoryDisplayTitle,
  categoryMoveIsValid,
  categoryPathIsUsable,
  categoryPathIds,
  categoryPathLabel,
  categoryTreeRows,
  referenceTreeCategoryIds,
};
