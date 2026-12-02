'use strict';

class EvidenceMatchRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async createJob({ projectId, standardVersionId, chapterCode, createdBy }) {
    const result = await this.pool.query(`
      WITH scoped AS (
        SELECT count(DISTINCT d.id)::integer AS total_count
        FROM project_standard_items psi
        JOIN standard_items si ON si.id = psi.standard_item_id AND si.standard_version_id = $2
        JOIN project_standard_answers a
          ON a.project_id = psi.project_id AND a.standard_item_id = psi.standard_item_id
         AND a.cloud_center_id IS NULL
        JOIN answer_evidence_descriptors d ON d.answer_id = a.id AND d.is_active = true
        AND NOT EXISTS (SELECT 1 FROM descriptor_evidence_links l WHERE l.descriptor_id = d.id)
        WHERE psi.project_id = $1 AND psi.chapter_code_snapshot = $3
      )
      INSERT INTO evidence_match_jobs (project_id, standard_version_id, chapter_code, created_by, total_count)
      SELECT $1, $2, $3, $4, total_count FROM scoped WHERE total_count > 0
      RETURNING *`, [ projectId, standardVersionId, chapterCode, createdBy || null ]);
    return result.rows[0] || null;
  }

  async findJob(projectId, jobId) {
    const result = await this.pool.query(`
      SELECT * FROM evidence_match_jobs WHERE id = $1 AND project_id = $2`, [ jobId, projectId ]);
    return result.rows[0] || null;
  }

  async listUnmatchedDescriptors(jobId) {
    const result = await this.pool.query(`
      SELECT d.id, d.value, d.state, d.evidence_code, d.evidence_title
      FROM evidence_match_jobs j
      JOIN project_standard_items psi ON psi.project_id = j.project_id
        AND psi.chapter_code_snapshot = j.chapter_code
      JOIN standard_items si ON si.id = psi.standard_item_id
        AND si.standard_version_id = j.standard_version_id
      JOIN project_standard_answers a ON a.project_id = psi.project_id
        AND a.standard_item_id = psi.standard_item_id AND a.cloud_center_id IS NULL
      JOIN answer_evidence_descriptors d ON d.answer_id = a.id AND d.is_active = true
      LEFT JOIN descriptor_evidence_links l ON l.descriptor_id = d.id
      WHERE j.id = $1 AND l.descriptor_id IS NULL
      ORDER BY d.evidence_code NULLS LAST, d.evidence_title, d.value
      LIMIT 300`, [ jobId ]);
    return result.rows;
  }

  async claimJob(jobId) {
    const result = await this.pool.query(`
      UPDATE evidence_match_jobs
      SET status = 'running', started_at = now(), error_message = NULL
      WHERE id = $1 AND status = 'queued'
      RETURNING *`, [ jobId ]);
    return result.rows[0] || null;
  }

  async descriptorIds(job) {
    const result = await this.pool.query(`
      SELECT DISTINCT d.id
      FROM project_standard_items psi
      JOIN standard_items si ON si.id = psi.standard_item_id AND si.standard_version_id = $2
      JOIN project_standard_answers a
        ON a.project_id = psi.project_id AND a.standard_item_id = psi.standard_item_id
       AND a.cloud_center_id IS NULL
      JOIN answer_evidence_descriptors d ON d.answer_id = a.id AND d.is_active = true
      AND NOT EXISTS (SELECT 1 FROM descriptor_evidence_links l WHERE l.descriptor_id = d.id)
      WHERE psi.project_id = $1 AND psi.chapter_code_snapshot = $3
      ORDER BY d.id`, [ job.project_id, job.standard_version_id, job.chapter_code ]);
    return result.rows.map(row => row.id);
  }

  async exactMatches(projectId, descriptorIds) {
    if (!descriptorIds.length) return [];
    const result = await this.pool.query(`
      SELECT matches.descriptor_id, matches.evidence_id, matches.version_id,
             count(*) OVER (PARTITION BY matches.descriptor_id)::integer AS match_count
      FROM (
        SELECT DISTINCT d.id AS descriptor_id, e.id AS evidence_id, v.id AS version_id
        FROM answer_evidence_descriptors d
        JOIN evidence_aliases alias_match
          ON alias_match.alias IN (d.normalized_value, d.normalized_title, d.evidence_code)
        JOIN evidence_materials e
          ON e.id = alias_match.evidence_id AND e.project_id = d.project_id
          AND e.evidence_kind = 'file' AND e.candidate_eligible = true
          AND e.status IN ('pending_review', 'active')
         AND (e.effective_to IS NULL OR e.effective_to >= CURRENT_DATE)
        JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
        WHERE d.project_id = $1 AND d.id = ANY($2::uuid[])
      ) matches`, [ projectId, descriptorIds ]);
    return result.rows;
  }

  async applyExactMatches(matches) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      let linked = 0;
      for (const match of matches.filter(row => Number(row.match_count) === 1)) {
        const result = await client.query(`
          INSERT INTO descriptor_evidence_links
            (descriptor_id, evidence_id, evidence_version_id, match_method, match_score)
          VALUES ($1, $2, $3, 'exact_auto', 1)
          ON CONFLICT (descriptor_id) DO NOTHING`, [ match.descriptor_id, match.evidence_id, match.version_id ]);
        if (result.rowCount) {
          linked += 1;
          await client.query(`
            UPDATE answer_evidence_descriptors SET state = 'linked', updated_at = now()
            WHERE id = $1`, [ match.descriptor_id ]);
        }
      }
      await client.query('COMMIT');
      return linked;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async markAmbiguous(descriptorIds) {
    if (!descriptorIds.length) return;
    await this.pool.query(`
      UPDATE answer_evidence_descriptors
      SET state = 'suggested', updated_at = now()
      WHERE id = ANY($1::uuid[]) AND state <> 'linked'`, [ descriptorIds ]);
  }

  async updateProgress(jobId, values) {
    const result = await this.pool.query(`
      UPDATE evidence_match_jobs
      SET processed_count = $2, auto_linked_count = $3,
          ambiguous_count = $4, unmatched_count = $5
      WHERE id = $1 RETURNING *`, [
      jobId, values.processed, values.linked, values.ambiguous, values.unmatched,
    ]);
    return result.rows[0] || null;
  }

  async completeJob(jobId, values) {
    const result = await this.pool.query(`
      UPDATE evidence_match_jobs
      SET status = 'completed', processed_count = $2, auto_linked_count = $3,
          ambiguous_count = $4, unmatched_count = $5, completed_at = now()
      WHERE id = $1 RETURNING *`, [
      jobId, values.processed, values.linked, values.ambiguous, values.unmatched,
    ]);
    return result.rows[0] || null;
  }

  async failJob(jobId, error) {
    const result = await this.pool.query(`
      UPDATE evidence_match_jobs
      SET status = 'failed', completed_at = now(), error_message = $2
      WHERE id = $1 RETURNING *`, [ jobId, String(error?.message || error).slice(0, 2000) ]);
    return result.rows[0] || null;
  }
}

module.exports = EvidenceMatchRepository;
