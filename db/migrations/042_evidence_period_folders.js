'use strict';

exports.up = pgm => {
  pgm.addColumns('evidence_materials', {
    evidence_period: {
      type: 'varchar(20)',
      notNull: true,
      default: 'baseline',
    },
  });
  pgm.addConstraint('evidence_materials', 'evidence_materials_period_check', {
    check: "evidence_period = 'baseline' OR evidence_period ~ '^20[0-9]{2}(-(0[1-9]|1[0-2]|Q[1-4]))?$'",
  });
  pgm.createIndex('evidence_materials', [ 'project_id', 'category_id', 'evidence_period' ], {
    name: 'evidence_materials_period_folder_idx',
  });
};

exports.down = pgm => {
  pgm.dropIndex('evidence_materials', [ 'project_id', 'category_id', 'evidence_period' ], {
    name: 'evidence_materials_period_folder_idx',
  });
  pgm.dropConstraint('evidence_materials', 'evidence_materials_period_check');
  pgm.dropColumns('evidence_materials', [ 'evidence_period' ]);
};
