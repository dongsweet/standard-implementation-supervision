'use strict';

exports.up = pgm => {
  pgm.addColumns('evidence_categories', {
    parent_id: {
      type: 'uuid',
      references: 'evidence_categories',
      onDelete: 'RESTRICT',
    },
  });
  pgm.dropConstraint('evidence_categories', 'evidence_categories_project_name_unique');
  pgm.sql(`
    CREATE UNIQUE INDEX evidence_categories_project_root_name_unique
    ON evidence_categories (project_id, name)
    WHERE parent_id IS NULL
  `);
  pgm.sql(`
    CREATE UNIQUE INDEX evidence_categories_project_parent_name_unique
    ON evidence_categories (project_id, parent_id, name)
    WHERE parent_id IS NOT NULL
  `);
  pgm.addConstraint('evidence_categories', 'evidence_categories_parent_not_self_check', {
    check: 'parent_id IS NULL OR parent_id <> id',
  });
  pgm.createIndex('evidence_categories', [ 'project_id', 'parent_id', 'sort_order', 'name' ], {
    name: 'evidence_categories_project_tree_order_idx',
  });
};

exports.down = pgm => {
  pgm.dropIndex('evidence_categories', [ 'project_id', 'parent_id', 'sort_order', 'name' ], {
    name: 'evidence_categories_project_tree_order_idx',
  });
  pgm.dropConstraint('evidence_categories', 'evidence_categories_parent_not_self_check');
  pgm.sql('DROP INDEX IF EXISTS evidence_categories_project_parent_name_unique');
  pgm.sql('DROP INDEX IF EXISTS evidence_categories_project_root_name_unique');
  pgm.addConstraint('evidence_categories', 'evidence_categories_project_name_unique', {
    unique: [ 'project_id', 'name' ],
  });
  pgm.dropColumns('evidence_categories', [ 'parent_id' ]);
};
