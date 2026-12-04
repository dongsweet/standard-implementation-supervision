'use strict';

exports.up = pgm => {
  pgm.addColumn('evidence_materials', {
    copied_from_evidence_id: {
      type: 'uuid',
      references: 'evidence_materials(id)',
      onDelete: 'SET NULL',
    },
  });
  pgm.createIndex('evidence_materials', 'copied_from_evidence_id', {
    name: 'evidence_materials_copied_from_idx',
    where: 'copied_from_evidence_id IS NOT NULL',
  });
};

exports.down = pgm => {
  pgm.dropIndex('evidence_materials', 'copied_from_evidence_id', {
    name: 'evidence_materials_copied_from_idx',
  });
  pgm.dropColumn('evidence_materials', 'copied_from_evidence_id');
};
