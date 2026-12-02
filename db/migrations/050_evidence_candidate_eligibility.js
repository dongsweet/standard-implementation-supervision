'use strict';

exports.up = pgm => {
  pgm.addColumn('evidence_materials', {
    candidate_eligible: { type: 'boolean', notNull: true, default: true },
  });
  pgm.createIndex('evidence_materials', [ 'project_id', 'evidence_kind' ], {
    name: 'evidence_materials_candidate_eligible_idx',
    where: 'candidate_eligible = true',
  });
  pgm.sql(`
    UPDATE evidence_materials e
    SET candidate_eligible = false,
        metadata = metadata || '{"systemType":"package_member"}'::jsonb
    WHERE e.id IN (
      SELECT DISTINCT source_evidence_id
      FROM evidence_package_members
      WHERE source_evidence_id IS NOT NULL
    )
  `);
};

exports.down = pgm => {
  pgm.dropIndex('evidence_materials', [ 'project_id', 'evidence_kind' ], {
    name: 'evidence_materials_candidate_eligible_idx',
  });
  pgm.dropColumn('evidence_materials', 'candidate_eligible');
};
