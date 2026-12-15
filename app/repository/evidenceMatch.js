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
        AND NOT EXISTS (SELECT 1 FROM descriptor_evidence_rules r WHERE r.project_id = d.project_id AND r.normalized_value = d.normalized_value AND r.cloud_center_id IS NOT DISTINCT FROM d.cloud_center_id)
        AND NOT EXISTS (SELECT 1 FROM descriptor_evidence_rule_exclusions x WHERE x.descriptor_id = d.id)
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
      LEFT JOIN descriptor_evidence_rules r ON r.project_id = d.project_id AND r.normalized_value = d.normalized_value AND r.cloud_center_id IS NOT DISTINCT FROM d.cloud_center_id
      WHERE j.id = $1 AND l.descriptor_id IS NULL AND r.id IS NULL
        AND NOT EXISTS (SELECT 1 FROM descriptor_evidence_rule_exclusions x WHERE x.descriptor_id = d.id)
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
      AND NOT EXISTS (SELECT 1 FROM descriptor_evidence_rules r WHERE r.project_id = d.project_id AND r.normalized_value = d.normalized_value AND r.cloud_center_id IS NOT DISTINCT FROM d.cloud_center_id)
      AND NOT EXISTS (SELECT 1 FROM descriptor_evidence_rule_exclusions x WHERE x.descriptor_id = d.id)
      WHERE psi.project_id = $1 AND psi.chapter_code_snapshot = $3
      ORDER BY d.id`, [ job.project_id, job.standard_version_id, job.chapter_code ]);
    return result.rows.map(row => row.id);
  }

  async exactMatches(projectId, descriptorIds) {
    if (!descriptorIds.length) return [];
    const result = await this.pool.query(`
      SELECT matches.descriptor_id, matches.evidence_id, matches.version_id, matches.folder_category_id,
             count(*) OVER (PARTITION BY matches.descriptor_id)::integer AS match_count
      FROM (
        WITH strong_matches AS (
        SELECT DISTINCT d.id AS descriptor_id, e.id AS evidence_id, v.id AS version_id, NULL::uuid AS folder_category_id
        FROM answer_evidence_descriptors d
        JOIN evidence_aliases alias_match
          ON alias_match.alias IN (d.normalized_value, d.normalized_title, d.evidence_code)
          AND alias_match.alias_kind <> 'source_path_dir'
        JOIN evidence_materials e
          ON e.id = alias_match.evidence_id AND e.project_id = d.project_id
          AND e.evidence_kind = 'file' AND e.candidate_eligible = true
          AND e.status IN ('pending_review', 'active')
         AND (e.effective_to IS NULL OR e.effective_to >= CURRENT_DATE)
         AND NOT EXISTS (
           WITH RECURSIVE category_path AS (
             SELECT id, parent_id, is_referenceable FROM evidence_categories WHERE id = e.category_id
             UNION ALL
             SELECT parent.id, parent.parent_id, parent.is_referenceable
             FROM evidence_categories parent JOIN category_path child ON child.parent_id = parent.id
           )
           SELECT 1 FROM category_path WHERE is_referenceable
         )
         AND NOT EXISTS (
           WITH RECURSIVE category_path AS (
             SELECT id, parent_id, is_virtual FROM evidence_categories WHERE id = e.category_id
             UNION ALL
             SELECT parent.id, parent.parent_id, parent.is_virtual
             FROM evidence_categories parent JOIN category_path child ON child.parent_id = parent.id
           ) SELECT 1 FROM category_path WHERE is_virtual
         )
        JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
        WHERE d.project_id = $1 AND d.id = ANY($2::uuid[])
        UNION ALL
        SELECT DISTINCT d.id AS descriptor_id, NULL::uuid AS evidence_id, NULL::uuid AS version_id,
               c.id AS folder_category_id
        FROM answer_evidence_descriptors d
        JOIN evidence_categories c ON c.project_id = d.project_id
          AND c.is_active = true AND c.is_referenceable = true AND c.is_virtual = false
          AND (c.reference_visibility = 'public' OR c.reference_cloud_center_ids @> jsonb_build_array(d.cloud_center_id::text))
        WHERE d.project_id = $1 AND d.id = ANY($2::uuid[])
          AND (
            (c.code IS NOT NULL AND lower(c.code) IN (lower(d.normalized_value), lower(COALESCE(d.evidence_code, ''))))
            OR lower(c.name) IN (lower(d.normalized_value), lower(d.normalized_title))
          )
          AND NOT EXISTS (
            WITH RECURSIVE category_path AS (
              SELECT id, parent_id, is_virtual FROM evidence_categories WHERE id = c.id
              UNION ALL
              SELECT parent.id, parent.parent_id, parent.is_virtual
              FROM evidence_categories parent JOIN category_path child ON child.parent_id = parent.id
            ) SELECT 1 FROM category_path WHERE is_virtual
          )
        ),
        weak_matches AS (
          SELECT d.id AS descriptor_id,
                 (array_agg(DISTINCT e.id))[1] AS evidence_id,
                 (array_agg(DISTINCT v.id))[1] AS version_id,
                 NULL::uuid AS folder_category_id
          FROM answer_evidence_descriptors d
          JOIN evidence_aliases alias_match
            ON alias_match.alias_kind = 'source_path_dir'
           AND alias_match.alias IN (d.normalized_value, d.normalized_title)
          JOIN evidence_materials e
            ON e.id = alias_match.evidence_id AND e.project_id = d.project_id
            AND e.evidence_kind = 'file' AND e.candidate_eligible = true
            AND e.status IN ('pending_review', 'active')
           AND (e.effective_to IS NULL OR e.effective_to >= CURRENT_DATE)
           AND NOT EXISTS (
             WITH RECURSIVE category_path AS (
               SELECT id, parent_id, is_referenceable FROM evidence_categories WHERE id = e.category_id
               UNION ALL
               SELECT parent.id, parent.parent_id, parent.is_referenceable
               FROM evidence_categories parent JOIN category_path child ON child.parent_id = parent.id
             )
             SELECT 1 FROM category_path WHERE is_referenceable
           )
           AND NOT EXISTS (
             WITH RECURSIVE category_path AS (
               SELECT id, parent_id, is_virtual FROM evidence_categories WHERE id = e.category_id
               UNION ALL
               SELECT parent.id, parent.parent_id, parent.is_virtual
               FROM evidence_categories parent JOIN category_path child ON child.parent_id = parent.id
             ) SELECT 1 FROM category_path WHERE is_virtual
           )
          JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
          WHERE d.project_id = $1 AND d.id = ANY($2::uuid[])
            AND NOT EXISTS (
              SELECT 1 FROM strong_matches strong WHERE strong.descriptor_id = d.id
            )
          GROUP BY d.id
          HAVING count(DISTINCT e.id) = 1 AND count(DISTINCT v.id) = 1
        )
        SELECT * FROM strong_matches
        UNION ALL
        SELECT * FROM weak_matches
      ) matches`, [ projectId, descriptorIds ]);
    return result.rows;
  }

  async applyExactMatches(matches) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      let linked = 0;
      for (const match of matches.filter(row => Number(row.match_count) === 1)) {
        const descriptor = await client.query(`SELECT project_id, cloud_center_id, normalized_value FROM answer_evidence_descriptors WHERE id = $1`, [ match.descriptor_id ]);
        if (!descriptor.rowCount) continue;
        const scope = descriptor.rows[0];
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1::text), hashtext($2))', [ scope.project_id, `${scope.cloud_center_id || 'public'}:${scope.normalized_value}` ]);
        const existingRule = await client.query(`SELECT id FROM descriptor_evidence_rules
          WHERE project_id = $1 AND normalized_value = $2 AND cloud_center_id IS NOT DISTINCT FROM $3::uuid`,
        [ scope.project_id, scope.normalized_value, scope.cloud_center_id ]);
        if (existingRule.rowCount) continue;
        await client.query(`
          INSERT INTO descriptor_evidence_rules
            (project_id, cloud_center_id, normalized_value, evidence_id, evidence_version_id, evidence_category_id, match_method)
          VALUES ($1, $2, $3, $4, $5, $6, 'exact_auto')`, [ scope.project_id, scope.cloud_center_id, scope.normalized_value, match.evidence_id, match.version_id, match.folder_category_id ]);
        linked += 1;
        await client.query(`UPDATE answer_evidence_descriptors SET state = 'linked', updated_at = now()
          WHERE project_id = $1 AND normalized_value = $2 AND cloud_center_id IS NOT DISTINCT FROM $3::uuid`,
        [ scope.project_id, scope.normalized_value, scope.cloud_center_id ]);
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
