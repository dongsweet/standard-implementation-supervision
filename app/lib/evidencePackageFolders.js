'use strict';

function packageMemberContext(categories, categoryId) {
  if (!categoryId) return null;
  const byId = new Map((categories || []).map(category => [ category.id, category ]));
  const selected = byId.get(categoryId);
  if (!selected) return null;
  const pathIds = Array.isArray(selected.path_ids)
    ? selected.path_ids
    : String(selected.path_ids || '').replace(/[{}]/g, '').split(',').filter(Boolean);
  for (let index = pathIds.length - 1; index >= 0; index -= 1) {
    const category = byId.get(pathIds[index]);
    if (!category?.reference_package_version_id) continue;
    const prefix = pathIds.slice(index + 1)
      .map(id => byId.get(id)?.name)
      .filter(Boolean)
      .join('/');
    return {
      packageCategory: category,
      packageVersionId: category.reference_package_version_id,
      prefix,
    };
  }
  return null;
}

function memberMatchesPrefix(relativePath, prefix) {
  if (!prefix) return true;
  const normalizedPath = String(relativePath || '').replace(/\\/g, '/');
  const normalizedPrefix = String(prefix || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  return normalizedPath.startsWith(`${normalizedPrefix}/`);
}

module.exports = {
  memberMatchesPrefix,
  packageMemberContext,
};
