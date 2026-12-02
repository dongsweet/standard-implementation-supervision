'use strict';

exports.up = pgm => {
  pgm.addColumn('evidence_categories', {
    is_virtual: { type: 'boolean', notNull: true, default: false },
  });
  pgm.addConstraint('evidence_categories', 'evidence_categories_virtual_not_referenceable_check', {
    check: 'is_virtual = false OR is_referenceable = false',
  });
};

exports.down = pgm => {
  pgm.dropConstraint('evidence_categories', 'evidence_categories_virtual_not_referenceable_check');
  pgm.dropColumn('evidence_categories', 'is_virtual');
};
