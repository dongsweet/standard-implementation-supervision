'use strict';

class EvidenceDuplicateRepository {
  constructor(pool) { this.pool = pool; }

  async listFiles(projectId) {
    const result = await this.pool.query(`
      SELECT e.id, e.name, e.status, e.category, e.topic, e.evidence_period,
             e.import_source_paths, e.cloud_center_id,
             v.original_filename, v.version_no, b.sha256, b.size_bytes,
             cc.name AS cloud_center_name
      FROM evidence_materials e
      JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
      JOIN evidence_blobs b ON b.id = v.blob_id
      LEFT JOIN cloud_centers cc ON cc.id = e.cloud_center_id
      WHERE e.project_id = $1 AND e.evidence_kind = 'file'
        AND e.candidate_eligible = true
      ORDER BY e.name, e.created_at`, [ projectId ]);
    return result.rows;
  }
}

module.exports = EvidenceDuplicateRepository;
