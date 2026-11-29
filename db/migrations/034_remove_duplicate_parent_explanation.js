'use strict';

exports.up = pgm => {
  pgm.sql(`
    UPDATE project_standard_items psi
    SET content_snapshot = ''
    FROM standard_items si
    WHERE psi.standard_item_id = si.id
      AND btrim(COALESCE(si.explanation, '')) <> ''
      AND btrim(si.content) = btrim(si.explanation)
      AND EXISTS (
        SELECT 1
        FROM standard_items child
        WHERE child.standard_version_id = si.standard_version_id
          AND child.chapter_id = si.chapter_id
          AND btrim(substr(btrim(child.item_code), length(btrim(si.item_code)) + 1)) ~ '^[a-z]\\s*[)）)_]$'
      )
  `);
  pgm.sql(`
    UPDATE standard_items si
    SET content = ''
    WHERE btrim(COALESCE(si.explanation, '')) <> ''
      AND btrim(si.content) = btrim(si.explanation)
      AND EXISTS (
        SELECT 1
        FROM standard_items child
        WHERE child.standard_version_id = si.standard_version_id
          AND child.chapter_id = si.chapter_id
          AND btrim(substr(btrim(child.item_code), length(btrim(si.item_code)) + 1)) ~ '^[a-z]\\s*[)）)_]$'
      )
  `);
};

exports.down = () => {
  // The duplicate parent content is intentionally not restored.
};
