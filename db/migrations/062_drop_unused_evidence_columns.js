'use strict';

// Removes columns that carry no business meaning in the current evidence model.
// Each column was verified against production-equivalent data before removal:
// - evidence_materials.source_url: never written, 0 of 14,091 rows populated.
// - evidence_blobs.scan_status / scan_message: virus scanning is not implemented;
//   every row is 'not_scanned' and no message is ever written.
// - evidence_blobs.deleted_at: blobs are removed physically; the column was never set.
// - evidence_versions.change_note: only fixed import-script text, not a user note.
// - evidence_materials.category: duplicated the folder name but diverged from
//   category_id on 1,113 rows; category_id is the authoritative relationship.
//
// evidence_materials.evidence_kind is intentionally kept: it still guards
// "file evidence" semantics in many queries even though only 'file' is stored.
exports.up = pgm => {
  pgm.sql(`
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM evidence_materials
        WHERE source_url IS NOT NULL AND btrim(source_url) <> ''
      ) THEN
        RAISE EXCEPTION 'evidence_materials.source_url is not empty; aborting removal';
      END IF;
      IF EXISTS (
        SELECT 1 FROM evidence_materials WHERE category_id IS NULL
      ) THEN
        RAISE EXCEPTION 'evidence_materials.category_id has NULL rows; aborting category removal';
      END IF;
      IF EXISTS (
        SELECT 1 FROM evidence_blobs WHERE scan_status <> 'not_scanned' OR scan_message IS NOT NULL
      ) THEN
        RAISE EXCEPTION 'evidence_blobs scan columns are in use; aborting removal';
      END IF;
      IF EXISTS (SELECT 1 FROM evidence_blobs WHERE deleted_at IS NOT NULL) THEN
        RAISE EXCEPTION 'evidence_blobs.deleted_at is in use; aborting removal';
      END IF;
    END $$;
  `);

  pgm.dropColumns('evidence_materials', [ 'source_url', 'category' ]);
  pgm.dropColumns('evidence_blobs', [ 'scan_status', 'scan_message', 'deleted_at' ]);
  pgm.dropColumns('evidence_versions', [ 'change_note' ]);
};

exports.down = pgm => {
  pgm.addColumns('evidence_materials', {
    source_url: { type: 'text' },
    category: { type: 'varchar(200)' },
  });
  pgm.addColumns('evidence_blobs', {
    scan_status: { type: 'varchar(30)', notNull: true, default: 'not_scanned' },
    scan_message: { type: 'text' },
    deleted_at: { type: 'timestamptz' },
  });
  pgm.addColumns('evidence_versions', {
    change_note: { type: 'text' },
  });
};
