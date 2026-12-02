'use strict';

exports.up = pgm => {
  pgm.addColumn('answer_evidence_descriptors', {
    normalized_title: { type: 'text' },
  });
  pgm.sql(`
    UPDATE answer_evidence_descriptors
    SET normalized_title = COALESCE(evidence_title, normalized_value)
  `);
  pgm.alterColumn('answer_evidence_descriptors', 'normalized_title', { notNull: true });
};

exports.down = pgm => {
  pgm.dropColumn('answer_evidence_descriptors', 'normalized_title');
};
