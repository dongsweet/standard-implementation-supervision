'use strict';

exports.up = pgm => {
  pgm.dropColumns('project_standard_answers', [ 'expected_evidence' ]);
};

exports.down = pgm => {
  pgm.addColumns('project_standard_answers', {
    expected_evidence: { type: 'text' },
  });
};
