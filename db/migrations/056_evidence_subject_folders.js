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
};

exports.down = pgm => {
  pgm.dropIndex('evidence_categories', [ 'project_id', 'subject_id' ], {
    name: 'evidence_categories_project_subject_idx',
  });
  pgm.dropColumns('evidence_categories', [ 'subject_id' ]);
};
