'use strict';

exports.up = pgm => {
  pgm.createTable('evidence_subjects', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    project_id: { type: 'uuid', notNull: true, references: 'projects', onDelete: 'CASCADE' },
    name: { type: 'varchar(500)', notNull: true },
    normalized_name: { type: 'text', notNull: true },
    category_id: { type: 'uuid', references: 'evidence_categories', onDelete: 'SET NULL' },
    category: { type: 'varchar(200)' },
    description: { type: 'text' },
    source_identifiers: { type: 'jsonb', notNull: true, default: pgm.func("'[]'::jsonb") },
    metadata: { type: 'jsonb', notNull: true, default: pgm.func("'{}'::jsonb") },
    created_by: { type: 'uuid', references: 'users', onDelete: 'SET NULL' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('evidence_subjects', 'evidence_subjects_project_name_unique', {
    unique: [ 'project_id', 'normalized_name' ],
  });

  pgm.createTable('evidence_packages', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    subject_id: { type: 'uuid', notNull: true, references: 'evidence_subjects', onDelete: 'CASCADE' },
    project_id: { type: 'uuid', notNull: true, references: 'projects', onDelete: 'CASCADE' },
    cloud_center_id: { type: 'uuid', notNull: true, references: 'cloud_centers', onDelete: 'RESTRICT' },
    state: { type: 'varchar(30)', notNull: true, default: 'missing' },
    notes: { type: 'text' },
    metadata: { type: 'jsonb', notNull: true, default: pgm.func("'{}'::jsonb") },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('evidence_packages', 'evidence_packages_subject_branch_unique', {
    unique: [ 'subject_id', 'cloud_center_id' ],
  });
  pgm.addConstraint('evidence_packages', 'evidence_packages_state_check', {
    check: "state IN ('ready','missing','superseded')",
  });

  pgm.createTable('evidence_package_versions', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    package_id: { type: 'uuid', notNull: true, references: 'evidence_packages', onDelete: 'CASCADE' },
    version_no: { type: 'integer', notNull: true },
    name: { type: 'varchar(500)', notNull: true },
    package_kind: { type: 'varchar(30)', notNull: true },
    tree_sha256: { type: 'varchar(64)', notNull: true },
    file_count: { type: 'integer', notNull: true },
    total_bytes: { type: 'bigint', notNull: true },
    archive_storage_driver: { type: 'varchar(30)' },
    archive_storage_bucket: { type: 'varchar(200)' },
    archive_storage_key: { type: 'text' },
    archive_sha256: { type: 'varchar(64)' },
    archive_size_bytes: { type: 'bigint' },
    first_seen_path: { type: 'text', notNull: true },
    is_current: { type: 'boolean', notNull: true, default: false },
    status: { type: 'varchar(30)', notNull: true, default: 'current' },
    metadata: { type: 'jsonb', notNull: true, default: pgm.func("'{}'::jsonb") },
    created_by: { type: 'uuid', references: 'users', onDelete: 'SET NULL' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('evidence_package_versions', 'evidence_package_versions_package_version_unique', {
    unique: [ 'package_id', 'version_no' ],
  });
  pgm.addConstraint('evidence_package_versions', 'evidence_package_versions_kind_check', {
    check: "package_kind IN ('folder_package','archive_package')",
  });
  pgm.addConstraint('evidence_package_versions', 'evidence_package_versions_status_check', {
    check: "status IN ('current','superseded')",
  });
  pgm.sql(`
    CREATE UNIQUE INDEX evidence_package_versions_one_current_idx
    ON evidence_package_versions(package_id)
    WHERE is_current
  `);

  pgm.createTable('evidence_package_sources', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    package_version_id: {
      type: 'uuid', notNull: true, references: 'evidence_package_versions', onDelete: 'CASCADE',
    },
    source_path: { type: 'text', notNull: true },
    is_first_seen: { type: 'boolean', notNull: true, default: false },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('evidence_package_sources', 'evidence_package_sources_version_path_unique', {
    unique: [ 'package_version_id', 'source_path' ],
  });

  pgm.createTable('evidence_package_members', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    package_version_id: {
      type: 'uuid', notNull: true, references: 'evidence_package_versions', onDelete: 'CASCADE',
    },
    ordinal: { type: 'integer', notNull: true },
    relative_path: { type: 'text', notNull: true },
    blob_id: { type: 'uuid', notNull: true, references: 'evidence_blobs', onDelete: 'RESTRICT' },
    source_evidence_id: { type: 'uuid', references: 'evidence_materials', onDelete: 'SET NULL' },
    size_bytes: { type: 'bigint', notNull: true },
    sha256: { type: 'varchar(64)', notNull: true },
    source_path: { type: 'text', notNull: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('evidence_package_members', 'evidence_package_members_path_unique', {
    unique: [ 'package_version_id', 'relative_path' ],
  });
  pgm.createIndex('evidence_package_members', [ 'package_version_id', 'ordinal' ]);

  pgm.createTable('evidence_package_aliases', {
    alias: { type: 'text', notNull: true },
    package_id: { type: 'uuid', notNull: true, references: 'evidence_packages', onDelete: 'CASCADE' },
    alias_kind: { type: 'varchar(30)', notNull: true },
  });
  pgm.addConstraint('evidence_package_aliases', 'evidence_package_aliases_pkey', {
    primaryKey: [ 'alias', 'package_id' ],
  });
  pgm.createIndex('evidence_package_aliases', 'package_id');

  pgm.alterColumn('descriptor_evidence_links', 'evidence_id', { notNull: false });
  pgm.alterColumn('descriptor_evidence_links', 'evidence_version_id', { notNull: false });
  pgm.addColumn('descriptor_evidence_links', {
    package_version_id: {
      type: 'uuid', references: 'evidence_package_versions', onDelete: 'CASCADE',
    },
  });
  pgm.addConstraint('descriptor_evidence_links', 'descriptor_evidence_links_single_target_check', {
    check: 'num_nonnulls(evidence_version_id, package_version_id) = 1',
  });
};

exports.down = pgm => {
  pgm.dropConstraint('descriptor_evidence_links', 'descriptor_evidence_links_single_target_check');
  pgm.dropColumn('descriptor_evidence_links', 'package_version_id');
  pgm.alterColumn('descriptor_evidence_links', 'evidence_version_id', { notNull: true });
  pgm.alterColumn('descriptor_evidence_links', 'evidence_id', { notNull: true });
  pgm.dropTable('evidence_package_aliases');
  pgm.dropTable('evidence_package_members');
  pgm.dropTable('evidence_package_sources');
  pgm.sql('DROP INDEX IF EXISTS evidence_package_versions_one_current_idx');
  pgm.dropTable('evidence_package_versions');
  pgm.dropTable('evidence_packages');
  pgm.dropTable('evidence_subjects');
};
