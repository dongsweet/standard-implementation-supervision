'use strict';

function normalizePathIds(category) {
  return (category.path_ids || category.pathIds || [ category.id ]).map(String);
}

function branchLabel(category, centers = []) {
  if (!category.is_virtual) return category.name;
  const centerId = category.reference_cloud_center_id
    || (Array.isArray(category.reference_cloud_center_ids) ? category.reference_cloud_center_ids[0] : null);
  const center = centers.find(item => item.id === centerId);
  const branch = center?.short_name || center?.name;
  return branch ? `分支：${branch}` : '<虚拟目录>';
}

function categoryPathLabel(category, byId, centers = []) {
  return normalizePathIds(category)
    .map(id => byId.get(id)).filter(Boolean)
    .map(item => item.is_virtual ? branchLabel(item, centers) : item.name)
    .join(' / ');
}

function activeTree(categories) {
  const byId = new Map(categories.map(category => [ category.id, category ]));
  const active = categories.filter(category =>
    category.is_active
    && normalizePathIds(category).slice(0, -1).every(id => byId.get(id)?.is_active));
  return { byId, active };
}

function moveEvidenceTargets(categories) {
  return activeTree(categories).active;
}

function moveFolderTargets(categories, folder) {
  if (!folder) return [];
  const byId = new Map(categories.map(category => [ category.id, category ]));
  const forbidden = new Set([ folder.id ]);
  const visit = parentId => {
    for (const child of categories.filter(category => category.parent_id === parentId)) {
      forbidden.add(child.id);
      visit(child.id);
    }
  };
  visit(folder.id);
  return categories.filter(category =>
    !forbidden.has(category.id)
    && category.is_active
    && normalizePathIds(category).includes(folder.rootId)
    && normalizePathIds(category).slice(0, -1).every(id => byId.get(id)?.is_active));
}

module.exports = {
  activeTree,
  branchLabel,
  categoryPathLabel,
  moveEvidenceTargets,
  moveFolderTargets,
  normalizePathIds,
};
