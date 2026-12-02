'use strict';

exports.up = pgm => {
  pgm.createTable('evidence_match_jobs', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    project_id: { type: 'uuid', notNull: true, references: 'projects', onDelete: 'CASCADE' },
    standard_version_id: { type: 'uuid', notNull: true, references: 'standard_versions', onDelete: 'CASCADE' },
    chapter_code: { type: 'varchar(100)', notNull: true },
    status: { type: 'varchar(20)', notNull: true, default: 'queued' },
    total_count: { type: 'integer', notNull: true, default: 0 },
    processed_count: { type: 'integer', notNull: true, default: 0 },
    auto_linked_count: { type: 'integer', notNull: true, default: 0 },
    ambiguous_count: { type: 'integer', notNull: true, default: 0 },
    unmatched_count: { type: 'integer', notNull: true, default: 0 },
    created_by: { type: 'uuid', references: 'users', onDelete: 'SET NULL' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    started_at: { type: 'timestamptz' },
    completed_at: { type: 'timestamptz' },
    error_message: { type: 'text' },
  });
  pgm.addConstraint('evidence_match_jobs', 'evidence_match_jobs_status_check', {
    check: "status IN ('queued', 'running', 'completed', 'failed')",
  });
  pgm.createIndex('evidence_match_jobs', [ 'project_id', 'standard_version_id', 'chapter_code', 'created_at' ], {
    name: 'evidence_match_jobs_scope_idx',
  });
  pgm.sql(`
    CREATE UNIQUE INDEX evidence_match_jobs_active_scope_unique
    ON evidence_match_jobs (project_id, standard_version_id, chapter_code)
    WHERE status IN ('queued', 'running')
  `);
};

exports.down = pgm => {
  pgm.sql('DROP INDEX IF EXISTS evidence_match_jobs_active_scope_unique');
  pgm.dropIndex('evidence_match_jobs', [ 'project_id', 'standard_version_id', 'chapter_code', 'created_at' ], {
    name: 'evidence_match_jobs_scope_idx',
  });
  pgm.dropConstraint('evidence_match_jobs', 'evidence_match_jobs_status_check');
  pgm.dropTable('evidence_match_jobs');
};
