'use strict';

class ProjectBranchAnswerRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async getContext(projectId) {
    const [ branches, versions ] = await Promise.all([
      this.pool.query(`
        SELECT cc.id, cc.code, cc.name, cc.center_type, pcc.owner_user_id
        FROM project_cloud_centers pcc
        JOIN cloud_centers cc ON cc.id = pcc.cloud_center_id
        WHERE pcc.project_id = $1
        ORDER BY cc.name, cc.code`, [ projectId ]),
      this.pool.query(`
        SELECT sv.id AS standard_version_id, sv.version,
               s.code AS standard_code, s.name AS standard_name
        FROM project_standard_versions psv
        JOIN standard_versions sv ON sv.id = psv.standard_version_id
        JOIN standards s ON s.id = sv.standard_id
        WHERE psv.project_id = $1
        ORDER BY s.name, s.code, sv.version`, [ projectId ]),
    ]);
    return { branches: branches.rows, versions: versions.rows };
  }

  async getBranch(projectId, branchId) {
    const result = await this.pool.query(`
      SELECT cc.id, cc.code, cc.name, cc.center_type, pcc.owner_user_id
      FROM project_cloud_centers pcc
      JOIN cloud_centers cc ON cc.id = pcc.cloud_center_id
      WHERE pcc.project_id = $1 AND cc.id = $2`, [ projectId, branchId ]);
    return result.rows[0] || null;
  }

  async projectHasVersion(projectId, standardVersionId) {
    const result = await this.pool.query(`
      SELECT 1 FROM project_standard_versions
      WHERE project_id = $1 AND standard_version_id = $2`, [ projectId, standardVersionId ]);
    return result.rowCount > 0;
  }

  async listWorkbookTemplateRows(projectId, standardVersionId) {
    const result = await this.pool.query(`
      SELECT psi.standard_item_id,
             psi.item_code_snapshot,
             psi.standard_number_snapshot,
             psi.response_requirement_snapshot AS response_requirement,
             sv.version AS standard_version, s.code AS standard_code, s.name AS standard_name
      FROM project_standard_items psi
      JOIN standard_items si ON si.id = psi.standard_item_id
      JOIN standard_versions sv ON sv.id = si.standard_version_id
      JOIN standards s ON s.id = sv.standard_id
      JOIN standard_chapters sc ON sc.id = si.chapter_id
      WHERE psi.project_id = $1
        AND si.standard_version_id = $2
        AND psi.response_requirement_snapshot = 'required'
      ORDER BY COALESCE(sc.sort_order, 0), sc.code, psi.standard_number_snapshot`,
    [ projectId, standardVersionId ]);
    return result.rows;
  }

  async listTemplateRows(projectId, branchId, standardVersionId) {
    const result = await this.pool.query(`
      SELECT psi.standard_item_id, psi.item_code_snapshot,
             psi.standard_number_snapshot,
             psi.response_requirement_snapshot AS response_requirement,
             sv.version AS standard_version, s.code AS standard_code, s.name AS standard_name,
             psa.clause_assignment AS assignment_text,
             COALESCE(psa.assignment_details, '[]'::jsonb) AS assignment_details,
             psa.compliance_description,
             psa.actual_evidence,
             COALESCE(psa.applicability, 'unspecified') AS applicability,
             COALESCE(psa.status, 'unassessed') AS answer_status,
             psa.answer_notes
      FROM project_standard_items psi
      JOIN standard_items si ON si.id = psi.standard_item_id
      JOIN standard_versions sv ON sv.id = si.standard_version_id
      JOIN standards s ON s.id = sv.standard_id
      JOIN standard_chapters sc ON sc.id = si.chapter_id
      LEFT JOIN project_standard_answers psa
        ON psa.project_id = psi.project_id
        AND psa.standard_item_id = psi.standard_item_id
        AND psa.cloud_center_id = $2
      WHERE psi.project_id = $1
        AND si.standard_version_id = $3
        AND psi.response_requirement_snapshot = 'required'
      ORDER BY COALESCE(sc.sort_order, 0), sc.code, psi.standard_number_snapshot`,
    [ projectId, branchId, standardVersionId ]);
    return result.rows;
  }

  async getAnswerPage({ projectId, standardVersionId, branchId, search = '', chapterCode = '', status = '', applicability = '', chapterPage = 1, chapterPageSize = '1' }) {
    const versionResult = await this.pool.query(`
      SELECT sv.id AS standard_version_id, sv.version, s.code AS standard_code,
             s.name AS standard_name, p.id AS project_id, p.name AS project_name
      FROM project_standard_versions psv
      JOIN standard_versions sv ON sv.id = psv.standard_version_id
      JOIN standards s ON s.id = sv.standard_id
      JOIN projects p ON p.id = psv.project_id
      WHERE psv.project_id = $1 AND psv.standard_version_id = $2`, [ projectId, standardVersionId ]);
    if (!versionResult.rowCount) return null;

    const chapterOptionsResult = await this.pool.query(`
      SELECT DISTINCT psi.chapter_code_snapshot AS code,
             COALESCE(sc.name, psi.chapter_code_snapshot) AS name,
             COALESCE(sc.sort_order, 0) AS sort_order
      FROM project_standard_items psi
      JOIN standard_items si ON si.id = psi.standard_item_id
      LEFT JOIN standard_chapters sc ON sc.id = si.chapter_id
      WHERE psi.project_id = $1
        AND si.standard_version_id = $2
        AND psi.response_requirement_snapshot = 'required'
      ORDER BY sort_order, psi.chapter_code_snapshot`, [ projectId, standardVersionId ]);

    const params = [ projectId, standardVersionId, branchId ];
    const predicates = [
      'psi.project_id = $1',
      'si.standard_version_id = $2',
      "psi.response_requirement_snapshot = 'required'",
    ];
    if (chapterCode) {
      params.push(chapterCode);
      predicates.push(`psi.chapter_code_snapshot = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      predicates.push(`(
        psi.standard_number_snapshot ILIKE $${params.length}
        OR psi.item_code_snapshot ILIKE $${params.length}
        OR COALESCE(psi.title_snapshot, '') ILIKE $${params.length}
        OR psi.content_snapshot ILIKE $${params.length}
        OR COALESCE(psi.explanation_snapshot, '') ILIKE $${params.length}
      )`);
    }
    if ([ 'satisfied', 'partially_satisfied', 'not_satisfied', 'unassessed' ].includes(status)) {
      params.push(status);
      predicates.push(`COALESCE(psa.status, 'unassessed') = $${params.length}`);
    }
    if ([ 'applicable', 'not_applicable', 'unspecified' ].includes(applicability)) {
      params.push(applicability);
      predicates.push(`COALESCE(psa.applicability, 'unspecified') = $${params.length}`);
    }
    const where = predicates.join(' AND ');
    const chapterResult = await this.pool.query(`
      SELECT psi.chapter_code_snapshot AS code, sc.id AS chapter_id,
             COALESCE(sc.name, psi.chapter_code_snapshot) AS name,
             COALESCE(sc.sort_order, 0) AS sort_order,
             count(*)::integer AS item_count
      FROM project_standard_items psi
      JOIN standard_items si ON si.id = psi.standard_item_id
      LEFT JOIN standard_chapters sc ON sc.id = si.chapter_id
      LEFT JOIN project_standard_answers psa
        ON psa.project_id = psi.project_id
        AND psa.standard_item_id = psi.standard_item_id
        AND psa.cloud_center_id = $3
      WHERE ${where}
      GROUP BY psi.chapter_code_snapshot, sc.id, sc.name, sc.sort_order
      ORDER BY COALESCE(sc.sort_order, 0), psi.chapter_code_snapshot`, params);

    const filteredChapters = chapterResult.rows;
    const totalItems = filteredChapters.reduce((sum, chapter) => sum + chapter.item_count, 0);
    const pageSizeValue = [ '1', '2', '5', '10', '20', 'all' ].includes(String(chapterPageSize)) ? String(chapterPageSize) : '1';
    const normalizedPageSize = pageSizeValue === 'all' ? Math.max(1, filteredChapters.length) : Number(pageSizeValue);
    const pageCount = Math.max(1, Math.ceil(filteredChapters.length / normalizedPageSize));
    const currentPage = Math.min(Math.max(1, Number(chapterPage) || 1), pageCount);
    const chapterOffset = (currentPage - 1) * normalizedPageSize;
    const chapters = filteredChapters.slice(chapterOffset, chapterOffset + normalizedPageSize);
    const chapterCodes = chapters.map(chapter => chapter.code);
    let items = { rows: [] };
    if (chapterCodes.length) {
      const dataParams = [ ...params, chapterCodes ];
      items = await this.pool.query(`
        SELECT psi.standard_item_id, si.chapter_id, psi.standard_number_snapshot,
               psi.item_code_snapshot, psi.title_snapshot AS title,
               psi.explanation_snapshot, psi.content_snapshot,
               psi.chapter_code_snapshot, psi.heading_path_snapshot,
               psi.response_requirement_snapshot AS response_requirement,
               COALESCE(sc.name, psi.chapter_code_snapshot) AS chapter_name,
               COALESCE(psa.compliance_description, '') AS compliance_description,
               COALESCE(psa.actual_evidence, '') AS actual_evidence,
               COALESCE(psa.answer_notes, '') AS answer_notes,
               COALESCE(psa.applicability, 'unspecified') AS applicability,
               COALESCE(psa.status, 'unassessed') AS answer_status,
               COALESCE(psa.id::text, '') AS answer_id,
               psa.updated_at
        FROM project_standard_items psi
        JOIN standard_items si ON si.id = psi.standard_item_id
        LEFT JOIN standard_chapters sc ON sc.id = si.chapter_id
        LEFT JOIN project_standard_answers psa
          ON psa.project_id = psi.project_id
          AND psa.standard_item_id = psi.standard_item_id
          AND psa.cloud_center_id = $3
        WHERE ${where} AND psi.chapter_code_snapshot = ANY($${dataParams.length}::text[])
        ORDER BY COALESCE(sc.sort_order, 0), psi.chapter_code_snapshot,
                 psi.standard_number_snapshot`, dataParams);
    }

    const summaryResult = await this.pool.query(`
      SELECT count(*)::integer AS total_count,
             count(*) FILTER (WHERE
               btrim(COALESCE(psa.compliance_description, '')) <> ''
               OR btrim(COALESCE(psa.actual_evidence, '')) <> ''
               OR COALESCE(psa.applicability, 'unspecified') <> 'unspecified'
               OR COALESCE(psa.status, 'unassessed') <> 'unassessed'
               OR btrim(COALESCE(psa.answer_notes, '')) <> ''
             )::integer AS answered_count,
             count(*) FILTER (WHERE COALESCE(psa.status, 'unassessed') = 'satisfied')::integer AS satisfied_count,
             count(*) FILTER (WHERE COALESCE(psa.status, 'unassessed') = 'partially_satisfied')::integer AS partially_satisfied_count,
             count(*) FILTER (WHERE COALESCE(psa.status, 'unassessed') = 'not_satisfied')::integer AS not_satisfied_count
      FROM project_standard_items psi
      JOIN standard_items si ON si.id = psi.standard_item_id
      LEFT JOIN project_standard_answers psa
        ON psa.project_id = psi.project_id
        AND psa.standard_item_id = psi.standard_item_id
        AND psa.cloud_center_id = $3
      WHERE psi.project_id = $1
        AND si.standard_version_id = $2
        AND psi.response_requirement_snapshot = 'required'`, [ projectId, standardVersionId, branchId ]);

    return {
      project: versionResult.rows[0],
      chapters,
      chapterOptions: chapterOptionsResult.rows,
      items: items.rows,
      summary: summaryResult.rows[0],
      pagination: {
        page: currentPage,
        pageSize: pageSizeValue,
        pageCount,
        firstChapter: filteredChapters.length ? chapterOffset + 1 : 0,
        lastChapter: Math.min(chapterOffset + normalizedPageSize, filteredChapters.length),
        totalChapters: filteredChapters.length,
        totalItems,
      },
      filters: {
        search,
        chapterCode,
        status,
        applicability: [ 'applicable', 'not_applicable', 'unspecified' ].includes(applicability) ? applicability : '',
      },
    };
  }

  async getStandardItemContext(projectId, branchId, standardItemId) {
    const result = await this.pool.query(`
      SELECT psi.standard_item_id, psi.response_requirement_snapshot
      FROM project_standard_items psi
      JOIN project_cloud_centers pcc ON pcc.project_id = psi.project_id
      WHERE psi.project_id = $1
        AND pcc.cloud_center_id = $2
        AND psi.standard_item_id = $3`, [ projectId, branchId, standardItemId ]);
    return result.rows[0] || null;
  }

  async saveAnswer({ projectId, branchId, standardItemId, complianceDescription, actualEvidence, applicability, status, answerNotes, ownerUserId }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(`
        INSERT INTO project_standard_answers
          (project_id, standard_item_id, cloud_center_id, compliance_description,
           actual_evidence, applicability, status, answer_notes, owner_user_id, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
        ON CONFLICT (project_id, standard_item_id, cloud_center_id)
          WHERE cloud_center_id IS NOT NULL DO UPDATE SET
          compliance_description = EXCLUDED.compliance_description,
          actual_evidence = EXCLUDED.actual_evidence,
          applicability = EXCLUDED.applicability,
          status = EXCLUDED.status,
          answer_notes = EXCLUDED.answer_notes,
          owner_user_id = EXCLUDED.owner_user_id,
          updated_at = now()
        RETURNING *`, [
        projectId, standardItemId, branchId,
        complianceDescription || null, actualEvidence || null,
        applicability, status, answerNotes || null, ownerUserId || null,
      ]);
      const { AnswerEvidenceDescriptorRepository } = require('./answerEvidenceDescriptors');
      await new AnswerEvidenceDescriptorRepository(this.pool)
        .syncForAnswer(client, {
          answerId: result.rows[0].id,
          projectId,
          cloudCenterId: branchId,
          value: actualEvidence,
        });
      await client.query('COMMIT');
      return result.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

module.exports = { ProjectBranchAnswerRepository };
