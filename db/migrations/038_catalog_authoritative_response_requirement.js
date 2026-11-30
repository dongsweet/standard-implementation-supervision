'use strict';

exports.up = pgm => {
  pgm.dropConstraint('project_standard_answers', 'project_standard_answers_response_requirement_check');
  pgm.dropColumns('project_standard_answers', [ 'response_requirement_override' ]);
};

exports.down = pgm => {
  pgm.addColumns('project_standard_answers', {
    response_requirement_override: { type: 'varchar(30)' },
  });
  pgm.addConstraint('project_standard_answers', 'project_standard_answers_response_requirement_check', {
    check: "response_requirement_override IS NULL OR response_requirement_override IN ('required', 'not_required')",
  });
};
