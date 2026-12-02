'use strict';

exports.up = pgm => {
  pgm.addColumns('evidence_categories', {
    is_periodic: {
      type: 'boolean',
      notNull: true,
      default: false,
    },
  });
  pgm.sql(`
    UPDATE evidence_categories
    SET is_periodic = true
    WHERE code IN ('03', '04', '05', '06', '08')
  `);
  pgm.createIndex('evidence_categories', [ 'project_id', 'is_periodic', 'sort_order' ], {
    name: 'evidence_categories_project_periodic_idx',
  });
};

exports.down = pgm => {
  pgm.dropIndex('evidence_categories', [ 'project_id', 'is_periodic', 'sort_order' ], {
    name: 'evidence_categories_project_periodic_idx',
  });
  pgm.dropColumns('evidence_categories', [ 'is_periodic' ]);
};
