'use strict';

exports.up = pgm => {
  pgm.addColumn('evidence_categories', {
    reference_cloud_center_ids: { type: 'jsonb', notNull: true, default: pgm.func("'[]'::jsonb") },
  });
  pgm.sql(`
    UPDATE evidence_categories
    SET reference_cloud_center_ids = jsonb_build_array(reference_cloud_center_id)
    WHERE reference_visibility = 'branch' AND reference_cloud_center_id IS NOT NULL
  `);
  pgm.createIndex('evidence_categories', 'reference_cloud_center_ids', {
    name: 'evidence_categories_reference_cloud_center_ids_gin_idx', method: 'gin',
  });
};

exports.down = pgm => {
  pgm.dropIndex('evidence_categories', 'reference_cloud_center_ids', { name: 'evidence_categories_reference_cloud_center_ids_gin_idx' });
  pgm.dropColumn('evidence_categories', 'reference_cloud_center_ids');
};
