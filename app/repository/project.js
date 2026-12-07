'use strict';

const { DEFAULT_EVIDENCE_CATEGORIES } = require('../lib/evidenceCategories');

class ProjectRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async listProjects(userId) {
    const result = await this.pool.query(`
      SELECT p.id, p.name, p.status, p.source_project_id, sp.name AS source_project_name,
             COALESCE((
               SELECT string_agg(admin_user.display_name, '、' ORDER BY admin_user.display_name, admin_user.username)
               FROM user_roles admin_ur
               JOIN roles admin_role ON admin_role.id = admin_ur.role_id
                 AND admin_role.code = 'project_admin' AND admin_role.scope = 'project'
               JOIN users admin_user ON admin_user.id = admin_ur.user_id AND admin_user.is_active = true
               WHERE admin_ur.project_id = p.id
             ), '') AS project_admin_names,
             count(DISTINCT psv.standard_version_id)::integer AS standard_version_count,
             count(DISTINCT pcc.cloud_center_id)::integer AS cloud_center_count
      FROM projects p
      LEFT JOIN projects sp ON sp.id = p.source_project_id
      LEFT JOIN project_standard_versions psv ON psv.project_id = p.id
      LEFT JOIN project_cloud_centers pcc ON pcc.project_id = p.id
      WHERE EXISTS (
        SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
        WHERE ur.user_id = $1 AND ur.project_id IS NULL
          AND r.code IN ('system_admin', 'audit_admin', 'security_admin')
      ) OR EXISTS (
        SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
        WHERE ur.user_id = $1 AND ur.project_id = p.id
          AND r.code IN ('project_admin', 'operator')
      )
      GROUP BY p.id, sp.name
      ORDER BY p.created_at DESC`, [ userId ]);
    return result.rows;
  }

  async listActiveUsers() {
    const result = await this.pool.query(`
      SELECT id, username, display_name FROM users
      WHERE is_active = true ORDER BY display_name, username`);
    return result.rows;
  }

  async createProject({ name, projectManagerId, sourceProjectId }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      let source = null;
      if (sourceProjectId) {
        const sourceResult = await client.query('SELECT * FROM projects WHERE id = $1', [ sourceProjectId ]);
        if (!sourceResult.rowCount) {
          const error = new Error('所选来源项目不存在');
          error.code = 'INVALID_SOURCE_PROJECT';
          throw error;
        }
        source = sourceResult.rows[0];
      }
      const created = await client.query(`
        INSERT INTO projects (code, name, project_manager_id, source_project_id)
        VALUES ('PRJ-' || upper(replace(gen_random_uuid()::text, '-', '')), $1, $2, $3) RETURNING *`,
      [ name, projectManagerId || null, sourceProjectId || null ]);
      const project = created.rows[0];
      if (source) await this.cloneProjectContents(client, source.id, project.id);
      await this.ensureDefaultEvidenceCategories(client, project.id);
      if (projectManagerId) {
        await client.query(`
          INSERT INTO user_roles (user_id, role_id, project_id)
          SELECT $1, id, $2 FROM roles WHERE code = 'project_admin'
          ON CONFLICT DO NOTHING`, [ projectManagerId, project.id ]);
      }
      await client.query('COMMIT');
      return project;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async ensureDefaultEvidenceCategories(client, projectId) {
    for (const category of DEFAULT_EVIDENCE_CATEGORIES) {
      await client.query(`
        INSERT INTO evidence_categories
          (project_id, code, name, description, sort_order, is_periodic)
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (project_id, code) DO NOTHING`, [
        projectId, category.code, category.name, category.description,
        category.sortOrder, category.isPeriodic,
      ]);
    }
  }

  async cloneProjectContents(client, sourceProjectId, targetProjectId) {
    await client.query(`
      INSERT INTO project_standard_versions (project_id, standard_version_id, snapshot_at)
      SELECT $2, standard_version_id, snapshot_at FROM project_standard_versions
      WHERE project_id = $1 ON CONFLICT DO NOTHING`, [ sourceProjectId, targetProjectId ]);
    await client.query(`
      INSERT INTO project_standard_items (project_id, standard_item_id, standard_number_snapshot,
        item_code_snapshot, title_snapshot, explanation_snapshot, content_snapshot, chapter_code_snapshot, heading_path_snapshot, snapshotted_at)
      SELECT $2, standard_item_id, standard_number_snapshot, item_code_snapshot, title_snapshot,
        explanation_snapshot, content_snapshot, chapter_code_snapshot, heading_path_snapshot, snapshotted_at
      FROM project_standard_items WHERE project_id = $1 ON CONFLICT DO NOTHING`, [ sourceProjectId, targetProjectId ]);
    await client.query(`
      INSERT INTO project_cloud_centers (project_id, cloud_center_id, owner_user_id)
      SELECT $2, cloud_center_id, owner_user_id FROM project_cloud_centers
      WHERE project_id = $1 ON CONFLICT DO NOTHING`, [ sourceProjectId, targetProjectId ]);
    await client.query(`
      INSERT INTO chapter_responsibilities (project_id, chapter_id, user_id, assigned_by, created_at)
      SELECT $2, chapter_id, user_id, assigned_by, created_at FROM chapter_responsibilities
      WHERE project_id = $1 ON CONFLICT DO NOTHING`, [ sourceProjectId, targetProjectId ]);
    await client.query(`
      INSERT INTO user_roles (user_id, role_id, project_id, created_at)
      SELECT user_id, role_id, $2, created_at FROM user_roles
      WHERE project_id = $1 ON CONFLICT DO NOTHING`, [ sourceProjectId, targetProjectId ]);

    const answers = await client.query(`
      SELECT id, standard_item_id, cloud_center_id, applicability,
             status, actual_evidence, answer_notes, owner_user_id,
             is_key, clause_assignment, assignment_details,
             compliance_description, pending_evidence, responsible_text, updated_at
      FROM project_standard_answers WHERE project_id = $1`, [ sourceProjectId ]);
    const answerMap = new Map();
    for (const answer of answers.rows) {
      const inserted = await client.query(`
        INSERT INTO project_standard_answers
          (project_id, standard_item_id, cloud_center_id, applicability,
           status, actual_evidence, answer_notes, owner_user_id,
           is_key, clause_assignment, assignment_details,
           compliance_description, pending_evidence, responsible_text, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13, $14, $15)
        ON CONFLICT DO NOTHING RETURNING id`,
      [ targetProjectId, answer.standard_item_id, answer.cloud_center_id, answer.applicability,
        answer.status, answer.actual_evidence,
        answer.answer_notes, answer.owner_user_id,
        answer.is_key, answer.clause_assignment, JSON.stringify(answer.assignment_details || []),
        answer.compliance_description, answer.pending_evidence, answer.responsible_text,
        answer.updated_at ]);
      if (inserted.rowCount) answerMap.set(answer.id, inserted.rows[0].id);
    }

    const evidences = await client.query(`
      SELECT id, code, name, storage_key, source_url, content_hash, metadata, created_by, created_at
      FROM evidence_materials WHERE project_id = $1`, [ sourceProjectId ]);
    const evidenceMap = new Map();
    for (const evidence of evidences.rows) {
      const inserted = await client.query(`
        INSERT INTO evidence_materials
          (project_id, code, name, storage_key, source_url, content_hash, metadata, created_by, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [ targetProjectId, evidence.code, evidence.name, evidence.storage_key, evidence.source_url, evidence.content_hash, evidence.metadata, evidence.created_by, evidence.created_at ]);
      evidenceMap.set(evidence.id, inserted.rows[0].id);
    }
    const links = await client.query(`
      SELECT ae.answer_id, ae.evidence_id
      FROM answer_evidence ae JOIN project_standard_answers a ON a.id = ae.answer_id
      WHERE a.project_id = $1`, [ sourceProjectId ]);
    for (const link of links.rows) {
      if (answerMap.has(link.answer_id) && evidenceMap.has(link.evidence_id)) {
        await client.query('INSERT INTO answer_evidence (answer_id, evidence_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [ answerMap.get(link.answer_id), evidenceMap.get(link.evidence_id) ]);
      }
    }
  }

  async getProjectDetail(projectId) {
    const projectResult = await this.pool.query(`
      SELECT p.*, source_project.name AS source_project_name, u.display_name AS project_manager_name FROM projects p
      LEFT JOIN users u ON u.id = p.project_manager_id
      LEFT JOIN projects source_project ON source_project.id = p.source_project_id
      WHERE p.id = $1`, [ projectId ]);
    if (!projectResult.rowCount) return null;
    const versions = await this.pool.query(`
      SELECT psv.snapshot_at, sv.id, sv.version, s.code AS standard_code, s.name AS standard_name,
             count(psi.standard_item_id)::integer AS item_count,
             count(psi.standard_item_id) FILTER (
               WHERE psi.response_requirement_snapshot = 'required'
             )::integer AS response_required_count,
             count(psi.standard_item_id) FILTER (
               WHERE psi.response_requirement_snapshot = 'not_required'
             )::integer AS response_not_required_count,
             count(DISTINCT psa.standard_item_id) FILTER (
               WHERE psa.id IS NOT NULL
                 AND psi.response_requirement_snapshot = 'required'
             )::integer AS answered_count,
             count(DISTINCT psa.standard_item_id) FILTER (
               WHERE psa.status = 'satisfied'
                 AND psi.response_requirement_snapshot = 'required'
             )::integer AS satisfied_count,
             count(DISTINCT psa.standard_item_id) FILTER (
               WHERE psa.status = 'partially_satisfied'
                 AND psi.response_requirement_snapshot = 'required'
             )::integer AS partially_satisfied_count,
             count(DISTINCT psa.standard_item_id) FILTER (
               WHERE psa.status = 'not_satisfied'
                 AND psi.response_requirement_snapshot = 'required'
             )::integer AS not_satisfied_count,
             (SELECT count(*)::integer FROM standard_items library_item
              WHERE library_item.standard_version_id = sv.id) AS library_item_count,
             (SELECT count(*)::integer
              FROM project_standard_items stale
              JOIN standard_items source ON source.id = stale.standard_item_id
              JOIN standard_chapters chapter ON chapter.id = source.chapter_id
              WHERE stale.project_id = psv.project_id AND source.standard_version_id = sv.id
                AND (stale.standard_number_snapshot IS DISTINCT FROM source.standard_number
                  OR stale.item_code_snapshot IS DISTINCT FROM source.item_code
                  OR stale.title_snapshot IS DISTINCT FROM source.title
                  OR COALESCE(stale.explanation_snapshot, '') IS DISTINCT FROM COALESCE(source.explanation, '')
                  OR stale.content_snapshot IS DISTINCT FROM source.content
                  OR stale.chapter_code_snapshot IS DISTINCT FROM chapter.code
                  OR stale.heading_path_snapshot IS DISTINCT FROM source.heading_path
                  OR stale.response_requirement_snapshot IS DISTINCT FROM source.response_requirement)) AS stale_count
      FROM project_standard_versions psv
      JOIN standard_versions sv ON sv.id = psv.standard_version_id
      JOIN standards s ON s.id = sv.standard_id
      LEFT JOIN project_standard_items psi ON psi.project_id = psv.project_id AND psi.standard_item_id IN (SELECT id FROM standard_items WHERE standard_version_id = sv.id)
      LEFT JOIN project_standard_answers psa ON psa.project_id = psv.project_id
        AND psa.standard_item_id = psi.standard_item_id AND psa.cloud_center_id IS NULL
      WHERE psv.project_id = $1
      GROUP BY psv.project_id, psv.snapshot_at, sv.id, s.id
      ORDER BY s.code, sv.version`, [ projectId ]);
    versions.rows = versions.rows.map(version => ({
      ...version,
      snapshot_outdated: Number(version.stale_count || 0) > 0
        || Number(version.library_item_count || 0) > Number(version.item_count || 0),
      snapshot_missing_count: Math.max(0, Number(version.library_item_count || 0) - Number(version.item_count || 0)),
    }));
    return { project: projectResult.rows[0], versions: versions.rows, items: [] };
  }

  async getProjectAnswerOverview(projectId) {
    const projectResult = await this.pool.query(`
      SELECT id, name FROM projects WHERE id = $1`, [ projectId ]);
    if (!projectResult.rowCount) return null;
    const versions = await this.pool.query(`
      SELECT sv.id AS standard_version_id, sv.version, s.code AS standard_code,
             s.name AS standard_name, s.standard_type,
             count(psi.standard_item_id)::integer AS item_count,
             count(psi.standard_item_id) FILTER (
               WHERE psi.response_requirement_snapshot = 'required'
             )::integer AS response_required_count,
             count(psi.standard_item_id) FILTER (
               WHERE psi.response_requirement_snapshot = 'not_required'
             )::integer AS response_not_required_count,
             count(DISTINCT psa.standard_item_id) FILTER (
               WHERE psa.id IS NOT NULL
                 AND psi.response_requirement_snapshot = 'required'
             )::integer AS answered_count,
             count(DISTINCT psa.standard_item_id) FILTER (
               WHERE psa.status = 'satisfied'
                 AND psi.response_requirement_snapshot = 'required'
             )::integer AS satisfied_count,
             count(DISTINCT psa.standard_item_id) FILTER (
               WHERE psa.status = 'partially_satisfied'
                 AND psi.response_requirement_snapshot = 'required'
             )::integer AS partially_satisfied_count,
             count(DISTINCT psa.standard_item_id) FILTER (
               WHERE psa.status = 'not_satisfied'
                 AND psi.response_requirement_snapshot = 'required'
             )::integer AS not_satisfied_count,
             (SELECT count(*)::integer FROM standard_items library_item
              WHERE library_item.standard_version_id = sv.id) AS library_item_count,
             (SELECT count(*)::integer
              FROM project_standard_items stale
              JOIN standard_items source ON source.id = stale.standard_item_id
              JOIN standard_chapters chapter ON chapter.id = source.chapter_id
              WHERE stale.project_id = psv.project_id AND source.standard_version_id = sv.id
                AND (stale.standard_number_snapshot IS DISTINCT FROM source.standard_number
                  OR stale.item_code_snapshot IS DISTINCT FROM source.item_code
                  OR stale.title_snapshot IS DISTINCT FROM source.title
                  OR COALESCE(stale.explanation_snapshot, '') IS DISTINCT FROM COALESCE(source.explanation, '')
                  OR stale.content_snapshot IS DISTINCT FROM source.content
                  OR stale.chapter_code_snapshot IS DISTINCT FROM chapter.code
                  OR stale.heading_path_snapshot IS DISTINCT FROM source.heading_path
                  OR stale.response_requirement_snapshot IS DISTINCT FROM source.response_requirement)) AS stale_count
      FROM project_standard_versions psv
      JOIN standard_versions sv ON sv.id = psv.standard_version_id
      JOIN standards s ON s.id = sv.standard_id
      LEFT JOIN project_standard_items psi ON psi.project_id = psv.project_id
        AND psi.standard_item_id IN (SELECT id FROM standard_items WHERE standard_version_id = sv.id)
      LEFT JOIN project_standard_answers psa ON psa.project_id = psv.project_id
        AND psa.standard_item_id = psi.standard_item_id AND psa.cloud_center_id IS NULL
      WHERE psv.project_id = $1
      GROUP BY sv.id, s.id, psv.project_id
      ORDER BY s.code, sv.version`, [ projectId ]);
    return {
      project: projectResult.rows[0],
      standards: versions.rows.map(version => ({
        ...version,
        snapshot_outdated: Number(version.stale_count || 0) > 0
          || Number(version.library_item_count || 0) > Number(version.item_count || 0),
        snapshot_missing_count: Math.max(0, Number(version.library_item_count || 0) - Number(version.item_count || 0)),
      })),
    };
  }

  async getProjectStandardAnswers({ projectId, standardVersionId, search = '', chapterCode = '', status = '', applicability = '', sortBy = 'standardNumber', sortDirection = 'asc', chapterPage = 1, chapterPageSize = '1' }) {
    const versionResult = await this.pool.query(`
      SELECT sv.id AS standard_version_id, sv.version, s.code AS standard_code,
             s.name AS standard_name, s.standard_type, p.id AS project_id, p.name AS project_name
      FROM project_standard_versions psv
      JOIN standard_versions sv ON sv.id = psv.standard_version_id
      JOIN standards s ON s.id = sv.standard_id
      JOIN projects p ON p.id = psv.project_id
      WHERE psv.project_id = $1 AND psv.standard_version_id = $2`, [ projectId, standardVersionId ]);
    if (!versionResult.rowCount) return null;
    const validSorts = {
      standardNumber: 'psi.standard_number_snapshot',
      itemCode: 'psi.item_code_snapshot',
      chapter: 'psi.chapter_code_snapshot',
      status: "COALESCE(psa.status, 'unassessed')",
    };
    const orderBy = validSorts[sortBy] || validSorts.standardNumber;
    const direction = sortDirection === 'desc' ? 'DESC' : 'ASC';
    const chapterOptionsResult = await this.pool.query(`
      SELECT DISTINCT psi.chapter_code_snapshot AS code,
             COALESCE(sc.name, psi.chapter_code_snapshot) AS name,
             COALESCE(sc.sort_order, 0) AS sort_order
      FROM project_standard_items psi
      JOIN standard_items si ON si.id = psi.standard_item_id
      LEFT JOIN standard_chapters sc ON sc.id = si.chapter_id
      WHERE psi.project_id = $1 AND si.standard_version_id = $2
      ORDER BY sort_order, psi.chapter_code_snapshot`, [ projectId, standardVersionId ]);
    const params = [ projectId, standardVersionId ];
    const predicates = [ 'psi.project_id = $1', 'si.standard_version_id = $2' ];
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
        OR psi.heading_path_snapshot::text ILIKE $${params.length}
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
      LEFT JOIN project_standard_answers psa ON psa.project_id = psi.project_id
        AND psa.standard_item_id = psi.standard_item_id AND psa.cloud_center_id IS NULL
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
      SELECT psi.standard_item_id, si.chapter_id, psi.standard_number_snapshot, psi.item_code_snapshot,
             psi.content_snapshot,
             psi.explanation_snapshot, psi.chapter_code_snapshot, psi.heading_path_snapshot,
             psi.response_requirement_snapshot AS response_requirement,
             psi.title_snapshot AS title, COALESCE(sc.name, psi.chapter_code_snapshot) AS chapter_name,
             COALESCE(psa.is_key, false) AS is_key,
             COALESCE(psa.clause_assignment, '') AS clause_assignment,
             COALESCE(psa.assignment_details, '[]'::jsonb) AS assignment_details,
             COALESCE(psa.compliance_description, '') AS compliance_description,
             COALESCE(psa.pending_evidence, '') AS pending_evidence,
             COALESCE(psa.responsible_text, '') AS responsible_text,
             COALESCE(psa.applicability, 'unspecified') AS applicability,
             COALESCE(psa.status, 'unassessed') AS answer_status,
             COALESCE(psa.actual_evidence, '') AS actual_evidence,
             COALESCE(psa.answer_notes, '') AS answer_notes,
             COALESCE(psa.id::text, '') AS answer_id,
             COALESCE((
               SELECT jsonb_agg(jsonb_build_object(
                 'id', e.id, 'name', e.name,
                 'status', e.status,
                 'originalFilename', v.original_filename
               ) ORDER BY e.name)
               FROM answer_evidence ae
               JOIN evidence_materials e ON e.id = ae.evidence_id
               JOIN evidence_versions v ON v.id = ae.evidence_version_id
               WHERE ae.answer_id = psa.id
             ), '[]'::jsonb) AS linked_evidence
      FROM project_standard_items psi
      JOIN standard_items si ON si.id = psi.standard_item_id
      LEFT JOIN standard_chapters sc ON sc.id = si.chapter_id
      LEFT JOIN project_standard_answers psa ON psa.project_id = psi.project_id
        AND psa.standard_item_id = psi.standard_item_id AND psa.cloud_center_id IS NULL
      WHERE ${where} AND psi.chapter_code_snapshot = ANY($${dataParams.length}::text[])
      ORDER BY COALESCE(sc.sort_order, 0), psi.chapter_code_snapshot, ${orderBy} ${direction}, psi.standard_number_snapshot ASC`, dataParams);
    }
    const chapterIds = chapters.map(chapter => chapter.chapter_id).filter(Boolean);
    const semanticSummaryRows = chapterIds.length ? (await this.pool.query(`
      SELECT chapter_id, count(*)::integer AS pending_count,
             count(*) FILTER (WHERE ai_result->>'semanticRelation' = 'same_check')::integer AS same_check_count
      FROM supervision_joint_reviews
      WHERE project_id = $1 AND chapter_id = ANY($2::uuid[])
        AND review_type = 'semantic_duplicate'
        AND human_decision IS NULL
      GROUP BY chapter_id`, [ projectId, chapterIds ])).rows : [];
    const semanticByChapter = new Map(semanticSummaryRows.map(row => [ String(row.chapter_id), row ]));
    const chaptersWithReviews = chapters.map(chapter => ({
      ...chapter,
      semantic_pending_count: Number(semanticByChapter.get(String(chapter.chapter_id))?.pending_count || 0),
      semantic_same_check_count: Number(semanticByChapter.get(String(chapter.chapter_id))?.same_check_count || 0),
    }));
    return {
      project: versionResult.rows[0],
      chapters: chaptersWithReviews,
      chapterOptions: chapterOptionsResult.rows,
      items: items.rows,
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
      search, chapterCode, status,
      applicability: [ 'applicable', 'not_applicable', 'unspecified' ].includes(applicability) ? applicability : '',
      sortBy: validSorts[sortBy] ? sortBy : 'standardNumber',
      sortDirection: direction.toLowerCase(),
    },
    };
  }

  async getProjectAnswerEvidenceBrowser({ projectId, standardVersionId, answerId }) {
    const context = await this.pool.query(`
      SELECT pa.id AS answer_id, pa.actual_evidence, pa.compliance_description,
             psi.standard_item_id, psi.standard_number_snapshot, psi.item_code_snapshot,
             psi.title_snapshot, psi.chapter_code_snapshot,
             COALESCE(sc.name, psi.chapter_code_snapshot) AS chapter_name,
             si.standard_version_id, p.id AS project_id, p.name AS project_name,
             s.code AS standard_code, s.name AS standard_name, sv.version
      FROM project_standard_answers pa
      JOIN project_standard_items psi ON psi.project_id = pa.project_id
        AND psi.standard_item_id = pa.standard_item_id
      JOIN standard_items si ON si.id = psi.standard_item_id
      JOIN project_standard_versions psv ON psv.project_id = pa.project_id
        AND psv.standard_version_id = si.standard_version_id
      JOIN standard_versions sv ON sv.id = si.standard_version_id
      JOIN standards s ON s.id = sv.standard_id
      JOIN projects p ON p.id = pa.project_id
      LEFT JOIN standard_chapters sc ON sc.id = si.chapter_id
      WHERE pa.project_id = $1 AND pa.id = $3 AND pa.cloud_center_id IS NULL
        AND si.standard_version_id = $2`, [ projectId, standardVersionId, answerId ]);
    if (!context.rowCount) return null;

    const items = await this.pool.query(`
      SELECT d.id AS descriptor_id, d.ordinal, d.value,
             COALESCE(l.evidence_id, r.evidence_id) AS evidence_id,
             COALESCE(l.evidence_version_id, r.evidence_version_id) AS evidence_version_id,
             COALESCE(l.evidence_category_id, r.evidence_category_id) AS evidence_category_id,
             e.name AS evidence_name, e.topic AS evidence_topic, e.status AS evidence_status,
             v.original_filename, b.size_bytes, b.mime_type,
             fc.name AS folder_name, fc.code AS folder_code
      FROM answer_evidence_descriptors d
      LEFT JOIN descriptor_evidence_links l ON l.descriptor_id = d.id
      LEFT JOIN descriptor_evidence_rules r
        ON r.project_id = d.project_id AND r.normalized_value = d.normalized_value
       AND r.cloud_center_id IS NOT DISTINCT FROM d.cloud_center_id
       AND l.descriptor_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM descriptor_evidence_rule_exclusions x WHERE x.descriptor_id = d.id)
      LEFT JOIN evidence_materials e ON e.id = COALESCE(l.evidence_id, r.evidence_id)
      LEFT JOIN evidence_versions v ON v.id = COALESCE(l.evidence_version_id, r.evidence_version_id)
      LEFT JOIN evidence_blobs b ON b.id = v.blob_id
      LEFT JOIN evidence_categories fc ON fc.id = COALESCE(l.evidence_category_id, r.evidence_category_id)
      WHERE d.project_id = $1 AND d.answer_id = $2 AND d.is_active = true
        AND (
          (e.id IS NOT NULL AND e.project_id = $1)
          OR (fc.id IS NOT NULL AND fc.project_id = $1)
        )
      ORDER BY d.ordinal, d.id`, [ projectId, answerId ]);
    return { context: context.rows[0], items: items.rows };
  }

  async updateProjectName(projectId, name) {
    const result = await this.pool.query(`
      UPDATE projects SET name = $2, updated_at = now()
      WHERE id = $1
      RETURNING id, name, status, source_project_id, project_manager_id, updated_at`,
    [ projectId, name ]);
    return result.rows[0] || null;
  }

  async listUserResponsibleChapterIds(projectId, userId) {
    const result = await this.pool.query(`
      SELECT chapter_id
      FROM chapter_responsibilities
      WHERE project_id = $1 AND user_id = $2`, [ projectId, userId ]);
    return result.rows.map(row => String(row.chapter_id));
  }

  async isUserResponsibleForStandardItem({ projectId, standardItemId, userId }) {
    const result = await this.pool.query(`
      SELECT 1
      FROM project_standard_items psi
      JOIN standard_items si ON si.id = psi.standard_item_id
      JOIN chapter_responsibilities cr
        ON cr.project_id = psi.project_id AND cr.chapter_id = si.chapter_id
      WHERE psi.project_id = $1 AND psi.standard_item_id = $2 AND cr.user_id = $3
      LIMIT 1`, [ projectId, standardItemId, userId ]);
    return result.rowCount > 0;
  }

  async getProjectManageDetail(projectId) {
    const detail = await this.getProjectDetail(projectId);
    if (!detail) return null;
    const members = await this.pool.query(`
      SELECT u.id, u.username, u.display_name, u.is_active,
             COALESCE(json_agg(json_build_object('code', r.code, 'name', r.name) ORDER BY r.code)
               FILTER (WHERE r.code IS NOT NULL), '[]'::json) AS roles,
             bool_or(r.code = 'project_admin') AS is_project_admin
      FROM users u
      JOIN user_roles ur ON ur.user_id = u.id AND ur.project_id = $1
      JOIN roles r ON r.id = ur.role_id AND r.scope = 'project'
      GROUP BY u.id
      ORDER BY u.is_active DESC, u.display_name, u.username`, [ projectId ]);
    const availableUsers = await this.pool.query(`
      SELECT id, username, display_name
      FROM users WHERE is_active = true ORDER BY display_name, username`);
    const projectUsers = await this.pool.query(`
      SELECT DISTINCT u.id, u.username, u.display_name
      FROM users u JOIN user_roles ur ON ur.user_id = u.id AND ur.project_id = $1
      JOIN roles r ON r.id = ur.role_id AND r.scope = 'project'
      WHERE u.is_active = true ORDER BY u.display_name, u.username`, [ projectId ]);
    const chapters = await this.pool.query(`
      SELECT sc.id, sc.code, sc.name, sc.sort_order,
             COALESCE(jsonb_agg(DISTINCT jsonb_build_object('id', u.id, 'username', u.username, 'displayName', u.display_name)
               ORDER BY jsonb_build_object('id', u.id, 'username', u.username, 'displayName', u.display_name)) FILTER (WHERE u.id IS NOT NULL), '[]'::jsonb) AS responsibles
      FROM standard_chapters sc
      LEFT JOIN chapter_responsibilities cr ON cr.project_id = $1 AND cr.chapter_id = sc.id
      LEFT JOIN users u ON u.id = cr.user_id
      WHERE EXISTS (
        SELECT 1 FROM standard_items si
        JOIN project_standard_items psi ON psi.standard_item_id = si.id AND psi.project_id = $1
        WHERE si.chapter_id = sc.id
      )
      GROUP BY sc.id
      ORDER BY sc.sort_order, sc.code`, [ projectId ]);
    const cloudCenters = await this.pool.query(`
      SELECT id, code, name,
             CASE center_type
               WHEN 'branch' THEN '分支机构'
               WHEN 'regional_branch' THEN '区域分支'
               WHEN 'subsidiary' THEN '子公司'
               WHEN 'functional_department' THEN '职能部门'
               WHEN 'project_office' THEN '项目部'
               WHEN 'other' THEN '其他'
               ELSE center_type
             END AS center_type
      FROM cloud_centers ORDER BY name, code`);
    const projectCloudCenters = await this.pool.query(`
      SELECT cc.id, cc.code, cc.name,
             CASE cc.center_type
               WHEN 'branch' THEN '分支机构'
               WHEN 'regional_branch' THEN '区域分支'
               WHEN 'subsidiary' THEN '子公司'
               WHEN 'functional_department' THEN '职能部门'
               WHEN 'project_office' THEN '项目部'
               WHEN 'other' THEN '其他'
               ELSE cc.center_type
             END AS center_type,
             pcc.owner_user_id
      FROM project_cloud_centers pcc
      JOIN cloud_centers cc ON cc.id = pcc.cloud_center_id
      WHERE pcc.project_id = $1 ORDER BY cc.name, cc.code`, [ projectId ]);
    const availableStandardVersions = await this.pool.query(`
      SELECT sv.id, sv.version, s.code AS standard_code, s.name AS standard_name,
             count(si.id)::integer AS item_count
      FROM standard_versions sv
      JOIN standards s ON s.id = sv.standard_id
      LEFT JOIN standard_items si ON si.standard_version_id = sv.id
      WHERE NOT EXISTS (
        SELECT 1 FROM project_standard_versions psv
        WHERE psv.project_id = $1 AND psv.standard_version_id = sv.id
      )
      GROUP BY sv.id, sv.version, s.code, s.name
      HAVING count(si.id) > 0
      ORDER BY s.code, sv.version`, [ projectId ]);
    return {
      ...detail,
      members: members.rows,
      availableUsers: availableUsers.rows,
      projectUsers: projectUsers.rows,
      chapters: chapters.rows,
      cloudCenters: cloudCenters.rows,
      projectCloudCenters: projectCloudCenters.rows,
      availableStandardVersions: availableStandardVersions.rows,
    };
  }

  async addProjectStandardVersion({ projectId, standardVersionId }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const project = await client.query('SELECT id FROM projects WHERE id = $1 FOR UPDATE', [ projectId ]);
      const version = await client.query(`
        SELECT sv.id
        FROM standard_versions sv
        WHERE sv.id = $1
          AND EXISTS (SELECT 1 FROM standard_items si WHERE si.standard_version_id = sv.id)
        FOR UPDATE`, [ standardVersionId ]);
      if (!project.rowCount || !version.rowCount) {
        const error = new Error('项目不存在或所选规范版本没有标准项');
        error.code = 'INVALID_STANDARD_VERSION';
        throw error;
      }
      await client.query(`
        INSERT INTO project_standard_versions (project_id, standard_version_id, snapshot_at)
        VALUES ($1, $2, now())
        ON CONFLICT DO NOTHING`, [ projectId, standardVersionId ]);
      await client.query(`
        INSERT INTO project_standard_items
          (project_id, standard_item_id, standard_number_snapshot, item_code_snapshot, title_snapshot,
           explanation_snapshot, content_snapshot, chapter_code_snapshot, heading_path_snapshot,
           response_requirement_snapshot, snapshotted_at)
        SELECT $1, si.id, si.standard_number, si.item_code, si.title,
               COALESCE(si.explanation, ''), si.content, sc.code, si.heading_path,
               si.response_requirement, now()
        FROM standard_items si
        JOIN standard_chapters sc ON sc.id = si.chapter_id
        WHERE si.standard_version_id = $2
        ON CONFLICT DO NOTHING`, [ projectId, standardVersionId ]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async previewProjectStandardVersionChanges(projectId, standardVersionId) {
    const baseline = await this.pool.query(`
      SELECT psv.project_id, psv.standard_version_id, psv.snapshot_at,
             s.code AS standard_code, s.name AS standard_name, sv.version
      FROM project_standard_versions psv
      JOIN standard_versions sv ON sv.id = psv.standard_version_id
      JOIN standards s ON s.id = sv.standard_id
      WHERE psv.project_id = $1 AND psv.standard_version_id = $2`, [ projectId, standardVersionId ]);
    if (!baseline.rowCount) {
      const error = new Error('该规范版次不在当前项目中');
      error.code = 'PROJECT_STANDARD_VERSION_NOT_FOUND';
      throw error;
    }
    const result = await this.pool.query(`
      SELECT si.id AS standard_item_id, psi.standard_item_id IS NULL AS is_added,
             COALESCE(psi.standard_number_snapshot, '') AS snapshot_standard_number,
             COALESCE(si.standard_number, '') AS latest_standard_number,
             COALESCE(psi.item_code_snapshot, '') AS snapshot_item_code,
             COALESCE(si.item_code, '') AS latest_item_code,
             COALESCE(psi.title_snapshot, '') AS snapshot_title,
             COALESCE(si.title, '') AS latest_title,
             COALESCE(psi.explanation_snapshot, '') AS snapshot_explanation,
             COALESCE(si.explanation, '') AS latest_explanation,
             COALESCE(psi.content_snapshot, '') AS snapshot_content,
             COALESCE(si.content, '') AS latest_content,
             COALESCE(psi.chapter_code_snapshot, '') AS snapshot_chapter_code,
             COALESCE(sc.code, '') AS latest_chapter_code,
             COALESCE(psi.heading_path_snapshot, '[]'::jsonb) AS snapshot_heading_path,
             COALESCE(si.heading_path, '[]'::jsonb) AS latest_heading_path,
             COALESCE(psi.response_requirement_snapshot, 'required') AS snapshot_response_requirement,
             si.response_requirement AS latest_response_requirement,
             psa.id IS NOT NULL AS has_answer
      FROM standard_items si
      JOIN standard_chapters sc ON sc.id = si.chapter_id
      LEFT JOIN project_standard_items psi
        ON psi.project_id = $1 AND psi.standard_item_id = si.id
      LEFT JOIN project_standard_answers psa
        ON psa.project_id = $1 AND psa.standard_item_id = si.id AND psa.cloud_center_id IS NULL
      WHERE si.standard_version_id = $2
        AND (
          psi.standard_item_id IS NULL
          OR psi.standard_number_snapshot IS DISTINCT FROM si.standard_number
          OR psi.item_code_snapshot IS DISTINCT FROM si.item_code
          OR psi.title_snapshot IS DISTINCT FROM si.title
          OR COALESCE(psi.explanation_snapshot, '') IS DISTINCT FROM COALESCE(si.explanation, '')
          OR psi.content_snapshot IS DISTINCT FROM si.content
          OR psi.chapter_code_snapshot IS DISTINCT FROM sc.code
          OR psi.heading_path_snapshot IS DISTINCT FROM si.heading_path
          OR psi.response_requirement_snapshot IS DISTINCT FROM si.response_requirement
        )
      ORDER BY sc.sort_order, si.standard_number, si.item_code`, [ projectId, standardVersionId ]);
    const total = await this.pool.query(
      'SELECT count(*)::integer AS count FROM standard_items WHERE standard_version_id = $1',
      [ standardVersionId ]
    );
    const fieldDefinitions = [
      [ 'standard_number', '标准编号', 'snapshot_standard_number', 'latest_standard_number' ],
      [ 'item_code', '条款编号', 'snapshot_item_code', 'latest_item_code' ],
      [ 'title', '标题', 'snapshot_title', 'latest_title' ],
      [ 'explanation', '条款说明', 'snapshot_explanation', 'latest_explanation' ],
      [ 'content', '标准内容', 'snapshot_content', 'latest_content' ],
      [ 'chapter_code', '章节编号', 'snapshot_chapter_code', 'latest_chapter_code' ],
      [ 'heading_path', '标题路径', 'snapshot_heading_path', 'latest_heading_path' ],
      [ 'response_requirement', '应答范围', 'snapshot_response_requirement', 'latest_response_requirement' ],
    ];
    const normalizeValue = value => {
      if (Array.isArray(value)) return JSON.stringify(value);
      return String(value ?? '');
    };
    const items = result.rows.map(row => ({
      standard_item_id: row.standard_item_id,
      is_added: row.is_added,
      has_answer: row.has_answer,
      standard_number: row.latest_standard_number,
      item_code: row.latest_item_code,
      title: row.latest_title,
      changes: row.is_added ? [] : fieldDefinitions
        .filter(([, , snapshotField, latestField ]) => normalizeValue(row[snapshotField]) !== normalizeValue(row[latestField]))
        .map(([ field, label, snapshotField, latestField ]) => ({
          field,
          label,
          old_value: row[snapshotField],
          new_value: row[latestField],
        })),
    }));
    const addedCount = items.filter(item => item.is_added).length;
    const updatedCount = items.length - addedCount;
    return {
      version: baseline.rows[0],
      summary: {
        totalCount: Number(total.rows[0]?.count || 0),
        changedCount: items.length,
        addedCount,
        updatedCount,
        unchangedCount: Math.max(0, Number(total.rows[0]?.count || 0) - items.length),
        answeredChangeCount: items.filter(item => item.has_answer).length,
      },
      items,
    };
  }

  async syncProjectStandardVersion({ projectId, standardVersionId, actorId }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const baseline = await client.query(`
        SELECT psv.project_id, psv.standard_version_id, s.code AS standard_code,
               s.name AS standard_name, sv.version
        FROM project_standard_versions psv
        JOIN standard_versions sv ON sv.id = psv.standard_version_id
        JOIN standards s ON s.id = sv.standard_id
        WHERE psv.project_id = $1 AND psv.standard_version_id = $2
        FOR UPDATE OF psv, sv`, [ projectId, standardVersionId ]);
      if (!baseline.rowCount) {
        const error = new Error('该规范版次不在当前项目中');
        error.code = 'PROJECT_STANDARD_VERSION_NOT_FOUND';
        throw error;
      }

      const counts = await client.query(`
        SELECT count(si.id)::integer AS total_count,
               count(*) FILTER (WHERE psi.standard_item_id IS NULL)::integer AS added_count,
               count(*) FILTER (WHERE psi.standard_item_id IS NOT NULL AND (
                 psi.standard_number_snapshot IS DISTINCT FROM si.standard_number
                 OR psi.item_code_snapshot IS DISTINCT FROM si.item_code
                 OR psi.title_snapshot IS DISTINCT FROM si.title
                 OR COALESCE(psi.explanation_snapshot, '') IS DISTINCT FROM COALESCE(si.explanation, '')
                 OR psi.content_snapshot IS DISTINCT FROM si.content
                 OR psi.chapter_code_snapshot IS DISTINCT FROM sc.code
                 OR psi.heading_path_snapshot IS DISTINCT FROM si.heading_path
                 OR psi.response_requirement_snapshot IS DISTINCT FROM si.response_requirement
               ))::integer AS updated_count
        FROM standard_items si
        JOIN standard_chapters sc ON sc.id = si.chapter_id
        LEFT JOIN project_standard_items psi
          ON psi.project_id = $1 AND psi.standard_item_id = si.id
        WHERE si.standard_version_id = $2`, [ projectId, standardVersionId ]);
      const summary = counts.rows[0];
      await client.query(`
        INSERT INTO project_standard_items
          (project_id, standard_item_id, standard_number_snapshot, item_code_snapshot, title_snapshot,
           explanation_snapshot, content_snapshot, chapter_code_snapshot, heading_path_snapshot,
           response_requirement_snapshot, snapshotted_at)
        SELECT $1, si.id, si.standard_number, si.item_code, si.title,
               COALESCE(si.explanation, ''), si.content, sc.code, si.heading_path,
               si.response_requirement, now()
        FROM standard_items si
        JOIN standard_chapters sc ON sc.id = si.chapter_id
        WHERE si.standard_version_id = $2
        ON CONFLICT (project_id, standard_item_id) DO UPDATE SET
          standard_number_snapshot = EXCLUDED.standard_number_snapshot,
          item_code_snapshot = EXCLUDED.item_code_snapshot,
          title_snapshot = EXCLUDED.title_snapshot,
          explanation_snapshot = EXCLUDED.explanation_snapshot,
          content_snapshot = EXCLUDED.content_snapshot,
          chapter_code_snapshot = EXCLUDED.chapter_code_snapshot,
          heading_path_snapshot = EXCLUDED.heading_path_snapshot,
          response_requirement_snapshot = EXCLUDED.response_requirement_snapshot,
          snapshotted_at = now()
        WHERE project_standard_items.standard_number_snapshot IS DISTINCT FROM EXCLUDED.standard_number_snapshot
          OR project_standard_items.item_code_snapshot IS DISTINCT FROM EXCLUDED.item_code_snapshot
          OR project_standard_items.title_snapshot IS DISTINCT FROM EXCLUDED.title_snapshot
          OR project_standard_items.explanation_snapshot IS DISTINCT FROM EXCLUDED.explanation_snapshot
          OR project_standard_items.content_snapshot IS DISTINCT FROM EXCLUDED.content_snapshot
          OR project_standard_items.chapter_code_snapshot IS DISTINCT FROM EXCLUDED.chapter_code_snapshot
          OR project_standard_items.heading_path_snapshot IS DISTINCT FROM EXCLUDED.heading_path_snapshot
          OR project_standard_items.response_requirement_snapshot IS DISTINCT FROM EXCLUDED.response_requirement_snapshot`, [ projectId, standardVersionId ]);
      await client.query(`
        UPDATE project_standard_versions SET snapshot_at = now()
        WHERE project_id = $1 AND standard_version_id = $2`, [ projectId, standardVersionId ]);
      const result = {
        totalCount: Number(summary.total_count || 0),
        addedCount: Number(summary.added_count || 0),
        updatedCount: Number(summary.updated_count || 0),
        unchangedCount: Number(summary.total_count || 0) - Number(summary.added_count || 0) - Number(summary.updated_count || 0),
      };
      await client.query(`
        INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        VALUES ($1, 'sync_project_standard_snapshot', 'project_standard_version', $2, $3::jsonb)`, [
        actorId || null,
        standardVersionId,
        JSON.stringify({ projectId, ...baseline.rows[0], ...result }),
      ]);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async replaceProjectCloudCenters({ projectId, cloudCenterIds, ownerUserId }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM project_cloud_centers WHERE project_id = $1', [ projectId ]);
      for (const cloudCenterId of cloudCenterIds) {
        await client.query('INSERT INTO project_cloud_centers (project_id, cloud_center_id, owner_user_id) SELECT $1, id, $3 FROM cloud_centers WHERE id = $2 ON CONFLICT DO NOTHING', [ projectId, cloudCenterId, ownerUserId || null ]);
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async setProjectMember({ projectId, userId, roleCode }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const project = await client.query('SELECT id FROM projects WHERE id = $1 FOR UPDATE', [ projectId ]);
      const user = await client.query('SELECT id FROM users WHERE id = $1 AND is_active = true', [ userId ]);
      if (!project.rowCount || !user.rowCount) {
        const error = new Error('项目或用户不存在/已停用');
        error.code = 'INVALID_MEMBER';
        throw error;
      }
      if (![ 'project_admin', 'operator' ].includes(roleCode)) {
        const error = new Error('无效的项目角色');
        error.code = 'INVALID_ROLE';
        throw error;
      }
      const currentAdmin = await client.query(`
        SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
        WHERE ur.user_id = $1 AND ur.project_id = $2
          AND r.code = 'project_admin' AND r.scope = 'project'
        LIMIT 1`, [ userId, projectId ]);
      if (currentAdmin.rowCount && roleCode !== 'project_admin') {
        const remainingAdmins = await client.query(`
          SELECT count(*)::integer AS count
          FROM user_roles ur
          JOIN roles r ON r.id = ur.role_id AND r.code = 'project_admin' AND r.scope = 'project'
          JOIN users u ON u.id = ur.user_id AND u.is_active = true
          WHERE ur.project_id = $1 AND ur.user_id <> $2`, [ projectId, userId ]);
        if (!Number(remainingAdmins.rows[0]?.count || 0)) {
          const error = new Error('项目必须至少保留一名启用的项目管理员');
          error.code = 'LAST_PROJECT_ADMIN';
          throw error;
        }
      }
      await client.query(`
        DELETE FROM user_roles ur USING roles r
        WHERE ur.user_id = $1 AND ur.project_id = $2 AND ur.role_id = r.id AND r.scope = 'project'`, [ userId, projectId ]);
      await client.query(`
        INSERT INTO user_roles (user_id, role_id, project_id)
        SELECT $1, id, $2 FROM roles WHERE code = $3 AND scope = 'project'
        ON CONFLICT DO NOTHING`, [ userId, projectId, roleCode ]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async removeProjectMember(projectId, userId) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const project = await client.query('SELECT id FROM projects WHERE id = $1 FOR UPDATE', [ projectId ]);
      if (!project.rowCount) {
        const error = new Error('项目不存在');
        error.code = 'INVALID_MEMBER';
        throw error;
      }
      const currentAdmin = await client.query(`
        SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
        WHERE ur.user_id = $1 AND ur.project_id = $2
          AND r.code = 'project_admin' AND r.scope = 'project'
        LIMIT 1`, [ userId, projectId ]);
      if (currentAdmin.rowCount) {
        const remainingAdmins = await client.query(`
          SELECT count(*)::integer AS count
          FROM user_roles ur
          JOIN roles r ON r.id = ur.role_id AND r.code = 'project_admin' AND r.scope = 'project'
          JOIN users u ON u.id = ur.user_id AND u.is_active = true
          WHERE ur.project_id = $1 AND ur.user_id <> $2`, [ projectId, userId ]);
        if (!Number(remainingAdmins.rows[0]?.count || 0)) {
          const error = new Error('项目必须至少保留一名启用的项目管理员');
          error.code = 'LAST_PROJECT_ADMIN';
          throw error;
        }
      }
      await client.query(`
        DELETE FROM user_roles ur USING roles r
        WHERE ur.user_id = $1 AND ur.project_id = $2 AND ur.role_id = r.id AND r.scope = 'project'`, [ userId, projectId ]);
      await client.query('DELETE FROM chapter_responsibilities WHERE project_id = $1 AND user_id = $2', [ projectId, userId ]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async replaceChapterResponsibilities({ projectId, chapterId, userIds, assignedBy }) {
    const chapter = await this.pool.query(`
      SELECT sc.id FROM standard_chapters sc
      JOIN standard_items si ON si.chapter_id = sc.id
      JOIN project_standard_items psi ON psi.standard_item_id = si.id AND psi.project_id = $1
      WHERE sc.id = $2 LIMIT 1`, [ projectId, chapterId ]);
    if (!chapter.rowCount) {
      const error = new Error('该章节不属于当前项目基线');
      error.code = 'INVALID_CHAPTER';
      throw error;
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM chapter_responsibilities WHERE project_id = $1 AND chapter_id = $2', [ projectId, chapterId ]);
      for (const userId of userIds) {
        await client.query(`
          INSERT INTO chapter_responsibilities (project_id, chapter_id, user_id, assigned_by)
          SELECT $1, $2, u.id, $4 FROM users u
          WHERE u.id = $3 AND u.is_active = true
            AND EXISTS (
              SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
              WHERE ur.user_id = u.id AND ur.project_id = $1 AND r.scope = 'project'
            )
          ON CONFLICT DO NOTHING`, [ projectId, chapterId, userId, assignedBy ]);
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async listAnswerTemplateRows(projectId) {
    const result = await this.pool.query(`
      SELECT psi.standard_number_snapshot, psi.item_code_snapshot,
             psi.chapter_code_snapshot, si.chapter_id,
             psi.response_requirement_snapshot AS response_requirement,
             s.code AS standard_code, s.name AS standard_name, sv.version AS standard_version
      FROM project_standard_items psi
      JOIN standard_items si ON si.id = psi.standard_item_id
      JOIN standard_versions sv ON sv.id = si.standard_version_id
      JOIN standards s ON s.id = sv.standard_id
      JOIN standard_chapters sc ON sc.id = si.chapter_id
      WHERE psi.project_id = $1
        AND psi.response_requirement_snapshot = 'required'
      ORDER BY s.name, s.code, sv.version,
        COALESCE(sc.sort_order, 0), sc.code,
        psi.standard_number_snapshot`,
    [ projectId ]);
    return result.rows;
  }

  async getProjectStandardItemContext(projectId, standardItemId) {
    const result = await this.pool.query(`
      SELECT psi.standard_item_id, psi.item_code_snapshot, psi.explanation_snapshot,
             psi.content_snapshot, psi.response_requirement_snapshot
      FROM project_standard_items psi
      WHERE psi.project_id = $1 AND psi.standard_item_id = $2`, [ projectId, standardItemId ]);
    return result.rows[0] || null;
  }

  async saveAnswer({ projectId, standardItemId, isKey, clauseAssignment, assignmentDetails, complianceDescription, applicability, status, actualEvidence, answerNotes, ownerUserId }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(`
        INSERT INTO project_standard_answers
          (project_id, standard_item_id, is_key, clause_assignment, assignment_details,
           compliance_description, applicability, status, actual_evidence,
           answer_notes, owner_user_id, updated_at)
        VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, $11, now())
        ON CONFLICT (project_id, standard_item_id) WHERE cloud_center_id IS NULL DO UPDATE SET
          is_key = EXCLUDED.is_key,
          clause_assignment = EXCLUDED.clause_assignment,
          assignment_details = EXCLUDED.assignment_details,
          compliance_description = EXCLUDED.compliance_description,
          applicability = EXCLUDED.applicability,
          status = EXCLUDED.status, actual_evidence = EXCLUDED.actual_evidence,
          answer_notes = EXCLUDED.answer_notes,
          owner_user_id = EXCLUDED.owner_user_id,
          updated_at = now()
        RETURNING *`, [
        projectId, standardItemId, isKey === true,
        clauseAssignment || null, JSON.stringify(assignmentDetails || []),
        complianceDescription || null,
        applicability, status, actualEvidence || null,
        answerNotes || null, ownerUserId || null,
      ]);
      const { AnswerEvidenceDescriptorRepository } = require('./answerEvidenceDescriptors');
      await new AnswerEvidenceDescriptorRepository(this.pool)
        .syncForAnswer(client, {
          answerId: result.rows[0].id,
          projectId,
          cloudCenterId: null,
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

module.exports = ProjectRepository;
