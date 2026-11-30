'use strict';

exports.up = pgm => {
  pgm.addColumns('standard_items', {
    response_requirement: { type: 'varchar(30)', notNull: true, default: 'required' },
    response_requirement_source: { type: 'varchar(20)', notNull: true, default: 'auto' },
  });
  pgm.addColumns('project_standard_items', {
    response_requirement_snapshot: { type: 'varchar(30)', notNull: true, default: 'required' },
  });
  pgm.addColumns('project_standard_answers', {
    response_requirement_override: { type: 'varchar(30)' },
  });
  pgm.addConstraint('standard_items', 'standard_items_response_requirement_check', {
    check: "response_requirement IN ('required', 'not_required')",
  });
  pgm.addConstraint('standard_items', 'standard_items_response_requirement_source_check', {
    check: "response_requirement_source IN ('auto', 'manual')",
  });
  pgm.addConstraint('project_standard_items', 'project_standard_items_response_requirement_check', {
    check: "response_requirement_snapshot IN ('required', 'not_required')",
  });
  pgm.addConstraint('project_standard_answers', 'project_standard_answers_response_requirement_check', {
    check: "response_requirement_override IS NULL OR response_requirement_override IN ('required', 'not_required')",
  });

  // A parent guide such as "云服务商应：" is not an answerable requirement when
  // it has child clauses and no structured assignment placeholders.
  pgm.sql(`
    UPDATE standard_items parent
    SET response_requirement = 'not_required',
        response_requirement_source = 'auto'
    WHERE btrim(COALESCE(parent.explanation, '')) <> ''
      AND btrim(COALESCE(parent.content, '')) = ''
      AND NOT (COALESCE(parent.explanation, '') || E'\\n' || COALESCE(parent.content, '')) ~ '[\\[【][[:space:]]*[赋賦]值'
      AND EXISTS (
        SELECT 1
        FROM standard_items child
        WHERE child.standard_version_id = parent.standard_version_id
          AND child.chapter_id = parent.chapter_id
          AND btrim(substr(btrim(child.item_code), length(btrim(parent.item_code)) + 1)) ~ '^[a-z]\\s*[)）)_]$'
      )
  `);
  pgm.sql(`
    UPDATE project_standard_items psi
    SET response_requirement_snapshot = si.response_requirement
    FROM standard_items si
    WHERE si.id = psi.standard_item_id
  `);
};

exports.down = pgm => {
  pgm.dropConstraint('project_standard_answers', 'project_standard_answers_response_requirement_check');
  pgm.dropConstraint('project_standard_items', 'project_standard_items_response_requirement_check');
  pgm.dropConstraint('standard_items', 'standard_items_response_requirement_source_check');
  pgm.dropConstraint('standard_items', 'standard_items_response_requirement_check');
  pgm.dropColumns('project_standard_answers', [ 'response_requirement_override' ]);
  pgm.dropColumns('project_standard_items', [ 'response_requirement_snapshot' ]);
  pgm.dropColumns('standard_items', [ 'response_requirement_source', 'response_requirement' ]);
};
