'use strict';

exports.up = pgm => {
  pgm.createTable('evidence_blobs', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    sha256: { type: 'char(64)', notNull: true, unique: true },
    size_bytes: { type: 'bigint', notNull: true },
    mime_type: { type: 'varchar(255)', notNull: true },
    storage_driver: { type: 'varchar(30)', notNull: true, default: 'local' },
    storage_bucket: { type: 'varchar(255)' },
    storage_key: { type: 'text', notNull: true, unique: true },
    scan_status: { type: 'varchar(30)', notNull: true, default: 'not_scanned' },
    scan_message: { type: 'text' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    deleted_at: { type: 'timestamptz' },
  });
  pgm.addConstraint('evidence_blobs', 'evidence_blobs_size_bytes_check', {
    check: 'size_bytes >= 0',
  });
  pgm.addConstraint('evidence_blobs', 'evidence_blobs_scan_status_check', {
    check: "scan_status IN ('not_scanned', 'pending', 'clean', 'infected', 'error')",
  });

  pgm.addColumns('evidence_materials', {
    cloud_center_id: { type: 'uuid', references: 'cloud_centers', onDelete: 'RESTRICT' },
    evidence_kind: { type: 'varchar(20)', notNull: true, default: 'descriptor' },
    category: { type: 'varchar(200)' },
    topic: { type: 'varchar(500)' },
    description: { type: 'text' },
    confidentiality: { type: 'varchar(30)', notNull: true, default: 'internal' },
    effective_from: { type: 'date' },
    effective_to: { type: 'date' },
    status: { type: 'varchar(30)', notNull: true, default: 'active' },
    approved_by: { type: 'uuid', references: 'users', onDelete: 'SET NULL' },
    approved_at: { type: 'timestamptz' },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('evidence_materials', 'evidence_materials_kind_check', {
    check: "evidence_kind IN ('descriptor', 'file')",
  });
  pgm.addConstraint('evidence_materials', 'evidence_materials_status_check', {
    check: "status IN ('pending_review', 'active', 'expired', 'archived', 'rejected')",
  });
  pgm.addConstraint('evidence_materials', 'evidence_materials_confidentiality_check', {
    check: "confidentiality IN ('public', 'internal', 'confidential')",
  });
  pgm.addConstraint('evidence_materials', 'evidence_materials_effective_range_check', {
    check: 'effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from',
  });
  pgm.createIndex('evidence_materials', [ 'project_id', 'status', 'updated_at' ], {
    name: 'evidence_materials_project_status_updated_idx',
  });
  pgm.createIndex('evidence_materials', [ 'project_id', 'cloud_center_id' ], {
    name: 'evidence_materials_project_center_idx',
  });

  pgm.createTable('evidence_versions', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    evidence_id: { type: 'uuid', notNull: true, references: 'evidence_materials', onDelete: 'CASCADE' },
    blob_id: { type: 'uuid', notNull: true, references: 'evidence_blobs', onDelete: 'RESTRICT' },
    version_no: { type: 'integer', notNull: true },
    original_filename: { type: 'varchar(500)', notNull: true },
    uploaded_by: { type: 'uuid', references: 'users', onDelete: 'SET NULL' },
    uploaded_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    change_note: { type: 'text' },
    is_current: { type: 'boolean', notNull: true, default: true },
  });
  pgm.addConstraint('evidence_versions', 'evidence_versions_version_no_check', {
    check: 'version_no > 0',
  });
  pgm.addConstraint('evidence_versions', 'evidence_versions_evidence_version_unique', {
    unique: [ 'evidence_id', 'version_no' ],
  });
  pgm.addConstraint('evidence_versions', 'evidence_versions_id_evidence_unique', {
    unique: [ 'id', 'evidence_id' ],
  });
  pgm.createIndex('evidence_versions', 'evidence_id', {
    name: 'evidence_versions_evidence_idx',
  });
  pgm.sql(`
    CREATE UNIQUE INDEX evidence_versions_current_unique
    ON evidence_versions (evidence_id)
    WHERE is_current = true
  `);

  pgm.addColumns('answer_evidence', {
    evidence_version_id: { type: 'uuid' },
  });
  pgm.addColumns('result_evidence', {
    evidence_version_id: { type: 'uuid' },
  });
  pgm.sql(`
    ALTER TABLE answer_evidence
    ADD CONSTRAINT answer_evidence_version_fk
    FOREIGN KEY (evidence_version_id, evidence_id)
    REFERENCES evidence_versions (id, evidence_id)
    ON DELETE RESTRICT
  `);
  pgm.sql(`
    ALTER TABLE result_evidence
    ADD CONSTRAINT result_evidence_version_fk
    FOREIGN KEY (evidence_version_id, evidence_id)
    REFERENCES evidence_versions (id, evidence_id)
    ON DELETE RESTRICT
  `);
  pgm.createIndex('answer_evidence', 'evidence_version_id', {
    name: 'answer_evidence_version_idx',
  });
  pgm.createIndex('result_evidence', 'evidence_version_id', {
    name: 'result_evidence_version_idx',
  });
};

exports.down = pgm => {
  pgm.dropIndex('result_evidence', 'evidence_version_id', { name: 'result_evidence_version_idx' });
  pgm.dropIndex('answer_evidence', 'evidence_version_id', { name: 'answer_evidence_version_idx' });
  pgm.sql('ALTER TABLE result_evidence DROP CONSTRAINT result_evidence_version_fk');
  pgm.sql('ALTER TABLE answer_evidence DROP CONSTRAINT answer_evidence_version_fk');
  pgm.dropColumns('result_evidence', [ 'evidence_version_id' ]);
  pgm.dropColumns('answer_evidence', [ 'evidence_version_id' ]);
  pgm.sql('DROP INDEX IF EXISTS evidence_versions_current_unique');
  pgm.dropTable('evidence_versions');
  pgm.dropIndex('evidence_materials', [ 'project_id', 'cloud_center_id' ], {
    name: 'evidence_materials_project_center_idx',
  });
  pgm.dropIndex('evidence_materials', [ 'project_id', 'status', 'updated_at' ], {
    name: 'evidence_materials_project_status_updated_idx',
  });
  pgm.dropConstraint('evidence_materials', 'evidence_materials_effective_range_check');
  pgm.dropConstraint('evidence_materials', 'evidence_materials_confidentiality_check');
  pgm.dropConstraint('evidence_materials', 'evidence_materials_status_check');
  pgm.dropConstraint('evidence_materials', 'evidence_materials_kind_check');
  pgm.dropColumns('evidence_materials', [
    'cloud_center_id', 'evidence_kind', 'category', 'topic', 'description',
    'confidentiality', 'effective_from', 'effective_to', 'status', 'approved_by',
    'approved_at', 'updated_at',
  ]);
  pgm.dropTable('evidence_blobs');
};
