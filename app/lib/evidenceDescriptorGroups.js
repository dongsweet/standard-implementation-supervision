'use strict';

function descriptorLinkInfo(descriptor) {
  if (!descriptor.evidence_id && !descriptor.evidence_category_id && !descriptor.package_version_id) {
    return null;
  }
  return {
    descriptorId: descriptor.id,
    answerId: descriptor.answer_id || null,
    evidence_id: descriptor.evidence_id || null,
    evidence_name: descriptor.evidence_name || null,
    evidence_status: descriptor.evidence_status || null,
    evidence_kind: descriptor.evidence_kind || null,
    original_filename: descriptor.original_filename || null,
    topic: descriptor.topic || null,
    evidence_category_id: descriptor.evidence_category_id || null,
    folder_name: descriptor.folder_name || null,
    package_version_id: descriptor.package_version_id || null,
    package_name: descriptor.package_name || null,
  };
}

function groupChapterDescriptors(descriptors) {
  const groupsByKey = new Map();
  for (const descriptor of Array.isArray(descriptors) ? descriptors : []) {
    const key = [
      descriptor.cloud_center_id || '',
      descriptor.normalized_value || descriptor.normalized_title || descriptor.value || '',
    ].join('|');
    let group = groupsByKey.get(key);
    if (!group) {
      group = {
        key,
        descriptorId: descriptor.id,
        answerId: descriptor.answer_id || null,
        chapterId: descriptor.chapter_id || null,
        value: descriptor.value || '',
        normalizedValue: descriptor.normalized_value || '',
        count: 0,
        descriptorIds: [],
        standardItems: [],
        standardItemKeys: new Set(),
        linkedCount: 0,
        link: null,
      };
      groupsByKey.set(key, group);
    }
    group.count += 1;
    group.descriptorIds.push(descriptor.id);
    const itemKey = [
      descriptor.standard_number_snapshot || '',
      descriptor.item_code_snapshot || '',
    ].join('|');
    if (!group.standardItemKeys.has(itemKey)) {
      group.standardItemKeys.add(itemKey);
      group.standardItems.push({
        standard_number: descriptor.standard_number_snapshot || '',
        item_code: descriptor.item_code_snapshot || '',
      });
    }
    const link = descriptorLinkInfo(descriptor);
    if (link) {
      group.linkedCount += 1;
      if (!group.link) group.link = link;
    }
  }
  return [ ...groupsByKey.values() ].map(group => {
    const standardItemCount = group.standardItems.length;
    return {
      key: group.key,
      descriptorId: group.descriptorId,
      answerId: group.answerId,
      chapterId: group.chapterId,
      value: group.value,
      normalizedValue: group.normalizedValue,
      count: group.count,
      descriptorIds: group.descriptorIds,
      standardItems: group.standardItems.slice(0, 12),
      standardItemCount,
      linkedCount: group.linkedCount,
      linked: group.linkedCount > 0,
      fullyLinked: group.linkedCount === group.count,
      link: group.link,
    };
  });
}

module.exports = { descriptorLinkInfo, groupChapterDescriptors };
