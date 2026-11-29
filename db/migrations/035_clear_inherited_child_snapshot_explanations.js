'use strict';

exports.up = pgm => {
  pgm.sql(`
    UPDATE project_standard_items psi
    SET explanation_snapshot = ''
    FROM standard_items si
    WHERE psi.standard_item_id = si.id
      AND btrim(COALESCE(si.explanation, '')) = ''
      AND btrim(COALESCE(psi.explanation_snapshot, '')) <> ''
      AND EXISTS (
        SELECT 1
        FROM standard_items parent
        WHERE parent.standard_version_id = si.standard_version_id
          AND parent.chapter_id = si.chapter_id
          AND btrim(COALESCE(parent.explanation, '')) <> ''
          AND btrim(parent.explanation) = btrim(psi.explanation_snapshot)
          AND btrim(substr(btrim(si.item_code), length(btrim(parent.item_code)) + 1)) ~ '^[a-z]\\s*[)）)_]$'
      )
  `);
};

exports.down = () => {
  // The inherited parent explanation is intentionally not restored.
};
