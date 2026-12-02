'use strict';

exports.up = pgm => {
  pgm.addColumns('evidence_categories', {
    is_referenceable: { type: 'boolean', notNull: true, default: false },
    reference_visibility: { type: 'varchar(20)', notNull: true, default: 'public' },
    reference_cloud_center_id: { type: 'uuid', references: 'cloud_centers', onDelete: 'RESTRICT' },
    reference_package_version_id: { type: 'uuid', references: 'evidence_package_versions', onDelete: 'SET NULL' },
    reference_aliases: { type: 'jsonb', notNull: true, default: pgm.func("'[]'::jsonb") },
  });
  pgm.addConstraint('evidence_categories', 'evidence_categories_reference_visibility_check', {
    check: "reference_visibility IN ('public','branch')",
  });
  pgm.addConstraint('evidence_categories', 'evidence_categories_reference_branch_check', {
    check: "is_referenceable = false OR (reference_visibility = 'public' AND reference_cloud_center_id IS NULL) OR (reference_visibility = 'branch' AND reference_cloud_center_id IS NOT NULL)",
  });
  pgm.createIndex('evidence_categories', 'reference_package_version_id', {
    name: 'evidence_categories_reference_package_unique', unique: true,
    where: 'reference_package_version_id IS NOT NULL',
  });
  pgm.createIndex('evidence_categories', [ 'project_id', 'is_referenceable', 'reference_visibility', 'reference_cloud_center_id' ], {
    name: 'evidence_categories_reference_filter_idx',
  });
  pgm.addColumn('descriptor_evidence_links', {
    evidence_category_id: { type: 'uuid', references: 'evidence_categories', onDelete: 'RESTRICT' },
  });
  pgm.dropConstraint('descriptor_evidence_links', 'descriptor_evidence_links_single_target_check');
  pgm.addConstraint('descriptor_evidence_links', 'descriptor_evidence_links_single_target_check', {
    check: 'num_nonnulls(evidence_version_id, package_version_id, evidence_category_id) = 1',
  });
};

exports.down = pgm => {
  pgm.dropConstraint('descriptor_evidence_links', 'descriptor_evidence_links_single_target_check');
  pgm.dropColumn('descriptor_evidence_links', 'evidence_category_id');
  pgm.addConstraint('descriptor_evidence_links', 'descriptor_evidence_links_single_target_check', {
    check: 'num_nonnulls(evidence_version_id, package_version_id) = 1',
  });
  pgm.dropIndex('evidence_categories', [ 'project_id', 'is_referenceable', 'reference_visibility', 'reference_cloud_center_id' ], { name: 'evidence_categories_reference_filter_idx' });
  pgm.sql('DROP INDEX IF EXISTS evidence_categories_reference_package_unique');
  pgm.dropConstraint('evidence_categories', 'evidence_categories_reference_branch_check');
  pgm.dropConstraint('evidence_categories', 'evidence_categories_reference_visibility_check');
  pgm.dropColumns('evidence_categories', [ 'is_referenceable', 'reference_visibility', 'reference_cloud_center_id', 'reference_package_version_id', 'reference_aliases' ]);
};
