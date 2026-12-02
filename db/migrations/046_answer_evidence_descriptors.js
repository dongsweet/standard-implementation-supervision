'use strict';

exports.up = pgm => {
  pgm.createTable('answer_evidence_descriptors', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    answer_id: {
      type: 'uuid',
      notNull: true,
      references: 'project_standard_answers',
      onDelete: 'CASCADE',
    },
    project_id: { type: 'uuid', notNull: true, references: 'projects', onDelete: 'CASCADE' },
    cloud_center_id: { type: 'uuid', references: 'cloud_centers', onDelete: 'CASCADE' },
    ordinal: { type: 'integer', notNull: true },
    value: { type: 'text', notNull: true },
    normalized_value: { type: 'text', notNull: true },
    evidence_code: { type: 'varchar(100)' },
    evidence_title: { type: 'text', notNull: true },
    state: {
      type: 'varchar(30)',
      notNull: true,
      default: 'unmatched',
      check: "state IN ('unmatched','suggested','linked','ignored')",
    },
    is_active: { type: 'boolean', notNull: true, default: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint(
    'answer_evidence_descriptors',
    'answer_evidence_descriptors_answer_ordinal_unique',
    'UNIQUE (answer_id, ordinal)',
  );
  pgm.createIndex('answer_evidence_descriptors', [ 'answer_id', 'is_active' ]);
  pgm.createIndex('answer_evidence_descriptors', 'normalized_value');

  pgm.createTable('descriptor_evidence_links', {
    descriptor_id: {
      type: 'uuid',
      primaryKey: true,
      references: 'answer_evidence_descriptors',
      onDelete: 'CASCADE',
    },
    evidence_id: {
      type: 'uuid',
      notNull: true,
      references: 'evidence_materials',
      onDelete: 'CASCADE',
    },
    evidence_version_id: {
      type: 'uuid',
      notNull: true,
      references: 'evidence_versions',
      onDelete: 'RESTRICT',
    },
    match_method: { type: 'varchar(30)', notNull: true },
    match_score: { type: 'numeric(5,4)' },
    confirmed_by: { type: 'uuid', references: 'users' },
    confirmed_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.createIndex('descriptor_evidence_links', 'evidence_id');

  pgm.createTable('evidence_aliases', {
    alias: { type: 'text', notNull: true, primaryKey: true },
    evidence_id: {
      type: 'uuid',
      notNull: true,
      references: 'evidence_materials',
      onDelete: 'CASCADE',
    },
    alias_kind: { type: 'varchar(30)', notNull: true },
  });
  pgm.createIndex('evidence_aliases', 'evidence_id');
};

exports.down = pgm => {
  pgm.dropTable('evidence_aliases');
  pgm.dropTable('descriptor_evidence_links');
  pgm.dropTable('answer_evidence_descriptors');
};
