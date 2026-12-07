'use strict';

exports.up = pgm => {
  pgm.createTable('evidence_preview_assets', {
    blob_id: {
      type: 'uuid',
      primaryKey: true,
      references: 'evidence_blobs',
      onDelete: 'CASCADE',
    },
    status: { type: 'varchar(16)', notNull: true, default: 'pending' },
    preview_storage_driver: { type: 'varchar(30)' },
    preview_storage_bucket: { type: 'varchar(255)' },
    preview_storage_key: { type: 'text' },
    preview_content_type: { type: 'varchar(255)' },
    preview_size_bytes: { type: 'bigint' },
    preview_sha256: { type: 'char(64)' },
    error_message: { type: 'text' },
    generated_at: { type: 'timestamptz' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('evidence_preview_assets', 'evidence_preview_assets_status_check', {
    check: "status IN ('pending','processing','ready','failed')",
  });
  pgm.createIndex('evidence_preview_assets', [ 'status', 'updated_at' ], {
    name: 'evidence_preview_assets_status_idx',
  });

  pgm.createTable('evidence_preview_jobs', {
    id: { type: 'bigserial', primaryKey: true },
    blob_id: {
      type: 'uuid',
      notNull: true,
      references: 'evidence_blobs',
      onDelete: 'CASCADE',
      unique: true,
    },
    status: { type: 'varchar(16)', notNull: true, default: 'pending' },
    attempts: { type: 'integer', notNull: true, default: 0 },
    available_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    locked_at: { type: 'timestamptz' },
    locked_by: { type: 'varchar(128)' },
    last_error: { type: 'text' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('evidence_preview_jobs', 'evidence_preview_jobs_status_check', {
    check: "status IN ('pending','processing','failed')",
  });
  pgm.createIndex('evidence_preview_jobs', [ 'status', 'available_at', 'id' ], {
    name: 'evidence_preview_jobs_claim_idx',
  });
};

exports.down = pgm => {
  pgm.dropTable('evidence_preview_jobs');
  pgm.dropTable('evidence_preview_assets');
};
