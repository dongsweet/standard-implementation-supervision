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

function visibleFolderChildren(categories, parentId = null) {
  return (categories || []).filter(item => (item.parent_id || null) === (parentId || null));
}

module.exports = {
  inheritedReferenceScope,
  internalVirtualContainerName,
  visibleFolderChildren,
};
