'use strict';

const crypto = require('node:crypto');

function internalVirtualContainerName() {
  return `内部容器-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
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
  internalVirtualContainerName,
  visibleFolderChildren,
  nearestVisibleFolder,
};
