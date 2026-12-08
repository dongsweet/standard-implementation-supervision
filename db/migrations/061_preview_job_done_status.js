'use strict';

exports.up = pgm => {
  pgm.dropConstraint('evidence_preview_jobs', 'evidence_preview_jobs_status_check');
  pgm.addConstraint('evidence_preview_jobs', 'evidence_preview_jobs_status_check', {
    check: "status IN ('pending','processing','done','failed')",
  });
  pgm.sql(`
    UPDATE evidence_preview_jobs job
    SET status = 'done',
        locked_at = NULL,
        locked_by = NULL,
        last_error = NULL,
        updated_at = now()
    FROM evidence_preview_assets asset
    WHERE asset.blob_id = job.blob_id
      AND asset.status = 'ready'
      AND job.status = 'failed'
  `);
};

exports.down = pgm => {
  pgm.sql(`
    UPDATE evidence_preview_jobs
    SET status = 'failed',
        updated_at = now()
    WHERE status = 'done'
  `);
  pgm.dropConstraint('evidence_preview_jobs', 'evidence_preview_jobs_status_check');
  pgm.addConstraint('evidence_preview_jobs', 'evidence_preview_jobs_status_check', {
    check: "status IN ('pending','processing','failed')",
  });
};
