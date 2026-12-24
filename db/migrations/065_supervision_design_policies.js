'use strict';

exports.up = pgm => {
  pgm.createTable('project_item_supervision_policies', {
    project_id: { type: 'uuid', notNull: true, references: 'projects', onDelete: 'CASCADE' },
    standard_item_id: { type: 'uuid', notNull: true, references: 'standard_items', onDelete: 'CASCADE' },
    supervision_mode: { type: 'varchar(32)', notNull: true, default: 'required' },
    exemption_reason: { type: 'text' },
    confirmed_at: { type: 'timestamptz' },
    updated_by: { type: 'uuid', references: 'users' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('project_item_supervision_policies', 'project_item_supervision_policies_pk', {
    primaryKey: [ 'project_id', 'standard_item_id' ],
  });
  pgm.addConstraint('project_item_supervision_policies', 'project_item_supervision_policies_mode_check', {
    check: `supervision_mode IN ('required', 'exempt', 'deferred')`,
  });
  pgm.createIndex('project_item_supervision_policies', [ 'project_id', 'supervision_mode' ], {
    name: 'project_item_supervision_policies_project_mode_idx',
  });
};

exports.down = pgm => {
  pgm.dropTable('project_item_supervision_policies');
};
