'use strict';

const crypto = require('node:crypto');

function internalVirtualContainerName() {
  return `内部容器-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
}

function inheritedReferenceScope(categories, categoryId) {
  const node = (categories || []).find(item => item.id === categoryId);
  if (!node) return { visibility: 'public', cloudCenterIds: [] };
  const ids = Array.isArray(node.path_ids)
    ? node.path_ids
    : String(node.path_ids || '').replace(/[{}]/g, '').split(',').filter(Boolean);
  const byId = new Map((categories || []).map(item => [ item.id, item ]));
  const scoped = ids.map(id => byId.get(id)).filter(Boolean).reverse()
    .find(item => item.reference_visibility === 'branch'
      && Array.isArray(item.reference_cloud_center_ids)
      && item.reference_cloud_center_ids.length);
  return scoped
    ? { visibility: 'branch', cloudCenterIds: scoped.reference_cloud_center_ids }
    : { visibility: 'public', cloudCenterIds: [] };
}

function directVirtualContainers(categories, parentId = null) {
  return (categories || []).filter(item => item.is_virtual && (item.parent_id || null) === (parentId || null));
}

function visibleFolderChildren(categories, parentId = null) {
  const children = (categories || []).filter(item => (item.parent_id || null) === (parentId || null));
  const visible = [];
  for (const child of children) {
    if (child.is_virtual) visible.push(...visibleFolderChildren(categories, child.id));
    else visible.push(child);
  }
  return visible;
}

function nearestVisibleFolder(categories, category) {
  let current = category;
  while (current?.is_virtual) current = categories.find(item => item.id === current.parent_id) || null;
  return current;
}

module.exports = {
  directVirtualContainers,
  inheritedReferenceScope,
  internalVirtualContainerName,
  visibleFolderChildren,
  nearestVisibleFolder,
};
