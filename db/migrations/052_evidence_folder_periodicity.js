'use strict';

exports.up = pgm => {
  pgm.addColumn('evidence_categories', {
    content_periodicity: { type: 'varchar(20)', notNull: true, default: 'none' },
  });
  pgm.addConstraint('evidence_categories', 'evidence_categories_content_periodicity_check', {
    check: "content_periodicity IN ('none','monthly','quarterly','half_yearly','yearly')",
  });
};

exports.down = pgm => {
  pgm.dropConstraint('evidence_categories', 'evidence_categories_content_periodicity_check');
  pgm.dropColumn('evidence_categories', 'content_periodicity');
};
