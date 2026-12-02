'use strict';

exports.up = pgm => {
  pgm.addColumns('evidence_materials', {
    import_source_paths: {
      type: 'jsonb',
      notNull: true,
      default: pgm.func("'[]'::jsonb"),
    },
    import_staged_path: { type: 'text' },
  });
  pgm.createIndex('evidence_materials', 'import_source_paths', {
    name: 'evidence_materials_import_sources_gin_idx',
    method: 'gin',
  });
};

exports.down = pgm => {
  pgm.dropIndex('evidence_materials', 'evidence_materials_import_sources_gin_idx');
  pgm.dropColumns('evidence_materials', [ 'import_source_paths', 'import_staged_path' ]);
};
