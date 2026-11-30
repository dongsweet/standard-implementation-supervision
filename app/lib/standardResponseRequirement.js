'use strict';

async function applyResponseRequirementRules(client, versionId) {
  await client.query(`
    UPDATE standard_items parent
    SET response_requirement = 'not_required',
        response_requirement_source = 'auto'
    WHERE parent.standard_version_id = $1
      AND parent.response_requirement_source = 'auto'
      AND btrim(COALESCE(parent.explanation, '')) <> ''
      AND btrim(COALESCE(parent.content, '')) = ''
      AND NOT (COALESCE(parent.explanation, '') || E'\\n' || COALESCE(parent.content, '')) ~ '[\\[【][[:space:]]*[赋賦]值'
      AND EXISTS (
        SELECT 1
        FROM standard_items child
        WHERE child.standard_version_id = parent.standard_version_id
          AND child.chapter_id = parent.chapter_id
          AND btrim(substr(btrim(child.item_code), length(btrim(parent.item_code)) + 1)) ~ '^[a-z]\\s*[)）)_]$'
      )
  `, [ versionId ]);
  await client.query(`
    UPDATE standard_items parent
    SET response_requirement = 'required',
        response_requirement_source = 'auto'
    WHERE parent.standard_version_id = $1
      AND parent.response_requirement_source = 'auto'
      AND (
        btrim(COALESCE(parent.explanation, '')) = ''
        OR btrim(COALESCE(parent.content, '')) <> ''
        OR (COALESCE(parent.explanation, '') || E'\\n' || COALESCE(parent.content, '')) ~ '[\\[【][[:space:]]*[赋賦]值'
        OR NOT EXISTS (
          SELECT 1
          FROM standard_items child
          WHERE child.standard_version_id = parent.standard_version_id
            AND child.chapter_id = parent.chapter_id
            AND btrim(substr(btrim(child.item_code), length(btrim(parent.item_code)) + 1)) ~ '^[a-z]\\s*[)）)_]$'
        )
      )
  `, [ versionId ]);
}

module.exports = { applyResponseRequirementRules };
