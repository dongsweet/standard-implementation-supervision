'use strict';

exports.up = pgm => {
  pgm.addConstraint('evidence_aliases', 'evidence_aliases_composite_pk', {
    primaryKey: [ 'alias', 'evidence_id' ],
  });
  pgm.dropConstraint('evidence_aliases', 'evidence_aliases_pkey');
};

exports.down = pgm => {
  pgm.dropConstraint('evidence_aliases', 'evidence_aliases_composite_pk');
  pgm.sql(`
    DELETE FROM evidence_aliases duplicate
    USING evidence_aliases retained
    WHERE duplicate.alias = retained.alias
      AND duplicate.evidence_id > retained.evidence_id
  `);
  pgm.addConstraint('evidence_aliases', 'evidence_aliases_pkey', {
    primaryKey: [ 'alias' ],
  });
};
