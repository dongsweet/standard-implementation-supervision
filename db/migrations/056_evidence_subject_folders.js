'use strict';

exports.up = pgm => {
  pgm.addColumns('evidence_categories', {
    subject_id: {
      type: 'uuid',
      references: 'evidence_subjects',
      onDelete: 'SET NULL',
    },
  });
  pgm.createIndex('evidence_categories', [ 'project_id', 'subject_id' ], {
    name: 'evidence_categories_project_subject_idx',
  });

  pgm.sql(`
    WITH target AS (
      SELECT
        s.id AS subject_id,
        s.project_id,
        s.name AS subject_name,
        c09.id AS parent_id,
        c09.is_periodic,
        (
          SELECT COALESCE(max(sort_order), 0) + 10
          FROM evidence_categories
          WHERE project_id = s.project_id AND parent_id = c09.id
        ) AS sort_order
      FROM evidence_subjects s
      JOIN evidence_categories c09
        ON c09.project_id = s.project_id AND c09.code = '09'
      WHERE s.project_id = '3703f947-1f3e-41fb-844f-217be9f06d44'
        AND s.name = '防伪标签与防拆标签照片'
    ), inserted AS (
      INSERT INTO evidence_categories
        (project_id, parent_id, subject_id, code, name, description, sort_order,
         is_active, is_periodic, is_virtual, is_referenceable,
         reference_visibility, reference_aliases, updated_at)
      SELECT project_id, parent_id, subject_id, 'SUBJ-1048', subject_name,
             '正式证据事项，原始编号 1048 仅作为来源别名。',
             sort_order, true, is_periodic, false, true, 'public',
             '["1048","防伪标签与防拆标签照片","1048-防伪标签照片&防拆标签照片"]'::jsonb,
             now()
      FROM target
      ON CONFLICT (project_id, code) DO UPDATE
      SET parent_id = EXCLUDED.parent_id,
          subject_id = EXCLUDED.subject_id,
          name = EXCLUDED.name,
          description = EXCLUDED.description,
          is_active = true,
          is_virtual = false,
          is_referenceable = true,
          reference_visibility = 'public',
          reference_aliases = EXCLUDED.reference_aliases,
          updated_at = now()
      RETURNING id, project_id, subject_id, parent_id
    )
    UPDATE evidence_subjects s
    SET category_id = c09.id,
        category = c09.name,
        updated_at = now()
    FROM inserted parent
    JOIN evidence_categories c09 ON c09.id = parent.parent_id
    WHERE s.id = parent.subject_id
  `);

  pgm.sql(`
    INSERT INTO evidence_categories
      (project_id, parent_id, subject_id, code, name, description, sort_order,
       is_active, is_periodic, is_virtual, is_referenceable,
       reference_visibility, reference_cloud_center_id, reference_cloud_center_ids,
       reference_package_version_id, reference_aliases, updated_at)
    SELECT
      c.project_id, c.id, c.subject_id, slot.code,
      '内部容器-' || slot.code,
      slot.description, slot.sort_order,
      true, c.is_periodic, true, false,
      'branch', cc.id, jsonb_build_array(cc.id),
      slot.package_version_id, '[]'::jsonb, now()
    FROM evidence_categories c
    JOIN evidence_subjects s ON s.id = c.subject_id
    CROSS JOIN (VALUES
      ('SUBJ-1048-FZ', '曙光抚州市政务云分支槽位', 10, 'BRANCH-FZ', 'f11fbc1b-7a09-4171-beef-91ebfc7c3f84'::uuid),
      ('SUBJ-1048-XJ', '新疆自治区政务云（曙光云）分支槽位', 20, 'BRANCH-XJ', 'bbd772ba-7b55-4fbb-9b20-337e0eff100a'::uuid),
      ('SUBJ-1048-TY', '统一运维中心分支槽位', 30, 'BRANCH-TY', NULL::uuid)
    ) AS slot(code, description, sort_order, center_code, package_version_id)
    JOIN project_cloud_centers pcc
      ON pcc.project_id = c.project_id
    JOIN cloud_centers cc
      ON cc.id = pcc.cloud_center_id AND cc.code = slot.center_code
    WHERE c.project_id = '3703f947-1f3e-41fb-844f-217be9f06d44'
      AND c.code = 'SUBJ-1048'
    ON CONFLICT (project_id, code) DO UPDATE
    SET parent_id = EXCLUDED.parent_id,
        subject_id = EXCLUDED.subject_id,
        is_virtual = true,
        is_referenceable = false,
        reference_visibility = 'branch',
        reference_cloud_center_id = EXCLUDED.reference_cloud_center_id,
        reference_cloud_center_ids = EXCLUDED.reference_cloud_center_ids,
        reference_package_version_id = EXCLUDED.reference_package_version_id,
        updated_at = now()
  `);
};

exports.down = pgm => {
  pgm.sql(`
    DELETE FROM evidence_categories
    WHERE project_id = '3703f947-1f3e-41fb-844f-217be9f06d44'
      AND code IN ('SUBJ-1048-FZ', 'SUBJ-1048-XJ', 'SUBJ-1048-TY', 'SUBJ-1048')
  `);
  pgm.sql(`
    UPDATE evidence_subjects s
    SET category_id = NULL, category = NULL, updated_at = now()
    WHERE s.project_id = '3703f947-1f3e-41fb-844f-217be9f06d44'
      AND s.name = '防伪标签与防拆标签照片'
  `);
  pgm.dropIndex('evidence_categories', [ 'project_id', 'subject_id' ], {
    name: 'evidence_categories_project_subject_idx',
  });
  pgm.dropColumns('evidence_categories', [ 'subject_id' ]);
};
