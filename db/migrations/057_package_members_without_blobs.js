'use strict';

exports.up = pgm => {
  pgm.alterColumn('evidence_package_members', 'blob_id', { notNull: false });
};

exports.down = pgm => {
  pgm.sql('DELETE FROM evidence_package_members WHERE blob_id IS NULL');
  pgm.alterColumn('evidence_package_members', 'blob_id', { notNull: true });
};
