'use strict';

exports.up = pgm => {
  pgm.createTable('descriptor_evidence_rules', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    project_id: { type: 'uuid', notNull: true, references: 'projects', onDelete: 'CASCADE' },
    cloud_center_id: { type: 'uuid', references: 'cloud_centers', onDelete: 'CASCADE' },
    normalized_value: { type: 'text', notNull: true },
    evidence_id: { type: 'uuid', references: 'evidence_materials', onDelete: 'RESTRICT' },
    evidence_version_id: { type: 'uuid', references: 'evidence_versions', onDelete: 'RESTRICT' },
    package_version_id: { type: 'uuid', references: 'evidence_package_versions', onDelete: 'RESTRICT' },
    evidence_category_id: { type: 'uuid', references: 'evidence_categories', onDelete: 'RESTRICT' },
    match_method: { type: 'varchar(30)', notNull: true, default: 'manual' },
    created_by: { type: 'uuid', references: 'users', onDelete: 'SET NULL' },
    updated_by: { type: 'uuid', references: 'users', onDelete: 'SET NULL' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('descriptor_evidence_rules', 'descriptor_evidence_rules_target_check', {
    check: 'num_nonnulls(evidence_version_id, package_version_id, evidence_category_id) = 1',
  });
  pgm.createIndex('descriptor_evidence_rules', [ 'project_id', 'normalized_value' ]);
  pgm.sql(`CREATE UNIQUE INDEX descriptor_evidence_rules_scope_unique
    ON descriptor_evidence_rules (project_id, normalized_value, COALESCE(cloud_center_id, '00000000-0000-0000-0000-000000000000'::uuid))`);
  pgm.createTable('descriptor_evidence_rule_exclusions', {
    descriptor_id: { type: 'uuid', primaryKey: true, references: 'answer_evidence_descriptors', onDelete: 'CASCADE' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.sql(`
    WITH linked AS (
      SELECT d.project_id, d.normalized_value, d.cloud_center_id,
             (min(l.evidence_id::text) FILTER (WHERE l.evidence_version_id IS NOT NULL))::uuid AS evidence_id,
             (min(l.evidence_version_id::text) FILTER (WHERE l.evidence_version_id IS NOT NULL))::uuid AS evidence_version_id,
             (min(l.package_version_id::text) FILTER (WHERE l.package_version_id IS NOT NULL))::uuid AS package_version_id,
             (min(l.evidence_category_id::text) FILTER (WHERE l.evidence_category_id IS NOT NULL))::uuid AS evidence_category_id,
             count(DISTINCT concat_ws(':', l.evidence_version_id, l.package_version_id, l.evidence_category_id)) AS target_count
      FROM answer_evidence_descriptors d
      JOIN descriptor_evidence_links l ON l.descriptor_id = d.id
      WHERE d.is_active = true
      GROUP BY d.project_id, d.normalized_value, d.cloud_center_id
      HAVING count(DISTINCT concat_ws(':', l.evidence_version_id, l.package_version_id, l.evidence_category_id)) = 1
    )
    INSERT INTO descriptor_evidence_rules
      (project_id, cloud_center_id, normalized_value, evidence_id, evidence_version_id, package_version_id, evidence_category_id, match_method)
    SELECT project_id, cloud_center_id, normalized_value, evidence_id, evidence_version_id, package_version_id, evidence_category_id, 'migration'
    FROM linked
    ON CONFLICT DO NOTHING;
    DELETE FROM descriptor_evidence_links l
    USING answer_evidence_descriptors d, descriptor_evidence_rules r
    WHERE l.descriptor_id = d.id AND r.project_id = d.project_id
      AND r.normalized_value = d.normalized_value
      AND r.cloud_center_id IS NOT DISTINCT FROM d.cloud_center_id
      AND r.evidence_version_id IS NOT DISTINCT FROM l.evidence_version_id
      AND r.package_version_id IS NOT DISTINCT FROM l.package_version_id
      AND r.evidence_category_id IS NOT DISTINCT FROM l.evidence_category_id;
    UPDATE answer_evidence_descriptors d SET state = 'linked', updated_at = now()
    WHERE EXISTS (SELECT 1 FROM descriptor_evidence_rules r
      WHERE r.project_id = d.project_id AND r.normalized_value = d.normalized_value
        AND r.cloud_center_id IS NOT DISTINCT FROM d.cloud_center_id);
  `);
};

exports.down = pgm => {
  pgm.dropTable('descriptor_evidence_rule_exclusions');
  pgm.dropTable('descriptor_evidence_rules');
};
