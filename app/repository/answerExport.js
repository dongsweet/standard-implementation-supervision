'use strict';

const LINKED_TARGET_SQL = `
      LEFT JOIN descriptor_evidence_links l ON l.descriptor_id = d.id
      LEFT JOIN descriptor_evidence_rules r
        ON r.project_id = d.project_id AND r.normalized_value = d.normalized_value
       AND r.cloud_center_id IS NOT DISTINCT FROM d.cloud_center_id
       AND l.descriptor_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM descriptor_evidence_rule_exclusions x WHERE x.descriptor_id = d.id)`;

class AnswerExportRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async getVersionInfo({ projectId, standardVersionId }) {
    const result = await this.pool.query(`
      SELECT sv.id AS standard_version_id, sv.version, s.code AS standard_code,
             s.name AS standard_name, p.id AS project_id, p.name AS project_name
      FROM project_standard_versions psv
      JOIN standard_versions sv ON sv.id = psv.standard_version_id
      JOIN standards s ON s.id = sv.standard_id
      JOIN projects p ON p.id = psv.project_id
      WHERE psv.project_id = $1 AND psv.standard_version_id = $2`, [ projectId, standardVersionId ]);
    return result.rows[0] || null;
  }

  async listChapters({ projectId, standardVersionId, branchId = null }) {
    const params = [ projectId, standardVersionId ];
    const required = branchId ? "AND psi.response_requirement_snapshot = 'required'" : '';
    const result = await this.pool.query(`
      SELECT psi.chapter_code_snapshot AS code,
             COALESCE(sc.name, psi.chapter_code_snapshot) AS name,
             COALESCE(sc.sort_order, 0) AS sort_order,
             count(*)::integer AS item_count
      FROM project_standard_items psi
      JOIN standard_items si ON si.id = psi.standard_item_id
      LEFT JOIN standard_chapters sc ON sc.id = si.chapter_id
      WHERE psi.project_id = $1 AND si.standard_version_id = $2 ${required}
      GROUP BY psi.chapter_code_snapshot, sc.name, sc.sort_order
      ORDER BY COALESCE(sc.sort_order, 0), psi.chapter_code_snapshot`, params);
    return result.rows;
  }

  async listItems({ projectId, standardVersionId, chapterCodes, branchId = null }) {
    if (!chapterCodes.length) return [];
    const params = [ projectId, standardVersionId, branchId, chapterCodes ];
    const required = branchId ? "AND psi.response_requirement_snapshot = 'required'" : '';
    const result = await this.pool.query(`
      SELECT psi.standard_item_id, psi.standard_number_snapshot, psi.item_code_snapshot,
             psi.title_snapshot AS title, psi.explanation_snapshot, psi.content_snapshot,
             psi.chapter_code_snapshot,
             COALESCE(sc.name, psi.chapter_code_snapshot) AS chapter_name,
             psi.response_requirement_snapshot AS response_requirement,
             COALESCE(psa.clause_assignment, '') AS clause_assignment,
             COALESCE(psa.assignment_details, '[]'::jsonb) AS assignment_details,
             COALESCE(psa.compliance_description, '') AS compliance_description,
             COALESCE(psa.actual_evidence, '') AS actual_evidence,
             COALESCE(psa.applicability, 'unspecified') AS applicability,
             COALESCE(psa.status, 'unassessed') AS answer_status,
             COALESCE(psa.answer_notes, '') AS answer_notes,
             COALESCE(psa.id::text, '') AS answer_id
      FROM project_standard_items psi
      JOIN standard_items si ON si.id = psi.standard_item_id
      LEFT JOIN standard_chapters sc ON sc.id = si.chapter_id
      LEFT JOIN project_standard_answers psa
        ON psa.project_id = psi.project_id
       AND psa.standard_item_id = psi.standard_item_id
       AND psa.cloud_center_id IS NOT DISTINCT FROM $3::uuid
      WHERE psi.project_id = $1 AND si.standard_version_id = $2
        ${required}
        AND psi.chapter_code_snapshot = ANY($4::text[])
      ORDER BY COALESCE(sc.sort_order, 0), psi.chapter_code_snapshot,
               psi.standard_number_snapshot, psi.item_code_snapshot`, params);
    return result.rows;
  }

  async listAnswerDescriptors({ projectId, answerIds }) {
    const ids = answerIds.filter(Boolean);
    if (!ids.length) return [];
    const result = await this.pool.query(`
      SELECT d.id AS descriptor_id, d.answer_id, d.ordinal, d.value,
             COALESCE(l.evidence_id, r.evidence_id) AS evidence_id,
             COALESCE(l.evidence_version_id, r.evidence_version_id) AS evidence_version_id,
             COALESCE(l.evidence_category_id, r.evidence_category_id) AS evidence_category_id,
             e.name AS evidence_name, fc.name AS folder_name
      FROM answer_evidence_descriptors d
      ${LINKED_TARGET_SQL}
      LEFT JOIN evidence_materials e
        ON e.id = COALESCE(l.evidence_id, r.evidence_id) AND e.project_id = $1
      LEFT JOIN evidence_categories fc
        ON fc.id = COALESCE(l.evidence_category_id, r.evidence_category_id) AND fc.project_id = $1
      WHERE d.project_id = $1 AND d.answer_id = ANY($2::uuid[]) AND d.is_active = true
      ORDER BY d.answer_id, d.ordinal, d.id`, [ projectId, ids ]);
    return result.rows;
  }

  async listFilesByCategory({ projectId, categoryIds }) {
    const ids = categoryIds.filter(Boolean);
    if (!ids.length) return [];
    const result = await this.pool.query(`
      WITH RECURSIVE roots AS (
        SELECT unnest($2::uuid[]) AS root_id
      ), tree AS (
        SELECT roots.root_id, c.id AS category_id
        FROM roots
        JOIN evidence_categories c ON c.id = roots.root_id AND c.project_id = $1
        UNION ALL
        SELECT tree.root_id, child.id
        FROM tree
        JOIN evidence_categories child ON child.parent_id = tree.category_id AND child.project_id = $1
      )
      SELECT DISTINCT tree.root_id, e.id AS evidence_id, e.name,
             v.id AS version_id, v.original_filename,
             b.sha256, b.size_bytes, b.mime_type,
             b.storage_driver, b.storage_bucket, b.storage_key
      FROM tree
      JOIN evidence_materials e
        ON e.category_id = tree.category_id
       AND e.project_id = $1
       AND e.evidence_kind = 'file'
       AND e.status NOT IN ('archived', 'rejected')
      JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
      JOIN evidence_blobs b ON b.id = v.blob_id
      ORDER BY tree.root_id, e.name, v.id`, [ projectId, ids ]);
    return result.rows;
  }

  async listEvidenceFiles({ projectId, evidenceIds, pinnedVersionIds = [] }) {
    const ids = [ ...new Set(evidenceIds.filter(Boolean)) ];
    if (!ids.length) return [];
    const select = `
      SELECT e.id AS evidence_id, e.name,
             v.id AS version_id, v.original_filename,
             b.sha256, b.size_bytes, b.mime_type,
             b.storage_driver, b.storage_bucket, b.storage_key
      FROM evidence_materials e`;
    const current = await this.pool.query(`${select}
      JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
      JOIN evidence_blobs b ON b.id = v.blob_id
      WHERE e.project_id = $1 AND e.id = ANY($2::uuid[])
        AND e.evidence_kind = 'file'
        AND e.status NOT IN ('archived', 'rejected')`, [ projectId, ids ]);
    const pinned = new Map();
    const versionIds = [ ...new Set(pinnedVersionIds.filter(Boolean)) ];
    if (versionIds.length) {
      const pinnedResult = await this.pool.query(`${select}
        JOIN evidence_versions v ON v.evidence_id = e.id AND v.id = ANY($3::uuid[])
        JOIN evidence_blobs b ON b.id = v.blob_id
        WHERE e.project_id = $1 AND e.id = ANY($2::uuid[])
          AND e.evidence_kind = 'file'
          AND e.status NOT IN ('archived', 'rejected')`, [ projectId, ids, versionIds ]);
      for (const row of pinnedResult.rows) pinned.set(row.evidence_id, row);
    }
    const byEvidence = new Map();
    for (const row of current.rows) byEvidence.set(row.evidence_id, row);
    for (const [ evidenceId, row ] of pinned) byEvidence.set(evidenceId, row);
    return [ ...byEvidence.values() ];
  }
}

module.exports = { AnswerExportRepository };
