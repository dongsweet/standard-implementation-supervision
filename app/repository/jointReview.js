'use strict';

const { buildDesignSummaryMetrics, normalizeDesignFilter } = require('../lib/supervisionDesign');

class JointReviewRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async listProjectStandardMatrix({
    projectId,
    standardVersionId,
    chapterCode = '',
    search = '',
    status = '',
    designFilter = '',
    planId = '',
    chapterPage = 1,
    chapterPageSize = '1',
  }) {
    const version = await this.pool.query(`
      SELECT sv.id AS standard_version_id, sv.version, s.code AS standard_code,
             s.name AS standard_name, p.id AS project_id, p.name AS project_name
      FROM project_standard_versions psv
      JOIN standard_versions sv ON sv.id = psv.standard_version_id
      JOIN standards s ON s.id = sv.standard_id
      JOIN projects p ON p.id = psv.project_id
      WHERE psv.project_id = $1 AND psv.standard_version_id = $2`, [ projectId, standardVersionId ]);
    if (!version.rowCount) return null;

    const normalizedDesignFilter = normalizeDesignFilter(designFilter);
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const normalizedPlanId = uuidPattern.test(String(planId || '').trim()) ? String(planId).trim() : '';

    const params = [ projectId, standardVersionId ];
    const predicates = [ 'psi.project_id = $1', 'si.standard_version_id = $2' ];
    if (chapterCode) {
      params.push(chapterCode);
      predicates.push(`psi.chapter_code_snapshot = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      predicates.push(`(psi.standard_number_snapshot ILIKE $${params.length}
        OR psi.item_code_snapshot ILIKE $${params.length}
        OR COALESCE(psi.title_snapshot, '') ILIKE $${params.length}
        OR COALESCE(psi.content_snapshot, '') ILIKE $${params.length}
        OR COALESCE(psi.explanation_snapshot, '') ILIKE $${params.length})`);
    }
    if ([ 'satisfied', 'partially_satisfied', 'not_satisfied', 'unassessed' ].includes(status)) {
      params.push(status);
      predicates.push(`COALESCE(psa.status, 'unassessed') = $${params.length}`);
    }
    if (normalizedPlanId) {
      params.push(normalizedPlanId);
      predicates.push(`EXISTS (
        SELECT 1
        FROM supervision_definition_standard_items f_dsi
        JOIN supervision_definitions f_d ON f_d.id = f_dsi.definition_id AND f_d.status = 'active'
        WHERE f_dsi.standard_item_id = psi.standard_item_id
          AND f_d.id = $${params.length}
      )`);
    }
    if (normalizedDesignFilter === 'uncovered') {
      predicates.push(`psi.response_requirement_snapshot = 'required'
        AND COALESCE(psa.applicability, 'unspecified') <> 'not_applicable'
        AND COALESCE(policy.supervision_mode, 'required') = 'required'
        AND NOT EXISTS (
          SELECT 1
          FROM supervision_definition_standard_items f_dsi
          JOIN supervision_definitions f_d ON f_d.id = f_dsi.definition_id AND f_d.status = 'active'
          WHERE f_dsi.standard_item_id = psi.standard_item_id
        )`);
    } else if (normalizedDesignFilter === 'covered') {
      predicates.push(`psi.response_requirement_snapshot = 'required'
        AND COALESCE(psa.applicability, 'unspecified') <> 'not_applicable'
        AND EXISTS (
          SELECT 1
          FROM supervision_definition_standard_items f_dsi
          JOIN supervision_definitions f_d ON f_d.id = f_dsi.definition_id AND f_d.status = 'active'
          WHERE f_dsi.standard_item_id = psi.standard_item_id
        )`);
    } else if (normalizedDesignFilter === 'multi_plan') {
      predicates.push(`(
        SELECT count(DISTINCT f_d.id)
        FROM supervision_definition_standard_items f_dsi
        JOIN supervision_definitions f_d ON f_d.id = f_dsi.definition_id AND f_d.status = 'active'
        WHERE f_dsi.standard_item_id = psi.standard_item_id
      ) >= 2`);
    } else if (normalizedDesignFilter === 'exempt') {
      predicates.push(`COALESCE(policy.supervision_mode, 'required') IN ('exempt', 'deferred')`);
    } else if (normalizedDesignFilter === 'not_applicable_with_plans') {
      predicates.push(`COALESCE(psa.applicability, 'unspecified') = 'not_applicable'
        AND EXISTS (
          SELECT 1
          FROM supervision_definition_standard_items f_dsi
          JOIN supervision_definitions f_d ON f_d.id = f_dsi.definition_id AND f_d.status = 'active'
          WHERE f_dsi.standard_item_id = psi.standard_item_id
        )`);
    } else if (normalizedDesignFilter === 'stale') {
      predicates.push(`psi.response_requirement_snapshot = 'required'
        AND psa.updated_at IS NOT NULL
        AND policy.confirmed_at IS NOT NULL
        AND psa.updated_at > policy.confirmed_at + interval '1 second'`);
    }

    const where = predicates.join(' AND ');
    const chapterOptionsResult = await this.pool.query(`
      SELECT DISTINCT psi.chapter_code_snapshot AS code,
             COALESCE(sc.name, psi.chapter_code_snapshot) AS name,
             COALESCE(sc.sort_order, 0) AS sort_order
      FROM project_standard_items psi
      JOIN standard_items si ON si.id = psi.standard_item_id
      LEFT JOIN standard_chapters sc ON sc.id = si.chapter_id
      WHERE psi.project_id = $1 AND si.standard_version_id = $2
      ORDER BY sort_order, psi.chapter_code_snapshot`, [ projectId, standardVersionId ]);
    const chaptersResult = await this.pool.query(`
      SELECT psi.chapter_code_snapshot AS code, sc.id AS chapter_id,
             COALESCE(sc.name, psi.chapter_code_snapshot) AS name,
             COALESCE(sc.sort_order, 0) AS sort_order, count(*)::integer AS item_count
      FROM project_standard_items psi
      JOIN standard_items si ON si.id = psi.standard_item_id
      LEFT JOIN standard_chapters sc ON sc.id = si.chapter_id
      LEFT JOIN project_standard_answers psa ON psa.project_id = psi.project_id
        AND psa.standard_item_id = psi.standard_item_id AND psa.cloud_center_id IS NULL
      LEFT JOIN project_item_supervision_policies policy
        ON policy.project_id = psi.project_id AND policy.standard_item_id = psi.standard_item_id
      WHERE ${where}
      GROUP BY psi.chapter_code_snapshot, sc.id, sc.name, sc.sort_order
      ORDER BY COALESCE(sc.sort_order, 0), psi.chapter_code_snapshot`, params);
    const pageSize = [ '1', '2', '5', '10', '20', 'all' ].includes(String(chapterPageSize)) ? String(chapterPageSize) : '1';
    const normalizedSize = pageSize === 'all' ? Math.max(1, chaptersResult.rows.length) : Number(pageSize);
    const pageCount = Math.max(1, Math.ceil(chaptersResult.rows.length / normalizedSize));
    const page = Math.min(Math.max(Number(chapterPage) || 1, 1), pageCount);
    const chapters = chaptersResult.rows.slice((page - 1) * normalizedSize, page * normalizedSize);
    const chapterCodes = chapters.map(chapter => chapter.code);
    let items = { rows: [] };
    if (chapterCodes.length) {
      const dataParams = [ ...params, chapterCodes ];
      items = await this.pool.query(`
        SELECT psi.standard_item_id, si.chapter_id, psi.standard_number_snapshot, psi.item_code_snapshot,
               psi.title_snapshot AS title, psi.explanation_snapshot, psi.content_snapshot,
               psi.chapter_code_snapshot, psi.heading_path_snapshot,
               psi.response_requirement_snapshot AS response_requirement,
               COALESCE(psa.is_key, false) AS is_key,
               COALESCE(psa.clause_assignment, '') AS clause_assignment,
               COALESCE(psa.assignment_details, '[]'::jsonb) AS assignment_details,
               COALESCE(psa.applicability, 'unspecified') AS applicability,
               COALESCE(psa.status, 'unassessed') AS answer_status,
               COALESCE(psa.compliance_description, '') AS compliance_description,
               COALESCE(psa.actual_evidence, '') AS actual_evidence,
               COALESCE(psa.pending_evidence, '') AS pending_evidence,
               COALESCE(psa.answer_notes, '') AS answer_notes,
               COALESCE(psa.id::text, '') AS answer_id,
               psa.updated_at AS answer_updated_at,
               COALESCE(policy.supervision_mode, 'required') AS supervision_mode,
               COALESCE(policy.exemption_reason, '') AS exemption_reason,
               policy.confirmed_at AS supervision_confirmed_at,
               COALESCE(review_note.note, '') AS review_note,
               review_note.updated_at AS review_note_updated_at,
               review_user.display_name AS review_note_updated_by,
               COALESCE(jsonb_agg(DISTINCT jsonb_build_object(
                 'id', d.id, 'planNumber', d.plan_number, 'objectName', d.object_name,
                 'canonicalObjectId', d.canonical_object_id,
                 'masterObjectName', o.canonical_name, 'masterCategory', oc.name,
                 'objectCategory', d.object_category, 'checkLayer', d.check_layer,
                 'checkMethod', d.check_method, 'description', d.description, 'steps', d.steps,
                 'frequency', d.frequency, 'accessMode', d.access_mode, 'priority', d.priority,
                 'scope', d.scope, 'recognizedObject', d.recognized_object,
                 'referenceResult', d.reference_result, 'referenceMaterials', d.reference_materials,
                 'notes', d.notes,
                 'centers', (SELECT array_agg(dc.center_name ORDER BY dc.center_name)
                             FROM supervision_definition_centers dc WHERE dc.definition_id = d.id),
                 'standardItemIds', (SELECT jsonb_agg(linked_dsi.standard_item_id ORDER BY linked_dsi.standard_item_id)
                                     FROM supervision_definition_standard_items linked_dsi
                                     WHERE linked_dsi.definition_id = d.id),
                 'linkedItemCount', (SELECT count(*)::integer
                                     FROM supervision_definition_standard_items cnt_dsi
                                     WHERE cnt_dsi.definition_id = d.id),
                 'linkedChapterIds', COALESCE((SELECT jsonb_agg(DISTINCT ch_si.chapter_id)
                                     FROM supervision_definition_standard_items ch_dsi
                                     JOIN standard_items ch_si ON ch_si.id = ch_dsi.standard_item_id
                                     WHERE ch_dsi.definition_id = d.id), '[]'::jsonb),
                 'linkedStandardNumbers', COALESCE((SELECT jsonb_agg(sn.standard_number ORDER BY sn.standard_number)
                                     FROM (
                                       SELECT DISTINCT sn_si.standard_number
                                       FROM supervision_definition_standard_items sn_dsi
                                       JOIN standard_items sn_si ON sn_si.id = sn_dsi.standard_item_id
                                       WHERE sn_dsi.definition_id = d.id AND sn_si.standard_number IS NOT NULL
                                       ORDER BY sn_si.standard_number
                                       LIMIT 8
                                     ) sn), '[]'::jsonb)
               )) FILTER (WHERE d.id IS NOT NULL), '[]'::jsonb) AS supervision_plans
        FROM project_standard_items psi
        JOIN standard_items si ON si.id = psi.standard_item_id
        LEFT JOIN project_standard_answers psa ON psa.project_id = psi.project_id
          AND psa.standard_item_id = psi.standard_item_id AND psa.cloud_center_id IS NULL
        LEFT JOIN project_item_supervision_policies policy
          ON policy.project_id = psi.project_id AND policy.standard_item_id = psi.standard_item_id
        LEFT JOIN supervision_definition_standard_items dsi ON dsi.standard_item_id = psi.standard_item_id
        LEFT JOIN supervision_definitions d ON d.id = dsi.definition_id AND d.status = 'active'
        LEFT JOIN supervision_objects o ON o.id = d.canonical_object_id
        LEFT JOIN supervision_object_categories oc ON oc.id = o.category_id
        LEFT JOIN standard_item_review_notes review_note
          ON review_note.project_id = psi.project_id AND review_note.standard_item_id = psi.standard_item_id
        LEFT JOIN users review_user ON review_user.id = review_note.updated_by
        WHERE ${where} AND psi.chapter_code_snapshot = ANY($${dataParams.length}::text[])
        GROUP BY psi.standard_item_id, si.chapter_id, psi.standard_number_snapshot, psi.item_code_snapshot,
                 psi.title_snapshot, psi.explanation_snapshot, psi.content_snapshot,
                 psi.chapter_code_snapshot, psi.heading_path_snapshot, psi.response_requirement_snapshot,
                 psa.is_key, psa.clause_assignment,
                 psa.id, psa.assignment_details, psa.applicability, psa.status, psa.compliance_description,
                 psa.actual_evidence, psa.pending_evidence, psa.answer_notes, psa.updated_at,
                 policy.supervision_mode, policy.exemption_reason, policy.confirmed_at,
                 review_note.note, review_note.updated_at, review_user.display_name
        ORDER BY psi.standard_number_snapshot`, dataParams);

      const answerIds = [ ...new Set(items.rows.map(item => item.answer_id).filter(Boolean)) ];
      const countsByAnswer = new Map();
      if (answerIds.length) {
        const countResult = await this.pool.query(`
          SELECT d.answer_id, count(DISTINCT d.id)::integer AS evidence_count
          FROM answer_evidence_descriptors d
          LEFT JOIN descriptor_evidence_links l ON l.descriptor_id = d.id
          LEFT JOIN descriptor_evidence_rules r
            ON r.project_id = d.project_id AND r.normalized_value = d.normalized_value
           AND r.cloud_center_id IS NOT DISTINCT FROM d.cloud_center_id
           AND l.descriptor_id IS NULL
           AND NOT EXISTS (SELECT 1 FROM descriptor_evidence_rule_exclusions x WHERE x.descriptor_id = d.id)
          LEFT JOIN evidence_materials e ON e.id = COALESCE(l.evidence_id, r.evidence_id)
          LEFT JOIN evidence_categories fc ON fc.id = COALESCE(l.evidence_category_id, r.evidence_category_id)
          WHERE d.project_id = $1 AND d.answer_id = ANY($2::uuid[]) AND d.is_active = true
            AND (
              (e.id IS NOT NULL AND e.project_id = $1)
              OR (fc.id IS NOT NULL AND fc.project_id = $1)
            )
          GROUP BY d.answer_id`, [ projectId, answerIds ]);
        for (const row of countResult.rows) {
          countsByAnswer.set(String(row.answer_id), Number(row.evidence_count));
        }
      }
      items = {
        ...items,
        rows: items.rows.map(item => ({
          ...item,
          evidence_browser_count: countsByAnswer.get(String(item.answer_id || '')) || 0,
        })),
      };
    }

    const summaryResult = await this.pool.query(`
      WITH item_stats AS (
        SELECT psi.standard_item_id,
               psi.response_requirement_snapshot AS response_requirement,
               COALESCE(psa.applicability, 'unspecified') AS applicability,
               COALESCE(policy.supervision_mode, 'required') AS supervision_mode,
               psa.updated_at AS answer_updated_at,
               policy.confirmed_at AS confirmed_at,
               count(DISTINCT d.id)::integer AS plan_count
        FROM project_standard_items psi
        JOIN standard_items si ON si.id = psi.standard_item_id
        LEFT JOIN project_standard_answers psa
          ON psa.project_id = psi.project_id
         AND psa.standard_item_id = psi.standard_item_id
         AND psa.cloud_center_id IS NULL
        LEFT JOIN project_item_supervision_policies policy
          ON policy.project_id = psi.project_id
         AND policy.standard_item_id = psi.standard_item_id
        LEFT JOIN supervision_definition_standard_items dsi
          ON dsi.standard_item_id = psi.standard_item_id
        LEFT JOIN supervision_definitions d
          ON d.id = dsi.definition_id AND d.status = 'active'
        WHERE psi.project_id = $1 AND si.standard_version_id = $2
        GROUP BY psi.standard_item_id, psi.response_requirement_snapshot,
                 psa.applicability, policy.supervision_mode, psa.updated_at, policy.confirmed_at
      ),
      plan_stats AS (
        SELECT d.id, count(DISTINCT psi.standard_item_id)::integer AS item_count
        FROM project_standard_items psi
        JOIN standard_items si ON si.id = psi.standard_item_id
        JOIN supervision_definition_standard_items dsi ON dsi.standard_item_id = psi.standard_item_id
        JOIN supervision_definitions d ON d.id = dsi.definition_id AND d.status = 'active'
        WHERE psi.project_id = $1 AND si.standard_version_id = $2
        GROUP BY d.id
      )
      SELECT
        count(*) FILTER (WHERE response_requirement = 'required')::integer AS required_count,
        count(*) FILTER (WHERE response_requirement = 'required' AND applicability = 'applicable')::integer AS applicable_count,
        count(*) FILTER (WHERE response_requirement = 'required' AND applicability <> 'not_applicable' AND plan_count > 0)::integer AS covered_count,
        count(*) FILTER (WHERE response_requirement = 'required' AND applicability <> 'not_applicable' AND supervision_mode = 'exempt')::integer AS exempt_count,
        count(*) FILTER (WHERE response_requirement = 'required' AND applicability <> 'not_applicable' AND supervision_mode = 'deferred')::integer AS deferred_count,
        count(*) FILTER (WHERE response_requirement = 'required' AND applicability <> 'not_applicable' AND supervision_mode = 'required' AND plan_count = 0)::integer AS uncovered_count,
        count(*) FILTER (WHERE plan_count >= 2)::integer AS multi_plan_count,
        count(*) FILTER (WHERE applicability = 'not_applicable' AND plan_count > 0)::integer AS not_applicable_with_plans_count,
        count(*) FILTER (WHERE response_requirement = 'required' AND answer_updated_at IS NOT NULL AND confirmed_at IS NOT NULL AND answer_updated_at > confirmed_at + interval '1 second')::integer AS stale_answer_count,
        (SELECT count(*)::integer FROM plan_stats) AS active_plan_count,
        (SELECT count(*) FILTER (WHERE item_count = 1)::integer FROM plan_stats) AS isolated_plan_count
      FROM item_stats`, [ projectId, standardVersionId ]);

    let activeFilterPlan = null;
    if (normalizedPlanId) {
      const planResult = await this.pool.query(`
        SELECT d.id, d.plan_number, d.object_name, o.canonical_name AS master_object_name,
               d.check_method, d.frequency
        FROM supervision_definitions d
        LEFT JOIN supervision_objects o ON o.id = d.canonical_object_id
        WHERE d.id = $1`, [ normalizedPlanId ]);
      activeFilterPlan = planResult.rows[0] || null;
    }

    return {
      project: version.rows[0], chapters, items: items.rows,
      chapterOptions: chapterOptionsResult.rows,
      designSummary: buildDesignSummaryMetrics(summaryResult.rows[0] || {}),
      activeFilterPlan,
      pagination: { page, pageSize, pageCount, totalChapters: chaptersResult.rows.length,
        firstChapter: chaptersResult.rows.length ? (page - 1) * normalizedSize + 1 : 0,
        lastChapter: Math.min(page * normalizedSize, chaptersResult.rows.length),
        totalItems: chaptersResult.rows.reduce((sum, chapter) => sum + chapter.item_count, 0) },
      filters: { chapterCode, search, status, designFilter: normalizedDesignFilter, planId: normalizedPlanId },
    };
  }

  async listProjectStandardDesignSummaries(projectId) {
    const result = await this.pool.query(`
      WITH item_stats AS (
        SELECT si.standard_version_id,
               psi.standard_item_id,
               psi.response_requirement_snapshot AS response_requirement,
               COALESCE(psa.applicability, 'unspecified') AS applicability,
               COALESCE(policy.supervision_mode, 'required') AS supervision_mode,
               count(DISTINCT d.id)::integer AS plan_count
        FROM project_standard_items psi
        JOIN standard_items si ON si.id = psi.standard_item_id
        LEFT JOIN project_standard_answers psa
          ON psa.project_id = psi.project_id
         AND psa.standard_item_id = psi.standard_item_id
         AND psa.cloud_center_id IS NULL
        LEFT JOIN project_item_supervision_policies policy
          ON policy.project_id = psi.project_id
         AND policy.standard_item_id = psi.standard_item_id
        LEFT JOIN supervision_definition_standard_items dsi
          ON dsi.standard_item_id = psi.standard_item_id
        LEFT JOIN supervision_definitions d
          ON d.id = dsi.definition_id AND d.status = 'active'
        WHERE psi.project_id = $1
        GROUP BY si.standard_version_id, psi.standard_item_id,
                 psi.response_requirement_snapshot, psa.applicability, policy.supervision_mode
      ),
      plan_counts AS (
        SELECT si.standard_version_id,
               count(DISTINCT d.id)::integer AS active_plan_count
        FROM project_standard_items psi
        JOIN standard_items si ON si.id = psi.standard_item_id
        JOIN supervision_definition_standard_items dsi ON dsi.standard_item_id = psi.standard_item_id
        JOIN supervision_definitions d ON d.id = dsi.definition_id AND d.status = 'active'
        WHERE psi.project_id = $1
        GROUP BY si.standard_version_id
      )
      SELECT s.standard_version_id,
             count(*) FILTER (WHERE s.response_requirement = 'required' AND s.applicability <> 'not_applicable' AND s.plan_count > 0)::integer AS covered_count,
             count(*) FILTER (WHERE s.response_requirement = 'required' AND s.applicability <> 'not_applicable' AND s.supervision_mode = 'exempt')::integer AS exempt_count,
             count(*) FILTER (WHERE s.response_requirement = 'required' AND s.applicability <> 'not_applicable' AND s.supervision_mode = 'required' AND s.plan_count = 0)::integer AS uncovered_count,
             COALESCE(p.active_plan_count, 0)::integer AS active_plan_count
      FROM item_stats s
      LEFT JOIN plan_counts p ON p.standard_version_id = s.standard_version_id
      GROUP BY s.standard_version_id, p.active_plan_count`, [ projectId ]);
    return result.rows;
  }

  async getProjectStandardItemDesignContext({ projectId, standardItemId }) {
    const result = await this.pool.query(`
      SELECT psi.standard_item_id, si.chapter_id, psi.standard_number_snapshot, psi.item_code_snapshot,
             psi.title_snapshot AS title, psi.explanation_snapshot, psi.content_snapshot,
             psi.heading_path_snapshot,
             COALESCE(psa.compliance_description, '') AS compliance_description,
             COALESCE(psa.actual_evidence, '') AS actual_evidence,
             COALESCE(jsonb_agg(DISTINCT jsonb_build_object('id', d.id)) FILTER (WHERE d.id IS NOT NULL), '[]'::jsonb) AS supervision_plans
      FROM project_standard_items psi
      JOIN standard_items si ON si.id = psi.standard_item_id
      LEFT JOIN project_standard_answers psa
        ON psa.project_id = psi.project_id
       AND psa.standard_item_id = psi.standard_item_id
       AND psa.cloud_center_id IS NULL
      LEFT JOIN supervision_definition_standard_items dsi
        ON dsi.standard_item_id = psi.standard_item_id
      LEFT JOIN supervision_definitions d
        ON d.id = dsi.definition_id AND d.status = 'active'
      WHERE psi.project_id = $1 AND psi.standard_item_id = $2
      GROUP BY psi.standard_item_id, si.chapter_id, psi.standard_number_snapshot, psi.item_code_snapshot,
               psi.title_snapshot, psi.explanation_snapshot, psi.content_snapshot,
               psi.heading_path_snapshot, psa.compliance_description, psa.actual_evidence`, [ projectId, standardItemId ]);
    return result.rows[0] || null;
  }

  async listActivePlansForDesign() {
    const result = await this.pool.query(`
      SELECT d.id, d.plan_number, d.object_name, d.canonical_object_id,
             o.canonical_name AS master_object_name,
             oc.name AS master_category,
             d.object_category, d.check_layer, d.check_method,
             d.description, d.steps, d.frequency, d.access_mode, d.priority,
             COALESCE((
               SELECT array_agg(dc.center_name ORDER BY dc.center_name)
               FROM supervision_definition_centers dc
               WHERE dc.definition_id = d.id
             ), ARRAY[]::varchar[]) AS centers,
             count(DISTINCT dsi.standard_item_id)::integer AS linked_item_count,
             COALESCE(array_agg(DISTINCT si.chapter_id::text)
               FILTER (WHERE si.chapter_id IS NOT NULL), ARRAY[]::text[]) AS linked_chapter_ids,
             COALESCE(array_agg(DISTINCT si.standard_number ORDER BY si.standard_number)
               FILTER (WHERE si.standard_number IS NOT NULL), ARRAY[]::text[]) AS linked_standard_numbers
      FROM supervision_definitions d
      LEFT JOIN supervision_objects o ON o.id = d.canonical_object_id
      LEFT JOIN supervision_object_categories oc ON oc.id = o.category_id
      LEFT JOIN supervision_definition_standard_items dsi ON dsi.definition_id = d.id
      LEFT JOIN standard_items si ON si.id = dsi.standard_item_id
      WHERE d.status = 'active'
      GROUP BY d.id, o.canonical_name, oc.name
      ORDER BY d.plan_number
      LIMIT 3000`);
    return result.rows;
  }

  async updateItemSupervisionLinks({ projectId, standardItemIds, action, definitionId = '', targetDefinitionId = '', userId = null }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const allowedItems = await client.query(`
        SELECT psi.standard_item_id, psi.standard_number_snapshot
        FROM project_standard_items psi
        WHERE psi.project_id = $1 AND psi.standard_item_id = ANY($2::uuid[])`,
      [ projectId, standardItemIds ]);
      if (allowedItems.rowCount !== standardItemIds.length) {
        const error = new Error('部分标准项不属于当前项目');
        error.code = 'INVALID_STANDARD_ITEMS';
        throw error;
      }

      const planIdsToVerify = [ definitionId, targetDefinitionId ].filter(Boolean);
      const planMap = new Map();
      if (planIdsToVerify.length) {
        const planResult = await client.query(`
          SELECT id, plan_number, object_name
          FROM supervision_definitions
          WHERE id = ANY($1::uuid[]) AND status = 'active'
          FOR UPDATE`, [ planIdsToVerify ]);
        for (const row of planResult.rows) planMap.set(String(row.id), row);
        if (planMap.size !== new Set(planIdsToVerify).size) {
          const error = new Error('所选检查方案不存在或已归并');
          error.code = 'INVALID_SUPERVISION_PLAN';
          throw error;
        }
      }

      let affectedLinks = 0;
      let remainingLinkCount = null;
      const itemLabels = allowedItems.rows.map(row => row.standard_number_snapshot).slice(0, 6).join('、');
      const itemLabelSuffix = allowedItems.rowCount > 6 ? ` 等 ${allowedItems.rowCount} 项` : '';

      if (action === 'link') {
        const res = await client.query(`
          INSERT INTO supervision_definition_standard_items (definition_id, standard_item_id)
          SELECT $1, unnest($2::uuid[])
          ON CONFLICT DO NOTHING`, [ definitionId, standardItemIds ]);
        affectedLinks = res.rowCount;
        await client.query(`
          UPDATE supervision_definitions
          SET change_history = change_history || jsonb_build_array(jsonb_build_object(
            'at', now(), 'action', 'design_link', 'summary', $2::text
          )), updated_at = now()
          WHERE id = $1`, [
          definitionId,
          `监督设计关联标准项：${itemLabels}${itemLabelSuffix}`,
        ]);
      } else if (action === 'unlink') {
        const res = await client.query(`
          DELETE FROM supervision_definition_standard_items
          WHERE definition_id = $1 AND standard_item_id = ANY($2::uuid[])`,
        [ definitionId, standardItemIds ]);
        affectedLinks = res.rowCount;
        const remain = await client.query(`
          SELECT count(*)::integer AS count
          FROM supervision_definition_standard_items
          WHERE definition_id = $1`, [ definitionId ]);
        remainingLinkCount = Number(remain.rows[0]?.count || 0);
        await client.query(`
          UPDATE supervision_definitions
          SET change_history = change_history || jsonb_build_array(jsonb_build_object(
            'at', now(), 'action', 'design_unlink', 'summary', $2::text
          )), updated_at = now()
          WHERE id = $1`, [
          definitionId,
          `监督设计解除标准项关联：${itemLabels}${itemLabelSuffix}`,
        ]);
      } else if (action === 'replace') {
        if (definitionId) {
          await client.query(`
            DELETE FROM supervision_definition_standard_items
            WHERE definition_id = $1 AND standard_item_id = ANY($2::uuid[])`,
          [ definitionId, standardItemIds ]);
          const remain = await client.query(`
            SELECT count(*)::integer AS count
            FROM supervision_definition_standard_items
            WHERE definition_id = $1`, [ definitionId ]);
          remainingLinkCount = Number(remain.rows[0]?.count || 0);
          await client.query(`
            UPDATE supervision_definitions
            SET change_history = change_history || jsonb_build_array(jsonb_build_object(
              'at', now(), 'action', 'design_replace_out', 'summary', $2::text
            )), updated_at = now()
            WHERE id = $1`, [
            definitionId,
            `监督设计替换移除标准项：${itemLabels}${itemLabelSuffix}`,
          ]);
        } else {
          await client.query(`
            DELETE FROM supervision_definition_standard_items
            WHERE standard_item_id = ANY($1::uuid[])`, [ standardItemIds ]);
        }
        const inserted = await client.query(`
          INSERT INTO supervision_definition_standard_items (definition_id, standard_item_id)
          SELECT $1, unnest($2::uuid[])
          ON CONFLICT DO NOTHING`, [ targetDefinitionId, standardItemIds ]);
        affectedLinks = inserted.rowCount;
        await client.query(`
          UPDATE supervision_definitions
          SET change_history = change_history || jsonb_build_array(jsonb_build_object(
            'at', now(), 'action', 'design_replace_in', 'summary', $2::text
          )), updated_at = now()
          WHERE id = $1`, [
          targetDefinitionId,
          `监督设计替换关联标准项：${itemLabels}${itemLabelSuffix}`,
        ]);
      }

      if (action === 'link' || action === 'replace') {
        await client.query(`
          INSERT INTO project_item_supervision_policies
            (project_id, standard_item_id, supervision_mode, exemption_reason, confirmed_at, updated_by, updated_at)
          SELECT $1, unnest($2::uuid[]), 'required', NULL, now(), $3, now()
          ON CONFLICT (project_id, standard_item_id) DO UPDATE SET
            supervision_mode = 'required',
            exemption_reason = NULL,
            confirmed_at = now(),
            updated_by = EXCLUDED.updated_by,
            updated_at = now()`, [ projectId, standardItemIds, userId || null ]);
      } else {
        await client.query(`
          INSERT INTO project_item_supervision_policies
            (project_id, standard_item_id, supervision_mode, confirmed_at, updated_by, updated_at)
          SELECT $1, unnest($2::uuid[]), 'required', now(), $3, now()
          ON CONFLICT (project_id, standard_item_id) DO UPDATE SET
            confirmed_at = now(),
            updated_by = EXCLUDED.updated_by,
            updated_at = now()`, [ projectId, standardItemIds, userId || null ]);
      }

      await client.query(`
        INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        VALUES ($1, $2, 'project', $3, $4)`, [
        userId || null,
        `supervision_design_${action}`,
        projectId,
        JSON.stringify({
          action,
          standardItemIds,
          definitionId: definitionId || null,
          targetDefinitionId: targetDefinitionId || null,
          affectedLinks,
          remainingLinkCount,
        }),
      ]);

      await client.query('COMMIT');
      return {
        action,
        itemCount: standardItemIds.length,
        affectedLinks,
        remainingLinkCount,
        definition: definitionId ? planMap.get(String(definitionId)) || null : null,
        targetDefinition: targetDefinitionId ? planMap.get(String(targetDefinitionId)) || null : null,
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async saveItemSupervisionPolicies({
    projectId,
    standardItemIds,
    supervisionMode = 'required',
    exemptionReason = '',
    confirmOnly = false,
    userId = null,
  }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const allowedItems = await client.query(`
        SELECT standard_item_id
        FROM project_standard_items
        WHERE project_id = $1 AND standard_item_id = ANY($2::uuid[])`,
      [ projectId, standardItemIds ]);
      if (allowedItems.rowCount !== standardItemIds.length) {
        const error = new Error('部分标准项不属于当前项目');
        error.code = 'INVALID_STANDARD_ITEMS';
        throw error;
      }

      if (confirmOnly) {
        await client.query(`
          INSERT INTO project_item_supervision_policies
            (project_id, standard_item_id, supervision_mode, confirmed_at, updated_by, updated_at)
          SELECT $1, unnest($2::uuid[]), 'required', now(), $3, now()
          ON CONFLICT (project_id, standard_item_id) DO UPDATE SET
            confirmed_at = now(),
            updated_by = EXCLUDED.updated_by,
            updated_at = now()`, [ projectId, standardItemIds, userId || null ]);
      } else {
        await client.query(`
          INSERT INTO project_item_supervision_policies
            (project_id, standard_item_id, supervision_mode, exemption_reason, confirmed_at, updated_by, updated_at)
          SELECT $1, unnest($2::uuid[]), $3, $4, now(), $5, now()
          ON CONFLICT (project_id, standard_item_id) DO UPDATE SET
            supervision_mode = EXCLUDED.supervision_mode,
            exemption_reason = EXCLUDED.exemption_reason,
            confirmed_at = now(),
            updated_by = EXCLUDED.updated_by,
            updated_at = now()`, [
          projectId,
          standardItemIds,
          supervisionMode,
          supervisionMode === 'required' ? null : (exemptionReason || null),
          userId || null,
        ]);
      }

      await client.query(`
        INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        VALUES ($1, 'save_supervision_design_policy', 'project', $2, $3)`, [
        userId || null,
        projectId,
        JSON.stringify({
          standardItemIds,
          supervisionMode: confirmOnly ? 'confirm_only' : supervisionMode,
          exemptionReason: confirmOnly ? null : (exemptionReason || null),
        }),
      ]);

      await client.query('COMMIT');
      return { itemCount: standardItemIds.length, supervisionMode, confirmOnly };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async saveStandardItemReviewNote({ projectId, standardItemId, note, userId }) {
    const allowed = await this.pool.query(`
      SELECT 1 FROM project_standard_items
      WHERE project_id = $1 AND standard_item_id = $2
      LIMIT 1`, [ projectId, standardItemId ]);
    if (!allowed.rowCount) return null;
    const query = await this.pool.query(`
      INSERT INTO standard_item_review_notes (project_id, standard_item_id, note, updated_by)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (project_id, standard_item_id) DO UPDATE SET
        note = EXCLUDED.note,
        updated_by = EXCLUDED.updated_by,
        updated_at = now()
      RETURNING project_id, standard_item_id, note, updated_by, updated_at`, [
      projectId, standardItemId, note, userId || null,
    ]);
    return query.rows[0] || null;
  }

  async listDefinitionContexts({ definitionId = '', objectId = '', standardItemId = '', projectId = '' } = {}) {
    const conditions = [ `d.status = 'active'` ];
    const values = [];
    if (definitionId) {
      values.push(definitionId);
      conditions.push(`d.id = $${values.length}`);
    }
    if (objectId) {
      values.push(objectId);
      conditions.push(`d.canonical_object_id = $${values.length}`);
    }
    if (standardItemId) {
      values.push(standardItemId);
      conditions.push(`EXISTS (SELECT 1 FROM supervision_definition_standard_items filter_dsi
        WHERE filter_dsi.definition_id = d.id AND filter_dsi.standard_item_id = $${values.length})`);
    }
    if (projectId) {
      values.push(projectId);
      conditions.push(`EXISTS (SELECT 1 FROM project_standard_items filter_psi
        JOIN supervision_definition_standard_items filter_dsi2
          ON filter_dsi2.standard_item_id = filter_psi.standard_item_id
        WHERE filter_psi.project_id = $${values.length} AND filter_dsi2.definition_id = d.id)`);
    }
    const result = await this.pool.query(`
      SELECT d.id, d.plan_number, d.object_name, d.object_category, d.check_layer,
             d.check_method, d.description, d.steps, d.frequency, d.access_mode,
             d.priority, d.canonical_object_id AS object_id,
             o.canonical_name AS master_object_name, c.name AS master_category,
             COALESCE((
               SELECT jsonb_agg(jsonb_build_object(
                 'id', si.id, 'code', si.item_code, 'standardNumber', si.standard_number,
                 'title', si.title, 'content', si.content, 'explanation', si.explanation
               ) ORDER BY s.code, sv.version, si.item_code)
               FROM supervision_definition_standard_items dsi
               JOIN standard_items si ON si.id = dsi.standard_item_id
               JOIN standard_versions sv ON sv.id = si.standard_version_id
               JOIN standards s ON s.id = sv.standard_id
               WHERE dsi.definition_id = d.id
             ), '[]'::jsonb) AS standard_items,
             COALESCE((
               SELECT jsonb_agg(jsonb_build_object(
                 'id', psa.id, 'projectId', p.id, 'projectName', p.name,
                 'standardItemId', psa.standard_item_id, 'status', psa.status,
                 'applicability', psa.applicability, 'clauseAssignment', psa.clause_assignment,
                 'assignmentDetails', psa.assignment_details,
                 'complianceDescription', left(psa.compliance_description, 1200),
                 'actualEvidence', left(psa.actual_evidence, 1200)
               ) ORDER BY p.name, psa.standard_item_id)
               FROM project_standard_answers psa
               JOIN projects p ON p.id = psa.project_id
               WHERE psa.standard_item_id IN (
                 SELECT dsi2.standard_item_id FROM supervision_definition_standard_items dsi2
                 WHERE dsi2.definition_id = d.id
               )
             ), '[]'::jsonb) AS project_answers,
             COALESCE((
               SELECT array_agg(dc.center_name ORDER BY dc.center_name)
               FROM supervision_definition_centers dc WHERE dc.definition_id = d.id
             ), ARRAY[]::varchar[]) AS centers
      FROM supervision_definitions d
      LEFT JOIN supervision_objects o ON o.id = d.canonical_object_id
      LEFT JOIN supervision_object_categories c ON c.id = o.category_id
      WHERE ${conditions.join(' AND ')}
      ORDER BY d.plan_number
      LIMIT 2000`, values);
    return result.rows;
  }

  async listSemanticContexts({ projectId = '', chapterId = '' } = {}) {
    if (!projectId) return [];
    const values = [ projectId ];
    const chapterCondition = chapterId ? 'AND si.chapter_id = $2' : '';
    if (chapterId) values.push(chapterId);
    const result = await this.pool.query(`
      SELECT d.id, d.plan_number, d.object_name, d.object_category, d.check_layer,
             d.check_method, d.description, d.steps, d.frequency, d.access_mode,
             d.canonical_object_id AS object_id, o.canonical_name AS master_object_name,
             COALESCE((
               SELECT jsonb_agg(jsonb_build_object(
                 'id', si.id, 'standard_number', si.standard_number, 'item_code', si.item_code,
                 'title', si.title, 'content', si.content,
                 'chapter_id', si.chapter_id, 'chapter_code', sc.code, 'chapter_name', sc.name
               ) ORDER BY sc.sort_order, si.standard_number)
               FROM supervision_definition_standard_items dsi
               JOIN standard_items si ON si.id = dsi.standard_item_id
               JOIN standard_chapters sc ON sc.id = si.chapter_id
               WHERE dsi.definition_id = d.id
                 AND EXISTS (
                   SELECT 1 FROM project_standard_items psi
                   WHERE psi.project_id = $1 AND psi.standard_item_id = si.id
                 )
                 ${chapterCondition}
             ), '[]'::jsonb) AS standard_items
      FROM supervision_definitions d
      LEFT JOIN supervision_objects o ON o.id = d.canonical_object_id
      WHERE d.status = 'active'
        AND EXISTS (
          SELECT 1 FROM supervision_definition_standard_items linked_dsi
          JOIN project_standard_items linked_psi
            ON linked_psi.standard_item_id = linked_dsi.standard_item_id AND linked_psi.project_id = $1
          JOIN standard_items linked_si ON linked_si.id = linked_dsi.standard_item_id
          WHERE linked_dsi.definition_id = d.id
            ${chapterId ? 'AND linked_si.chapter_id = $2' : ''}
        )
      ORDER BY d.plan_number
      LIMIT 2000`, values);
    return result.rows;
  }

  async listObjectContexts({ objectId = '' } = {}) {
    const values = [];
    const conditions = [ `o.status = 'active'` ];
    if (objectId) {
      values.push(objectId);
      conditions.push(`o.id = $${values.length}`);
    }
    const result = await this.pool.query(`
      SELECT o.id, o.canonical_name, c.name AS master_category,
             COALESCE(array_agg(DISTINCT NULLIF(btrim(d.object_category), ''))
               FILTER (WHERE d.id IS NOT NULL), ARRAY[]::text[]) AS plan_categories,
             count(DISTINCT d.id)::integer AS plan_count
      FROM supervision_objects o
      LEFT JOIN supervision_object_categories c ON c.id = o.category_id
      LEFT JOIN supervision_definitions d ON d.canonical_object_id = o.id AND d.status = 'active'
      WHERE ${conditions.join(' AND ')}
      GROUP BY o.id, c.name
      ORDER BY o.canonical_name
      LIMIT 1000`, values);
    return result.rows;
  }

  async listCoverageContexts({ projectId = '', standardItemId = '' } = {}) {
    const values = [];
    const conditions = [ `psa.applicability = 'applicable'` ];
    if (projectId) {
      values.push(projectId);
      conditions.push(`p.id = $${values.length}`);
    }
    if (standardItemId) {
      values.push(standardItemId);
      conditions.push(`si.id = $${values.length}`);
    }
    const result = await this.pool.query(`
      SELECT p.id AS project_id, p.name AS project_name,
             si.id AS standard_item_id, si.item_code, si.standard_number, si.title, si.content,
             psa.status, psa.applicability, psa.clause_assignment, psa.assignment_details,
             psa.compliance_description, psa.actual_evidence,
             count(DISTINCT d.id)::integer AS linked_plan_count,
             COALESCE(array_agg(DISTINCT d.plan_number ORDER BY d.plan_number)
               FILTER (WHERE d.id IS NOT NULL), ARRAY[]::bigint[]) AS plan_numbers
      FROM project_standard_answers psa
      JOIN projects p ON p.id = psa.project_id
      JOIN standard_items si ON si.id = psa.standard_item_id
      LEFT JOIN supervision_definition_standard_items dsi ON dsi.standard_item_id = si.id
      LEFT JOIN supervision_definitions d ON d.id = dsi.definition_id AND d.status = 'active'
      WHERE ${conditions.join(' AND ')}
      GROUP BY p.id, p.name, si.id, psa.id
      ORDER BY p.name, si.standard_number
      LIMIT 2000`, values);
    return result.rows;
  }

  async upsertCandidates(candidates) {
    if (!candidates.length) return { inserted: 0, updated: 0 };
    const client = await this.pool.connect();
    let inserted = 0;
    let updated = 0;
    try {
      await client.query('BEGIN');
      for (const candidate of candidates) {
        const result = await client.query(`
          INSERT INTO supervision_joint_reviews
            (review_type, severity, fingerprint, context_hash, standard_item_id, project_id,
             definition_id, object_id, title, summary, rule_reason, context)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
          ON CONFLICT (fingerprint) DO UPDATE SET
            severity = EXCLUDED.severity,
            context_hash = EXCLUDED.context_hash,
            standard_item_id = EXCLUDED.standard_item_id,
            project_id = EXCLUDED.project_id,
            definition_id = EXCLUDED.definition_id,
            object_id = EXCLUDED.object_id,
            title = EXCLUDED.title,
            summary = EXCLUDED.summary,
            rule_reason = EXCLUDED.rule_reason,
            context = EXCLUDED.context,
            ai_status = CASE
              WHEN supervision_joint_reviews.context_hash = EXCLUDED.context_hash
                THEN supervision_joint_reviews.ai_status
              ELSE 'pending'
            END,
            ai_result = CASE
              WHEN supervision_joint_reviews.context_hash = EXCLUDED.context_hash
                THEN supervision_joint_reviews.ai_result
              ELSE NULL
            END,
            ai_error = CASE
              WHEN supervision_joint_reviews.context_hash = EXCLUDED.context_hash
                THEN supervision_joint_reviews.ai_error
              ELSE NULL
            END,
            updated_at = now()
          RETURNING (xmax = 0) AS inserted`, [
          candidate.reviewType, candidate.severity, candidate.fingerprint,
          candidate.contextHash, candidate.standardItemId || null, candidate.projectId || null,
          candidate.definitionId || null, candidate.objectId || null, candidate.title,
          candidate.summary, candidate.ruleReason || null, JSON.stringify(candidate.context || {}),
        ]);
        if (result.rows[0]?.inserted) inserted += 1;
        else updated += 1;
      }
      await client.query('COMMIT');
      return { inserted, updated };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async upsertSemanticCandidates(candidates) {
    if (!candidates.length) return { inserted: 0, updated: 0, failed: 0 };
    const client = await this.pool.connect();
    let inserted = 0;
    let updated = 0;
    let failed = 0;
    try {
      await client.query('BEGIN');
      for (const candidate of candidates) {
        const aiSucceeded = candidate.aiStatus === 'completed';
        const result = await client.query(`
          INSERT INTO supervision_joint_reviews
            (review_type, severity, fingerprint, context_hash, standard_item_id, project_id,
             definition_id, object_id, chapter_id, chapter_ids, title, summary, rule_reason, context,
             ai_status, ai_result, ai_model, prompt_version, ai_input_hash, ai_error, ai_reviewed_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
                  $14, $15, $16, $17, $18, $19, $20, $21)
          ON CONFLICT (fingerprint) DO UPDATE SET
            severity = EXCLUDED.severity,
            context_hash = EXCLUDED.context_hash,
            standard_item_id = EXCLUDED.standard_item_id,
            project_id = EXCLUDED.project_id,
            definition_id = EXCLUDED.definition_id,
            object_id = EXCLUDED.object_id,
            chapter_id = EXCLUDED.chapter_id,
            chapter_ids = EXCLUDED.chapter_ids,
            title = EXCLUDED.title,
            summary = EXCLUDED.summary,
            rule_reason = EXCLUDED.rule_reason,
            context = EXCLUDED.context,
            ai_status = EXCLUDED.ai_status,
            ai_result = EXCLUDED.ai_result,
            ai_model = EXCLUDED.ai_model,
            prompt_version = EXCLUDED.prompt_version,
            ai_input_hash = EXCLUDED.ai_input_hash,
            ai_error = EXCLUDED.ai_error,
            ai_reviewed_at = EXCLUDED.ai_reviewed_at,
            updated_at = now()
          RETURNING (xmax = 0) AS inserted`, [
          candidate.reviewType, candidate.severity, candidate.fingerprint, candidate.contextHash,
          candidate.standardItemId || null, candidate.projectId || null, candidate.definitionId || null,
          candidate.objectId || null, candidate.chapterId || null, candidate.chapterIds || [],
          candidate.title, candidate.summary,
          candidate.ruleReason || null, JSON.stringify(candidate.context || {}),
          candidate.aiStatus || 'pending', candidate.aiResult ? JSON.stringify(candidate.aiResult) : null,
          candidate.aiModel || null, candidate.promptVersion || null, candidate.aiInputHash || null,
          candidate.aiError || null, aiSucceeded ? new Date() : null,
        ]);
        if (result.rows[0]?.inserted) inserted += 1;
        else updated += 1;
        if (!aiSucceeded) failed += 1;
      }
      await client.query('COMMIT');
      return { inserted, updated, failed };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async listChapterReviewSummaries({ projectId, chapterIds = [] }) {
    if (!projectId || !chapterIds.length) return [];
    const result = await this.pool.query(`
      SELECT linked_chapter.chapter_id,
             count(*)::integer AS pending_count,
             count(*) FILTER (WHERE r.ai_result->>'semanticRelation' = 'same_check')::integer AS same_check_count,
             max(r.updated_at) AS latest_at
      FROM supervision_joint_reviews r
      CROSS JOIN LATERAL unnest(r.chapter_ids) AS linked_chapter(chapter_id)
      WHERE r.project_id = $1 AND linked_chapter.chapter_id = ANY($2::uuid[])
        AND r.review_type = 'semantic_duplicate'
        AND r.human_decision IS NULL
      GROUP BY linked_chapter.chapter_id`, [ projectId, chapterIds ]);
    return result.rows;
  }

  async listReviews({ reviewType = '', humanDecision = '', definitionId = '', objectId = '', standardItemId = '', projectId = '', chapterId = '' } = {}) {
    const conditions = [];
    const values = [];
    if (reviewType) {
      values.push(reviewType);
      conditions.push(`r.review_type = $${values.length}`);
    }
    if (humanDecision === 'pending') {
      conditions.push(`r.human_decision IS NULL`);
    } else if (humanDecision) {
      values.push(humanDecision);
      conditions.push(`r.human_decision = $${values.length}`);
    }
    for (const [ field, value ] of [
      [ 'definition_id', definitionId ], [ 'object_id', objectId ], [ 'standard_item_id', standardItemId ],
      [ 'project_id', projectId ],
    ]) {
      if (value) {
        values.push(value);
        conditions.push(`r.${field} = $${values.length}`);
      }
    }
    if (chapterId) {
      values.push(chapterId);
      conditions.push(`r.chapter_ids @> ARRAY[$${values.length}]::uuid[]`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = await this.pool.query(`
      SELECT r.*, d.plan_number, d.object_name,
             si.standard_number, si.item_code, si.title AS standard_title,
             p.name AS project_name, o.canonical_name AS object_name_master,
             sc.code AS chapter_code, sc.name AS chapter_name
      FROM supervision_joint_reviews r
      LEFT JOIN supervision_definitions d ON d.id = r.definition_id
      LEFT JOIN standard_items si ON si.id = r.standard_item_id
      LEFT JOIN projects p ON p.id = r.project_id
      LEFT JOIN supervision_objects o ON o.id = r.object_id
      LEFT JOIN standard_chapters sc ON sc.id = r.chapter_id
      ${where}
      ORDER BY CASE r.severity WHEN 'error' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END,
               r.updated_at DESC
      LIMIT 1000`, values);
    return result.rows;
  }

  async findById(id) {
    const result = await this.pool.query(`
      SELECT r.*, d.plan_number, d.object_name, si.standard_number, si.item_code,
             p.name AS project_name, o.canonical_name AS object_name_master,
             sc.code AS chapter_code, sc.name AS chapter_name
      FROM supervision_joint_reviews r
      LEFT JOIN supervision_definitions d ON d.id = r.definition_id
      LEFT JOIN standard_items si ON si.id = r.standard_item_id
      LEFT JOIN projects p ON p.id = r.project_id
      LEFT JOIN supervision_objects o ON o.id = r.object_id
      LEFT JOIN standard_chapters sc ON sc.id = r.chapter_id
      WHERE r.id = $1`, [ id ]);
    return result.rows[0] || null;
  }

  async isChapterResponsible({ projectId, chapterId = null, chapterIds = [], userId }) {
    const linkedChapterIds = chapterIds.length ? chapterIds : (chapterId ? [ chapterId ] : []);
    if (!projectId || !linkedChapterIds.length || !userId) return false;
    const result = await this.pool.query(`
      SELECT 1 FROM chapter_responsibilities
      WHERE project_id = $1 AND chapter_id = ANY($2::uuid[]) AND user_id = $3
      LIMIT 1`, [ projectId, linkedChapterIds, userId ]);
    return result.rowCount > 0;
  }

  async listUserResponsibleChapterIds({ projectId, userId }) {
    if (!projectId || !userId) return [];
    const result = await this.pool.query(`
      SELECT chapter_id
      FROM chapter_responsibilities
      WHERE project_id = $1 AND user_id = $2`, [ projectId, userId ]);
    return result.rows.map(row => String(row.chapter_id));
  }

  async saveAiResult(id, { result, model, promptVersion, inputHash }) {
    const query = await this.pool.query(`
      UPDATE supervision_joint_reviews
      SET ai_status = 'completed', ai_result = $2, ai_model = $3, prompt_version = $4,
          ai_input_hash = $5, ai_error = NULL, ai_reviewed_at = now(), updated_at = now()
      WHERE id = $1 RETURNING *`, [ id, JSON.stringify(result), model || null, promptVersion, inputHash ]);
    return query.rows[0] || null;
  }

  async saveAiError(id, error) {
    const query = await this.pool.query(`
      UPDATE supervision_joint_reviews
      SET ai_status = 'failed', ai_error = $2, updated_at = now()
      WHERE id = $1 RETURNING *`, [ id, error.message ]);
    return query.rows[0] || null;
  }

  async saveHumanDecision(id, { decision, notes, reviewerId }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const query = await client.query(`
        UPDATE supervision_joint_reviews
        SET human_decision = $2, human_notes = $3, reviewer_id = $4,
            reviewed_at = now(), updated_at = now()
        WHERE id = $1 RETURNING *`, [ id, decision, notes || null, reviewerId || null ]);
      const review = query.rows[0];
      if (!review) {
        await client.query('ROLLBACK');
        return null;
      }
      await client.query(`
        INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        VALUES ($1, 'review_joint_issue', 'supervision_joint_review', $2, $3)`, [
        reviewerId || null,
        id,
        JSON.stringify({
          decision,
          notes: notes || null,
          reviewType: review.review_type,
          projectId: review.project_id,
          chapterId: review.chapter_id,
          chapterIds: review.chapter_ids || [],
          definitionId: review.definition_id,
          standardItemId: review.standard_item_id,
          objectId: review.object_id,
        }),
      ]);
      await client.query('COMMIT');
      return review;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

module.exports = JointReviewRepository;
