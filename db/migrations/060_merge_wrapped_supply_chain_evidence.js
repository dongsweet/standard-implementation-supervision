'use strict';

exports.up = pgm => {
  pgm.sql(`
    WITH pairs AS (
      SELECT current.id AS first_id, following.id AS second_id,
             current.value || following.value AS combined_value,
             regexp_replace(
               lower(normalize(current.value || following.value, NFKC)),
               '[《》〈〉【】\\[\\]（）()·•\\-—_:：,，.。\\/\\\\''"“”‘’[:space:]]',
               '',
               'g'
             ) AS normalized_value
      FROM answer_evidence_descriptors current
      JOIN answer_evidence_descriptors following
        ON following.answer_id = current.answer_id
       AND following.ordinal = current.ordinal + 1
       AND following.is_active = true
      WHERE current.is_active = true
        AND current.value = '曙光云计算集团股份有限云公司'
        AND following.value = '供应链管理规范'
    ),
    updated AS (
      UPDATE answer_evidence_descriptors descriptor
      SET value = pairs.combined_value,
          normalized_value = pairs.normalized_value,
          evidence_title = pairs.normalized_value,
          normalized_title = pairs.normalized_value,
          updated_at = now()
      FROM pairs
      WHERE descriptor.id = pairs.first_id
      RETURNING descriptor.id
    )
    UPDATE answer_evidence_descriptors descriptor
    SET is_active = false, updated_at = now()
    FROM pairs
    WHERE descriptor.id = pairs.second_id
      AND EXISTS (SELECT 1 FROM updated WHERE updated.id = pairs.first_id)
  `);
};

exports.down = pgm => {
  pgm.sql(`
    WITH combined AS (
      SELECT id, answer_id, ordinal
      FROM answer_evidence_descriptors
      WHERE is_active = true
        AND value = '曙光云计算集团股份有限云公司供应链管理规范'
    )
    UPDATE answer_evidence_descriptors current
    SET value = '曙光云计算集团股份有限云公司',
        normalized_value = '曙光云计算集团股份有限云公司',
        evidence_title = '曙光云计算集团股份有限云公司',
        normalized_title = '曙光云计算集团股份有限云公司',
        updated_at = now()
    FROM combined
    WHERE current.id = combined.id
  `);
  pgm.sql(`
    UPDATE answer_evidence_descriptors following
    SET value = '供应链管理规范',
        normalized_value = '供应链管理规范',
        evidence_title = '供应链管理规范',
        normalized_title = '供应链管理规范',
        is_active = true,
        updated_at = now()
    FROM answer_evidence_descriptors current
    WHERE current.is_active = true
      AND current.value = '曙光云计算集团股份有限云公司'
      AND following.answer_id = current.answer_id
      AND following.ordinal = current.ordinal + 1
  `);
  pgm.sql(`
    INSERT INTO answer_evidence_descriptors
      (answer_id, project_id, cloud_center_id, ordinal, value, normalized_value,
       evidence_title, normalized_title, state, is_active)
    SELECT current.answer_id, current.project_id, current.cloud_center_id,
           current.ordinal + 1, '供应链管理规范', '供应链管理规范',
           '供应链管理规范', '供应链管理规范', 'unmatched', true
    FROM answer_evidence_descriptors current
    WHERE current.is_active = true
      AND current.value = '曙光云计算集团股份有限云公司'
      AND NOT EXISTS (
        SELECT 1 FROM answer_evidence_descriptors following
        WHERE following.answer_id = current.answer_id
          AND following.ordinal = current.ordinal + 1
      )
  `);
};
