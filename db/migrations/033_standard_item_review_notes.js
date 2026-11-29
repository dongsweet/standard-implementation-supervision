'use strict';

exports.up = pgm => {
  pgm.createTable('standard_item_review_notes', {
    project_id: { type: 'uuid', notNull: true, references: 'projects', onDelete: 'CASCADE' },
    standard_item_id: { type: 'uuid', notNull: true, references: 'standard_items', onDelete: 'CASCADE' },
    note: { type: 'text', notNull: true },
    updated_by: { type: 'uuid', references: 'users' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('standard_item_review_notes', 'standard_item_review_notes_pk', {
    primaryKey: [ 'project_id', 'standard_item_id' ],
  });
};

exports.down = pgm => {
  pgm.dropTable('standard_item_review_notes');
};
