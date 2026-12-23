'use strict';

const { searchTermPatterns, splitSearchTerms } = require('../lib/evidenceSearch');
const { evidenceAliases, sourceDirectoryAliases } = require('../lib/evidenceDescriptors');
const VALID_STATUSES = new Set([ 'pending_review', 'active', 'expired', 'archived', 'rejected' ]);

class EvidenceRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async list({
    projectId, search = '', status = '', categoryId = '',
    rootOnly = false, fileOnly = false, period = '', year = '',
    scope = 'current', confidentiality = '', candidateEligible = null,
    updatedFrom = '', updatedTo = '', periodExact = '', periodFrom = '', periodTo = '',
    excludeCategoryIds = [], branchCategoryIds = null,
    branchCenterId = '', categorySubtreeIds = null,
    sortBy = 'name', sortDirection = 'asc', page = 1, pageSize = 20,
  }) {
    const globalScope = scope === 'all';
    const nameCollation = 'COLLATE "zh-Hans-x-icu"';
    const sortColumns = {
      name: `e.name ${nameCollation}`,
      category: 'COALESCE(ec.name, \'\')',
      status: 'e.status',
      size: 'COALESCE(b.size_bytes, 0)',
      references: '(SELECT count(*)::integer FROM answer_evidence ae_count WHERE ae_count.evidence_id = e.id)',
      updated_at: 'e.updated_at',
    };
    const sortExpression = sortColumns[sortBy] || sortColumns.name;
    const sortOrder = sortDirection === 'asc' ? 'ASC' : 'DESC';
    const sortClause = `${sortExpression} ${sortOrder} NULLS LAST, e.id ASC`;
    const predicates = [ 'e.project_id = $1' ];
    const values = [ projectId ];
    if (fileOnly) predicates.push("e.evidence_kind = 'file'");
    if (VALID_STATUSES.has(status)) {
      values.push(status);
      predicates.push(`e.status = $${values.length}`);
    }
    if (Array.isArray(categorySubtreeIds)) {
      // 显式选择了“目录（含子目录）”时，该范围替代当前目录范围。
      if (categorySubtreeIds.length) {
        values.push(categorySubtreeIds);
        predicates.push(`e.category_id = ANY($${values.length}::uuid[])`);
      } else {
        predicates.push('false');
      }
    } else if (globalScope) {
      // 全局查找跨越当前目录，不限制 category_id（含未分类记录）。
    } else if (rootOnly) {
      predicates.push('e.category_id IS NULL');
    } else if (categoryId) {
      values.push(categoryId);
      predicates.push(`e.category_id = $${values.length}`);
    }
    if (globalScope) {
      // 参照树仅用于对照原始来源，不参与日常查找（包括显式目录范围）。
      const excluded = (Array.isArray(excludeCategoryIds) ? excludeCategoryIds : [])
        .filter(id => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(id)));
      if (excluded.length) {
        values.push(excluded);
        predicates.push(`(e.category_id IS NULL OR NOT (e.category_id = ANY($${values.length}::uuid[])))`);
      }
    }
    if (Array.isArray(branchCategoryIds)) {
      // 分支下的证据可能直接带云中心，也可能在虚拟目录/普通目录子树中。
      // 中心 ID 已由调用方校验，避免在此重复拼装不安全的输入。
      const branchParts = [];
      if (branchCategoryIds.length) {
        values.push(branchCategoryIds);
        branchParts.push(`e.category_id = ANY($${values.length}::uuid[])`);
      }
      if (branchCenterId && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(branchCenterId)) {
        values.push(branchCenterId);
        branchParts.push(`e.cloud_center_id = $${values.length}`);
      }
      predicates.push(branchParts.length ? `(${branchParts.join(' OR ')})` : 'false');
    }
    if ([ 'public', 'internal', 'confidential' ].includes(confidentiality)) {
      values.push(confidentiality);
      predicates.push(`e.confidentiality = $${values.length}`);
    }
    if (typeof candidateEligible === 'boolean') {
      values.push(candidateEligible);
      predicates.push(`e.candidate_eligible = $${values.length}`);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(updatedFrom)) {
      values.push(updatedFrom);
      predicates.push(`e.updated_at >= $${values.length}::date`);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(updatedTo)) {
      values.push(updatedTo);
      predicates.push(`e.updated_at < ($${values.length}::date + interval '1 day')`);
    }
    if (periodExact) {
      values.push(periodExact);
      predicates.push(`COALESCE(e.evidence_period, 'baseline') = $${values.length}`);
    }
    if (/^\d{4}(?:-(?:0[1-9]|1[0-2]|Q[1-4]))?$/.test(periodFrom) && periodFrom !== 'baseline') {
      values.push(periodFrom);
      predicates.push(`e.evidence_period >= $${values.length}`);
    }
    if (/^\d{4}(?:-(?:0[1-9]|1[0-2]|Q[1-4]))?$/.test(periodTo) && periodTo !== 'baseline') {
      values.push(periodTo);
      predicates.push(`e.evidence_period <= $${values.length}`);
    }
    if (/^20\d{2}$/.test(year)) {
      values.push(year);
      predicates.push(`e.evidence_period LIKE $${values.length} || '%'`);
    }
    if (period === 'baseline') {
      predicates.push(`COALESCE(e.evidence_period, 'baseline') = 'baseline'`);
    } else if (/^20\d{2}(?:-(?:0[1-9]|1[0-2]|Q[1-4]))?$/.test(period)) {
      values.push(period);
      predicates.push(`e.evidence_period = $${values.length}`);
    }
    // 多个关键词按 AND 处理：每个关键词都必须命中至少一个字段。
    for (const term of splitSearchTerms(search)) {
      values.push(`%${term}%`);
      predicates.push(`(
        e.name ILIKE $${values.length}
        OR COALESCE(e.code, '') ILIKE $${values.length}
        OR COALESCE(ec.name, '') ILIKE $${values.length}
        OR COALESCE(e.topic, '') ILIKE $${values.length}
        OR COALESCE(e.description, '') ILIKE $${values.length}
        OR COALESCE(v.original_filename, '') ILIKE $${values.length}
        OR COALESCE(e.import_source_paths::text, '') ILIKE $${values.length}
      )`);
    }

    const where = predicates.join(' AND ');
    const count = await this.pool.query(`
      SELECT count(*)::integer AS total
      FROM evidence_materials e
      LEFT JOIN evidence_categories ec ON ec.id = e.category_id
      LEFT JOIN LATERAL (
        SELECT original_filename FROM evidence_versions
        WHERE evidence_id = e.id AND is_current = true LIMIT 1
      ) v ON true
      WHERE ${where}`, values);
    const total = Number(count.rows[0]?.total || 0);
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    const currentPage = Math.min(Math.max(Number(page) || 1, 1), pageCount);
    const rows = await this.pool.query(`
      SELECT e.id, e.project_id, e.cloud_center_id, e.category_id, e.code, e.name, e.evidence_kind,
             ec.name AS category_name, ec.code AS category_code,
             e.topic, e.evidence_period, e.description, e.confidentiality,
             e.import_source_paths, e.import_staged_path, e.candidate_eligible,
             e.copied_from_evidence_id,
             e.metadata->>'referenceTree' AS reference_tree,
             src.name AS copied_from_name, src.code AS copied_from_code,
             e.effective_from, e.effective_to, e.status, e.created_by,
             e.approved_by, e.approved_at, e.created_at, e.updated_at,
             v.id AS current_version_id, v.version_no, v.original_filename,
             v.original_filename AS current_original_filename, v.uploaded_at,
             b.id AS blob_id, b.sha256, b.size_bytes, b.mime_type,
             b.storage_driver, b.storage_bucket, b.storage_key,
             cc.name AS cloud_center_name,
             u.display_name AS created_by_name,
             au.display_name AS approved_by_name,
             (SELECT count(*)::integer FROM answer_evidence ae WHERE ae.evidence_id = e.id) AS answer_ref_count,
             (SELECT count(*)::integer FROM result_evidence re WHERE re.evidence_id = e.id) AS result_ref_count,
             (SELECT count(*)::integer FROM evidence_versions ev WHERE ev.evidence_id = e.id) AS version_count
      FROM evidence_materials e
      LEFT JOIN evidence_categories ec ON ec.id = e.category_id
      LEFT JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
      LEFT JOIN evidence_blobs b ON b.id = v.blob_id
      LEFT JOIN cloud_centers cc ON cc.id = e.cloud_center_id
      LEFT JOIN users u ON u.id = e.created_by
      LEFT JOIN users au ON au.id = e.approved_by
      LEFT JOIN evidence_materials src ON src.id = e.copied_from_evidence_id
      WHERE ${where}
      ORDER BY ${sortClause}
      LIMIT $${values.length + 1} OFFSET $${values.length + 2}`, [
      ...values, pageSize, (currentPage - 1) * pageSize,
    ]);
    return {
      rows: rows.rows, total, page: currentPage, pageSize, pageCount,
      sortBy, sortDirection: sortDirection === 'asc' ? 'asc' : 'desc',
    };
  }

  async findBlobBySha(sha256) {
    const result = await this.pool.query(
      'SELECT * FROM evidence_blobs WHERE sha256 = $1',
      [ sha256 ]
    );
    return result.rows[0] || null;
  }

  async listCategories(projectId) {
    const result = await this.pool.query(`
      WITH RECURSIVE category_tree AS (
        SELECT id, parent_id, id AS root_id, ARRAY[id] AS path_ids,
               ARRAY[name]::text[] AS path_names, ARRAY[sort_order] AS path_order
        FROM evidence_categories
        WHERE project_id = $1 AND parent_id IS NULL
        UNION ALL
        SELECT child.id, child.parent_id, parent.root_id,
               parent.path_ids || child.id, parent.path_names || child.name,
               parent.path_order || child.sort_order
        FROM evidence_categories child
        JOIN category_tree parent ON child.parent_id = parent.id
        WHERE child.project_id = $1
      ), direct AS (
        SELECT e.category_id,
               count(*)::integer AS direct_total,
               count(*) FILTER (WHERE e.status = 'active')::integer AS direct_active_count,
               count(*) FILTER (WHERE e.status = 'pending_review')::integer AS direct_pending_count,
               COALESCE(sum(b.size_bytes), 0)::bigint AS direct_size_bytes
        FROM evidence_materials e
        LEFT JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
        LEFT JOIN evidence_blobs b ON b.id = v.blob_id
        WHERE e.project_id = $1 AND e.category_id IS NOT NULL
        GROUP BY e.category_id
      ), subtree AS (
        SELECT ancestor_id AS category_id,
               sum(d.direct_total)::integer AS total,
               sum(d.direct_active_count)::integer AS active_count,
               sum(d.direct_pending_count)::integer AS pending_count,
               COALESCE(sum(d.direct_size_bytes), 0)::bigint AS size_bytes
        FROM category_tree descendant
        JOIN direct d ON d.category_id = descendant.id
        CROSS JOIN LATERAL unnest(descendant.path_ids) ancestor_id
        GROUP BY ancestor_id
      ), child_counts AS (
        SELECT parent_id, count(*)::integer AS child_count
        FROM evidence_categories
        WHERE project_id = $1 AND parent_id IS NOT NULL
        GROUP BY parent_id
      )
      SELECT c.id, c.parent_id, c.subject_id, c.code, c.name, c.description, c.sort_order,
             c.is_active, c.is_periodic, c.content_periodicity, c.is_virtual, c.is_referenceable, c.reference_visibility,
             c.reference_cloud_center_id, c.reference_cloud_center_ids,
             c.reference_package_version_id, c.reference_aliases,
             ref_pkg.id AS reference_package_id,
             ref_pkg.state AS reference_package_state,
             tree.root_id, tree.path_ids, tree.path_names,
             COALESCE(st.total, 0)::integer AS total,
             COALESCE(st.active_count, 0)::integer AS active_count,
             COALESCE(st.pending_count, 0)::integer AS pending_count,
             COALESCE(st.size_bytes, 0)::bigint AS size_bytes,
             COALESCE(d.direct_total, 0)::integer AS direct_total,
             COALESCE(d.direct_active_count, 0)::integer AS direct_active_count,
             COALESCE(d.direct_pending_count, 0)::integer AS direct_pending_count,
             COALESCE(d.direct_size_bytes, 0)::bigint AS direct_size_bytes,
             COALESCE(cc.child_count, 0)::integer AS child_count
      FROM evidence_categories c
      JOIN category_tree tree ON tree.id = c.id
      LEFT JOIN evidence_package_versions ref_version ON ref_version.id = c.reference_package_version_id
      LEFT JOIN evidence_packages ref_pkg ON ref_pkg.id = ref_version.package_id
      LEFT JOIN subtree st ON st.category_id = c.id
      LEFT JOIN direct d ON d.category_id = c.id
      LEFT JOIN child_counts cc ON cc.parent_id = c.id
      WHERE c.project_id = $1
      ORDER BY tree.path_order,
               array_to_string(tree.path_names, ' / ') COLLATE "zh-Hans-x-icu",
               c.name COLLATE "zh-Hans-x-icu"`, [ projectId ]);
    return result.rows;
  }

  async findCategory(projectId, categoryId) {
    if (!categoryId) return null;
    const result = await this.pool.query(`
      SELECT id, project_id, parent_id, subject_id, code, name, description, sort_order,
             is_active, is_periodic, content_periodicity, is_virtual, is_referenceable, reference_visibility,
             reference_cloud_center_id, reference_cloud_center_ids,
             reference_package_version_id, reference_aliases
      FROM evidence_categories
      WHERE id = $1 AND project_id = $2`, [ categoryId, projectId ]);
    return result.rows[0] || null;
  }

  async listSubtreeFolderMembers(projectId, categoryId) {
    const result = await this.pool.query(`
      WITH RECURSIVE subtree AS (
        SELECT id, parent_id, name FROM evidence_categories WHERE project_id = $1 AND id = $2
        UNION ALL
        SELECT child.id, child.parent_id, child.name
        FROM evidence_categories child JOIN subtree parent ON child.parent_id = parent.id
        WHERE child.project_id = $1
      )
      SELECT child.name AS member_name, 'folder'::text AS member_kind, child.parent_id AS parent_category_id, NULL::uuid AS category_id
      FROM subtree child WHERE child.id <> $2
      UNION ALL
      SELECT v.original_filename AS member_name, 'file'::text AS member_kind, NULL::uuid AS parent_category_id, e.category_id
      FROM evidence_materials e
      JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
      WHERE e.project_id = $1 AND e.evidence_kind = 'file'
        AND e.category_id IN (SELECT id FROM subtree)
      ORDER BY member_name`, [ projectId, categoryId ]);
    return result.rows;
  }

  async createBranchVirtualCategories({
    projectId, parentId, actorId, namesByCenterId, description,
  }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const parent = await client.query(`
        SELECT id, is_periodic FROM evidence_categories
        WHERE id = $1 AND project_id = $2 AND is_active = true
        FOR UPDATE`, [ parentId, projectId ]);
      if (!parent.rowCount) {
        const error = new Error('父目录不存在或已停用');
        error.code = 'CATEGORY_NOT_FOUND';
        throw error;
      }
      const centers = await client.query(`
        SELECT cc.id, cc.code, cc.name, cc.short_name
        FROM project_cloud_centers pcc
        JOIN cloud_centers cc ON cc.id = pcc.cloud_center_id
        WHERE pcc.project_id = $1
        ORDER BY cc.name, cc.code`, [ projectId ]);
      if (!centers.rowCount) {
        const error = new Error('当前项目尚未配置分支机构');
        error.code = 'NO_PROJECT_BRANCHES';
        throw error;
      }
      const existing = await client.query(`
        SELECT id, name, reference_cloud_center_ids
        FROM evidence_categories
        WHERE project_id = $1 AND parent_id = $2 AND is_virtual = true
        FOR UPDATE`, [ projectId, parentId ]);
      const existingCenterIds = new Set(existing.rows.flatMap(row =>
        Array.isArray(row.reference_cloud_center_ids) ? row.reference_cloud_center_ids : []));
      const maxSort = await client.query(`
        SELECT COALESCE(max(sort_order), 0)::integer AS max_sort
        FROM evidence_categories
        WHERE project_id = $1 AND parent_id = $2`, [ projectId, parentId ]);
      let sortOrder = Number(maxSort.rows[0].max_sort) + 10;
      const created = [];
      const skipped = [];
      for (const center of centers.rows) {
        if (existingCenterIds.has(center.id)) {
          skipped.push(center);
          continue;
        }
        const branchCode = String(center.code || center.id)
          .replace(/^BRANCH-/, '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
        const code = `BRANCH-DIR-${branchCode}-${Date.now().toString(36).toUpperCase()}-${created.length + 1}`.slice(0, 40);
        const result = await client.query(`
          INSERT INTO evidence_categories
            (project_id, parent_id, code, name, description, sort_order, is_periodic,
             content_periodicity, is_virtual, is_referenceable, reference_visibility,
             reference_cloud_center_id, reference_cloud_center_ids, reference_aliases,
             created_by, updated_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7, 'none', true, false, 'branch',
                  $8, $9::jsonb, '[]'::jsonb, $10, now())
          RETURNING *`, [
          projectId,
          parentId,
          code,
          namesByCenterId[center.id],
          description || `按项目分支机构自动创建：${center.short_name || center.name}`,
          sortOrder,
          parent.rows[0].is_periodic,
          center.id,
          JSON.stringify([ center.id ]),
          actorId || null,
        ]);
        created.push({ ...result.rows[0], center });
        existingCenterIds.add(center.id);
        sortOrder += 10;
      }
      if (created.length) {
        await client.query(`
          INSERT INTO audit_logs
            (actor_user_id, action, entity_type, entity_id, metadata)
          VALUES ($1, 'evidence_batch_create_branch_categories', 'evidence_category', $2, $3::jsonb)`, [
          actorId || null,
          parentId,
          JSON.stringify({
            created: created.map(item => ({
              id: item.id,
              cloudCenterId: item.center.id,
              cloudCenterName: item.center.name,
            })),
            skipped: skipped.map(center => ({
              cloudCenterId: center.id,
              cloudCenterName: center.name,
            })),
          }),
        ]);
      }
      await client.query('COMMIT');
      return { created, skipped, totalBranches: centers.rowCount };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async createCategory({ projectId, parentId = null, name, code, description, sortOrder, isPeriodic = false,
    isVirtual = false, isReferenceable = false, referenceVisibility = 'public', referenceCloudCenterId = null,
    contentPeriodicity = 'none',
    referencePackageVersionId = null, referenceAliases = [], referenceCloudCenterIds = [], actorId }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      if (parentId) {
        const parent = await client.query(`
          SELECT id, is_periodic, content_periodicity FROM evidence_categories
          WHERE id = $1 AND project_id = $2`, [ parentId, projectId ]);
        if (!parent.rowCount) throw new Error('父分类不属于当前项目');
        isPeriodic = parent.rows[0].is_periodic;
      }
      const result = await client.query(`
        INSERT INTO evidence_categories
           (project_id, parent_id, code, name, description, sort_order, is_periodic, content_periodicity,
           is_virtual, is_referenceable, reference_visibility, reference_cloud_center_id,
           reference_package_version_id, reference_aliases, reference_cloud_center_ids, created_by, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, now())
        RETURNING *`, [
        projectId, parentId, code, name, description, sortOrder, isPeriodic, contentPeriodicity,
        isVirtual, isReferenceable, referenceVisibility, referenceCloudCenterId, referencePackageVersionId,
        JSON.stringify(referenceAliases), JSON.stringify(referenceCloudCenterIds),
        actorId || null,
      ]);
      await this.recordAudit(client, actorId, 'create_category', result.rows[0].id, {
        projectId, parentId, code, name,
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

  async updateCategory({
    projectId, categoryId, name, description, sortOrder, isActive,
    isPeriodic, contentPeriodicity = 'none', isVirtual = false, isReferenceable = false, referenceVisibility = 'public',
    referenceCloudCenterId = null, referencePackageVersionId = null, referenceAliases = [],
    referenceCloudCenterIds = [], propagateReferenceScope = false, actorId,
  }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(`
        UPDATE evidence_categories
        SET name = $3, description = $4, sort_order = $5, is_active = $6,
            is_periodic = $7, content_periodicity = $8, is_virtual = $9, is_referenceable = $10, reference_visibility = $11,
            reference_cloud_center_id = $12, reference_package_version_id = $13,
            reference_aliases = $14::jsonb, reference_cloud_center_ids = $15::jsonb,
            updated_at = now()
        WHERE id = $1 AND project_id = $2
        RETURNING *`, [
        categoryId, projectId, name, description, sortOrder, isActive, isPeriodic, contentPeriodicity,
        isVirtual, isReferenceable, referenceVisibility, referenceCloudCenterId, referencePackageVersionId,
        JSON.stringify(referenceAliases), JSON.stringify(referenceCloudCenterIds),
      ]);
      if (result.rowCount) {
        await client.query(`
          UPDATE evidence_materials
          SET updated_at = now()
          WHERE project_id = $1 AND category_id = $2`, [ projectId, categoryId ]);
        await client.query(`
          WITH RECURSIVE subtree AS (
            SELECT id FROM evidence_categories WHERE project_id = $1 AND id = $2
            UNION ALL
            SELECT child.id FROM evidence_categories child
            JOIN subtree parent ON child.parent_id = parent.id
            WHERE child.project_id = $1
          ), eligibility AS (
            SELECT material.id,
                   NOT EXISTS (
                     WITH RECURSIVE lineage AS (
                       SELECT id, parent_id, is_virtual FROM evidence_categories WHERE id = material.category_id
                       UNION ALL
                       SELECT parent.id, parent.parent_id, parent.is_virtual
                       FROM evidence_categories parent JOIN lineage child ON child.parent_id = parent.id
                     )
                     SELECT 1 FROM lineage WHERE is_virtual
                   ) AS candidate_eligible
            FROM evidence_materials material
            WHERE material.project_id = $1 AND material.category_id IN (SELECT id FROM subtree)
          )
          UPDATE evidence_materials material
          SET candidate_eligible = eligibility.candidate_eligible, updated_at = now()
          FROM eligibility
          WHERE material.id = eligibility.id
            AND material.candidate_eligible IS DISTINCT FROM eligibility.candidate_eligible`, [
          projectId, categoryId,
        ]);
        if (propagateReferenceScope) {
          await client.query(`
            WITH RECURSIVE subtree AS (
              SELECT id FROM evidence_categories WHERE project_id = $1 AND parent_id = $2
              UNION ALL
              SELECT child.id FROM evidence_categories child
              JOIN subtree parent ON child.parent_id = parent.id
              WHERE child.project_id = $1
            )
            UPDATE evidence_categories
            SET reference_visibility = $3,
                reference_cloud_center_id = $4,
                reference_cloud_center_ids = $5::jsonb,
                updated_at = now()
            WHERE project_id = $1 AND id IN (SELECT id FROM subtree)`, [
            projectId, categoryId, referenceVisibility, referenceCloudCenterId,
            JSON.stringify(referenceCloudCenterIds),
          ]);
        }
        await this.recordAudit(client, actorId, 'update_category', categoryId, {
          projectId, name, isActive, isPeriodic, referenceVisibility,
          referenceCloudCenterIds, propagatedReferenceScope: propagateReferenceScope,
        });
      }
      await client.query('COMMIT');
      return result.rows[0] || null;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async deleteEmptyCategory({ projectId, categoryId, actorId }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const category = await client.query(`
        SELECT id, parent_id, code, name, is_virtual
        FROM evidence_categories
        WHERE id = $1 AND project_id = $2
        FOR UPDATE`, [ categoryId, projectId ]);
      if (!category.rowCount) {
        const error = new Error('证据目录不存在');
        error.code = 'CATEGORY_NOT_FOUND';
        throw error;
      }
      const dependencies = await client.query(`
        SELECT
          (SELECT count(*)::integer FROM evidence_categories WHERE parent_id = $1) AS child_count,
          (SELECT count(*)::integer FROM evidence_materials
           WHERE category_id = $1 AND evidence_kind = 'file') AS file_count,
          (SELECT count(*)::integer FROM descriptor_evidence_links
           WHERE evidence_category_id = $1) AS link_count,
          (SELECT count(*)::integer FROM evidence_subjects
           WHERE category_id = $1) AS subject_count`, [ categoryId ]);
      const counts = dependencies.rows[0];
      if (Number(counts.child_count) || Number(counts.file_count)
        || Number(counts.link_count) || Number(counts.subject_count)) {
        const error = new Error('目录非空或仍被证据引用，不能删除');
        error.code = 'CATEGORY_NOT_EMPTY';
        error.details = counts;
        throw error;
      }
      await client.query('DELETE FROM evidence_categories WHERE id = $1 AND project_id = $2', [
        categoryId, projectId,
      ]);
      await this.recordAudit(client, actorId, 'delete_category', categoryId, {
        projectId,
        parentId: category.rows[0].parent_id,
        code: category.rows[0].code,
        name: category.rows[0].name,
        isVirtual: category.rows[0].is_virtual,
      });
      await client.query('COMMIT');
      return category.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async moveCategory({ projectId, categoryId, parentId = null, actorId }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(`
        SELECT id, parent_id FROM evidence_categories
        WHERE id = $1 AND project_id = $2
        FOR UPDATE`, [ categoryId, projectId ]);
      if (!current.rowCount) {
        await client.query('ROLLBACK');
        return null;
      }
      if (parentId) {
        const parent = await client.query(`
          WITH RECURSIVE subtree AS (
            SELECT id FROM evidence_categories WHERE id = $1 AND project_id = $3
            UNION ALL
            SELECT child.id FROM evidence_categories child
            JOIN subtree parent ON child.parent_id = parent.id
            WHERE child.project_id = $3
          )
          SELECT id FROM subtree WHERE id = $2`, [ categoryId, parentId, projectId ]);
        if (parent.rowCount) {
          const error = new Error('分类不能移动到自身或子分类下');
          error.code = 'INVALID_CATEGORY_MOVE';
          throw error;
        }
      }
      const result = await client.query(`
        UPDATE evidence_categories
        SET parent_id = $3, updated_at = now()
        WHERE id = $1 AND project_id = $2
        RETURNING *`, [ categoryId, projectId, parentId ]);
      await this.recordAudit(client, actorId, 'move_category', categoryId, {
        fromParentId: current.rows[0].parent_id,
        toParentId: parentId,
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

  async defaultCategoryNames(projectId) {
    const result = await this.pool.query(`
      SELECT name FROM evidence_categories WHERE project_id = $1 AND code NOT LIKE 'LEGACY-%'`,
    [ projectId ]);
    return new Set(result.rows.map(row => row.name));
  }

  async listOptions(projectId, search = '', limit = 100, { curatedOnly = false, categoryId = null } = {}) {
    const values = [ projectId ];
    const termParams = splitSearchTerms(search).map(term => {
      const [ raw, variant ] = searchTermPatterns(term);
      values.push(raw);
      const rawParam = `$${values.length}`;
      values.push(variant);
      return { rawParam, variantParam: `$${values.length}` };
    });
    let categoryParam = null;
    if (categoryId) {
      values.push(categoryId);
      categoryParam = `$${values.length}`;
    }
    values.push(limit);
    const limitParam = `$${values.length}`;
    // 与证据库查找保持一致：多个关键词按 AND 处理，每个关键词都必须命中。
    // 名称、编号、主题、说明、原始文件名、来源路径和所在目录路径都参与匹配。
    const fileSearch = termParams.length
      ? 'AND (' + termParams.map(({ rawParam, variantParam }) => `(
           e.name ILIKE ${rawParam} OR COALESCE(e.code, '') ILIKE ${rawParam}
           OR COALESCE(e.topic, '') ILIKE ${rawParam}
           OR COALESCE(e.description, '') ILIKE ${rawParam}
           OR COALESCE(v.original_filename, '') ILIKE ${rawParam}
           OR COALESCE(e.import_source_paths::text, '') ILIKE ${rawParam}
           OR COALESCE(array_to_string(ec_path.display_parts, ' / '), '') ILIKE ${rawParam}
           OR e.name ILIKE ${variantParam} OR COALESCE(e.code, '') ILIKE ${variantParam}
           OR COALESCE(e.topic, '') ILIKE ${variantParam}
           OR COALESCE(e.description, '') ILIKE ${variantParam}
           OR COALESCE(v.original_filename, '') ILIKE ${variantParam}
           OR COALESCE(e.import_source_paths::text, '') ILIKE ${variantParam}
           OR COALESCE(array_to_string(ec_path.display_parts, ' / '), '') ILIKE ${variantParam}
         )`).join(' AND ') + ')'
      : '';
    const folderSearch = termParams.length
      ? 'AND (' + termParams.map(({ rawParam, variantParam }) => `(
           c.name ILIKE ${rawParam} OR c.code ILIKE ${rawParam}
           OR COALESCE(array_to_string(cat_path.display_parts, ' / '), '') ILIKE ${rawParam}
           OR c.name ILIKE ${variantParam} OR c.code ILIKE ${variantParam}
           OR COALESCE(array_to_string(cat_path.display_parts, ' / '), '') ILIKE ${variantParam}
         )`).join(' AND ') + ')'
      : '';
    const categoryScope = categoryParam
      ? `AND EXISTS (
           WITH RECURSIVE category_scope AS (
             SELECT id FROM evidence_categories
             WHERE id = ${categoryParam}::uuid AND project_id = $1
             UNION ALL
             SELECT child.id FROM evidence_categories child
             JOIN category_scope parent ON child.parent_id = parent.id
             WHERE child.project_id = $1
           )
           SELECT 1 FROM category_scope WHERE id = %CATEGORY_COLUMN%
         )`
      : '';
    const fileCategoryScope = categoryScope.replace('%CATEGORY_COLUMN%', 'e.category_id');
    const folderCategoryScope = categoryScope.replace('%CATEGORY_COLUMN%', 'c.id');
    const result = await this.pool.query(`
      WITH RECURSIVE category_paths AS (
        SELECT id, parent_id,
               ARRAY[name]::text[] AS label_parts,
               ARRAY[CASE WHEN code ~ '^[0-9]{2}$' THEN code || ' · ' || name ELSE name END]::text[] AS display_parts
        FROM evidence_categories
        WHERE project_id = $1 AND parent_id IS NULL
        UNION ALL
        SELECT child.id, child.parent_id,
               parent.label_parts || child.name,
               parent.display_parts || child.name
        FROM evidence_categories child
        JOIN category_paths parent ON child.parent_id = parent.id
        WHERE child.project_id = $1
      )
      SELECT target.id, target.name, target.category_id, target.category_name,
             target.category_path, target.import_source_paths,
             target.topic, target.cloud_center_id, target.version_id,
             target.original_filename, target.size_bytes, target.mime_type,
             target.status, target.target_type, target.package_version_id,
             target.folder_category_id, target.copied_from_evidence_id,
             target.copied_from_name, target.copied_from_code, target.reference_tree
      FROM (
        SELECT e.id, e.name, e.category_id, ec.name AS category_name,
               '证据库 / ' || array_to_string(ec_path.display_parts, ' / ') AS category_path,
               e.import_source_paths,
               e.topic, e.cloud_center_id, v.id AS version_id,
               v.original_filename, b.size_bytes, b.mime_type, e.status,
               'file'::text AS target_type, NULL::uuid AS package_version_id,
               NULL::uuid AS folder_category_id,
               e.name AS sort_name,
               e.copied_from_evidence_id, src.name AS copied_from_name,
               src.code AS copied_from_code, e.metadata->>'referenceTree' AS reference_tree
        FROM evidence_materials e
        LEFT JOIN evidence_categories ec ON ec.id = e.category_id
        LEFT JOIN category_paths ec_path ON ec_path.id = e.category_id
        LEFT JOIN evidence_materials src ON src.id = e.copied_from_evidence_id
        JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
        JOIN evidence_blobs b ON b.id = v.blob_id
        WHERE e.project_id = $1 AND e.evidence_kind = 'file'
          AND e.candidate_eligible = true
          AND e.status IN ('pending_review', 'active')
          ${curatedOnly ? 'AND e.category_id IS NOT NULL' : ''}
          AND (e.effective_to IS NULL OR e.effective_to >= CURRENT_DATE)
          AND NOT EXISTS (
            WITH RECURSIVE category_path AS (
              SELECT id, parent_id, is_virtual FROM evidence_categories WHERE id = e.category_id
              UNION ALL
              SELECT parent.id, parent.parent_id, parent.is_virtual
              FROM evidence_categories parent JOIN category_path child ON child.parent_id = parent.id
            ) SELECT 1 FROM category_path WHERE is_virtual
          )
          AND COALESCE(ec_path.label_parts[1], '') <> '原始来源证据树（临时参照）'
          ${fileCategoryScope}
          ${fileSearch}
        UNION ALL
        SELECT c.id, (CASE WHEN c.reference_visibility = 'branch' THEN '【特有·' || COALESCE(cc.name, '分支') || '】' ELSE '【公共】' END) || c.name,
               c.id, c.name, '证据库 / ' || array_to_string(cat_path.display_parts, ' / '),
               '[]'::jsonb, NULL, c.reference_cloud_center_id, NULL,
               c.name, NULL, 'application/x-directory', 'active', 'folder'::text, NULL, c.id, c.name
               , NULL::uuid AS copied_from_evidence_id, NULL::text AS copied_from_name,
               NULL::text AS copied_from_code, NULL::text AS reference_tree
        FROM evidence_categories c
        LEFT JOIN category_paths cat_path ON cat_path.id = c.id
        LEFT JOIN cloud_centers cc ON cc.id = c.reference_cloud_center_id
        WHERE c.project_id = $1 AND c.is_active = true AND c.is_referenceable = true AND c.is_virtual = false
          AND NOT EXISTS (
            WITH RECURSIVE category_path AS (
              SELECT id, parent_id, is_virtual FROM evidence_categories WHERE id = c.id
              UNION ALL
              SELECT parent.id, parent.parent_id, parent.is_virtual
              FROM evidence_categories parent JOIN category_path child ON child.parent_id = parent.id
            ) SELECT 1 FROM category_path WHERE is_virtual
          )
          AND (c.reference_visibility = 'public' OR c.reference_cloud_center_id IS NOT NULL)
          AND COALESCE(cat_path.label_parts[1], '') <> '原始来源证据树（临时参照）'
          ${folderCategoryScope}
          ${folderSearch}
      ) target
      ORDER BY target.sort_name COLLATE "zh-Hans-x-icu", target.topic NULLS LAST, target.id
      LIMIT ${limitParam}`, values);
    return result.rows.map(row => ({
      ...row,
      select_value: row.target_type === 'folder' ? `folder:${row.folder_category_id}` : row.id,
    }));
  }

  async findPreviewTarget({ projectId, evidenceId }) {
    const result = await this.pool.query(`
      SELECT e.id AS evidence_id, e.name AS evidence_name, e.status AS evidence_status,
             v.id AS version_id, v.original_filename, b.id AS blob_id,
             b.size_bytes, b.mime_type, b.sha256,
             b.storage_driver, b.storage_bucket, b.storage_key,
             asset.status AS preview_status,
             asset.preview_storage_driver, asset.preview_storage_bucket,
             asset.preview_storage_key, asset.preview_content_type,
             asset.preview_size_bytes, asset.preview_sha256,
             asset.error_message AS preview_error
      FROM evidence_materials e
      JOIN evidence_versions v ON v.evidence_id=e.id AND v.is_current=true
      JOIN evidence_blobs b ON b.id=v.blob_id
      LEFT JOIN evidence_preview_assets asset ON asset.blob_id=b.id
      WHERE e.project_id=$1 AND e.id=$2 AND e.evidence_kind='file'`,
    [ projectId, evidenceId ]);
    return result.rows[0] || null;
  }

  async queuePreview({ blobId }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`
        INSERT INTO evidence_preview_assets (blob_id,status,updated_at)
        VALUES ($1,'pending',now())
        ON CONFLICT (blob_id) DO UPDATE SET
          status=CASE
            WHEN evidence_preview_assets.status='ready' THEN 'ready'
            WHEN evidence_preview_assets.status='processing' THEN 'processing'
            ELSE 'pending'
          END,
          error_message=CASE
            WHEN evidence_preview_assets.status='ready' THEN evidence_preview_assets.error_message
            WHEN evidence_preview_assets.status='processing' THEN evidence_preview_assets.error_message
            ELSE NULL
          END,
          updated_at=now()`, [ blobId ]);
      await client.query(`
        INSERT INTO evidence_preview_jobs (blob_id,status,available_at,updated_at)
        VALUES ($1,'pending',now(),now())
        ON CONFLICT (blob_id) DO UPDATE SET
          status=CASE WHEN evidence_preview_jobs.status='processing' THEN evidence_preview_jobs.status ELSE 'pending' END,
          attempts=CASE WHEN evidence_preview_jobs.status='failed' THEN 0 ELSE evidence_preview_jobs.attempts END,
          available_at=CASE WHEN evidence_preview_jobs.status='processing' THEN evidence_preview_jobs.available_at ELSE now() END,
          last_error=CASE WHEN evidence_preview_jobs.status='processing' THEN evidence_preview_jobs.last_error ELSE NULL END,
          updated_at=now()`, [ blobId ]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async previewJobForBlob(blobId) {
    const result = await this.pool.query(`
      SELECT a.status,a.error_message,j.status AS job_status,j.attempts
      FROM evidence_preview_assets a
      LEFT JOIN evidence_preview_jobs j ON j.blob_id=a.blob_id
      WHERE a.blob_id=$1`, [ blobId ]);
    return result.rows[0] || null;
  }

  async findDownload({ projectId, evidenceId, versionId = null }) {
    const values = [ projectId, evidenceId ];
    let versionPredicate = 'v.is_current = true';
    if (versionId) {
      values.push(versionId);
      versionPredicate = `v.id = $3`;
    }
    const result = await this.pool.query(`
      SELECT e.id, e.name, e.status, v.id AS version_id, v.original_filename,
             b.storage_driver, b.storage_bucket, b.storage_key, b.mime_type, b.size_bytes, b.sha256
      FROM evidence_materials e
      JOIN evidence_versions v ON v.evidence_id = e.id AND ${versionPredicate}
      JOIN evidence_blobs b ON b.id = v.blob_id
      WHERE e.project_id = $1 AND e.id = $2`, values);
    return result.rows[0] || null;
  }

  async findAnswerContext(answerId, projectId) {
    const result = await this.pool.query(`
      SELECT a.id, a.project_id, a.standard_item_id, a.cloud_center_id
      FROM project_standard_answers a
      WHERE a.id = $1 AND a.project_id = $2`, [ answerId, projectId ]);
    return result.rows[0] || null;
  }

  async linkAnswer({ answerId, projectId, evidenceId, actorId }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const answer = await client.query(`
        SELECT id FROM project_standard_answers
        WHERE id = $1 AND project_id = $2 FOR UPDATE`, [ answerId, projectId ]);
      if (!answer.rowCount) {
        const error = new Error('应答记录不存在或不属于当前项目');
        error.code = 'ANSWER_NOT_FOUND';
        throw error;
      }
      const evidence = await client.query(`
        SELECT e.id, v.id AS version_id
        FROM evidence_materials e
        JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
        WHERE e.id = $1 AND e.project_id = $2 AND e.evidence_kind = 'file' AND e.status = 'active'
          AND e.candidate_eligible = true
          AND (e.effective_to IS NULL OR e.effective_to >= CURRENT_DATE)
          AND NOT EXISTS (
            WITH RECURSIVE category_path AS (
              SELECT id,parent_id,is_virtual FROM evidence_categories WHERE id=e.category_id
              UNION ALL
              SELECT parent.id,parent.parent_id,parent.is_virtual
              FROM evidence_categories parent JOIN category_path child ON child.parent_id=parent.id
            ) SELECT 1 FROM category_path WHERE is_virtual
          )
        FOR UPDATE OF e`, [ evidenceId, projectId ]);
      if (!evidence.rowCount) {
        const error = new Error('证据不存在、未审核或已过期');
        error.code = 'EVIDENCE_NOT_AVAILABLE';
        throw error;
      }
      await client.query(`
        INSERT INTO answer_evidence (answer_id, evidence_id, evidence_version_id)
        VALUES ($1, $2, $3)
        ON CONFLICT (answer_id, evidence_id) DO UPDATE SET evidence_version_id = EXCLUDED.evidence_version_id`,
      [ answerId, evidenceId, evidence.rows[0].version_id ]);
      await this.recordAudit(client, actorId, 'link_answer', evidenceId, {
        answerId,
        versionId: evidence.rows[0].version_id,
      });
      await client.query('COMMIT');
      return evidence.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async unlinkAnswer({ answerId, projectId, evidenceId, actorId }) {
    const result = await this.pool.query(`
      DELETE FROM answer_evidence ae
      USING project_standard_answers a
      WHERE ae.answer_id = a.id AND ae.evidence_id = $3
        AND a.id = $1 AND a.project_id = $2
      RETURNING ae.answer_id`, [ answerId, projectId, evidenceId ]);
    if (result.rowCount) {
      await this.recordAudit(this.pool, actorId, 'unlink_answer', evidenceId, { answerId });
    }
    return result.rowCount > 0;
  }

  async createFileEvidence({
    projectId, cloudCenterId = null, name, code = null, categoryId = null,
    category = null, topic = null, evidencePeriod = 'baseline', description = null,
    confidentiality = 'internal', effectiveFrom = null, effectiveTo = null,
    candidateEligible = true, sourcePaths = [], actorId, file, blob,
  }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const blobResult = await client.query(`
        INSERT INTO evidence_blobs
          (sha256, size_bytes, mime_type, storage_driver, storage_bucket, storage_key)
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (sha256) DO UPDATE SET sha256 = EXCLUDED.sha256
        RETURNING *`, [
        blob.sha256, blob.sizeBytes, blob.mimeType, blob.storageDriver,
        blob.storageBucket || null, blob.storageKey,
      ]);
      const evidenceResult = await client.query(`
        INSERT INTO evidence_materials
          (project_id, cloud_center_id, code, name, evidence_kind, category_id,
           topic, evidence_period, description, confidentiality, effective_from, effective_to,
           status, content_hash, storage_key, import_source_paths, candidate_eligible, created_by, updated_at)
        VALUES ($1, $2, COALESCE($3, 'EV-' || lpad(nextval('evidence_material_code_seq')::text, 6, '0')),
                $4, 'file', $5, $6, $7, $8, $9, $10, $11,
                'pending_review', $12, $13, $14, $15, $16, now())
        RETURNING *`, [
        projectId, cloudCenterId, code, name, categoryId, topic, evidencePeriod,
        description, confidentiality, effectiveFrom, effectiveTo, blob.sha256,
        blob.storageKey, JSON.stringify(Array.isArray(sourcePaths) ? sourcePaths : []),
        candidateEligible, actorId,
      ]);
      const evidence = evidenceResult.rows[0];
      const versionResult = await client.query(`
        INSERT INTO evidence_versions
          (evidence_id, blob_id, version_no, original_filename, uploaded_by, is_current)
        VALUES ($1, $2, 1, $3, $4, true)
        RETURNING *`, [ evidence.id, blobResult.rows[0].id, file.originalFilename, actorId ]);
      const aliasValues = [ name, file.originalFilename ]
        .flatMap(value => {
          const raw = String(value || '').replace(/\\/g, '/').split('/').pop();
          return [ raw, raw.replace(/\.[a-z0-9]{1,8}$/i, '') ];
        })
        .map(value => String(value || '').normalize('NFKC').trim().toLowerCase()
          .replace(/[《》〈〉【】\[\]（）()·•\-—_:：,，.。\/\\'"“”‘’\s]/g, ''))
        .filter(alias => alias.length >= 2);
      for (const alias of new Set(aliasValues)) {
        await client.query(`
          INSERT INTO evidence_aliases (alias, evidence_id, alias_kind)
          VALUES ($1, $2, 'name')
          ON CONFLICT (alias, evidence_id) DO NOTHING`, [ alias, evidence.id ]);
      }
      await this.recordAudit(client, actorId, 'upload', evidence.id, {
        blobId: blobResult.rows[0].id,
        versionId: versionResult.rows[0].id,
        sha256: blob.sha256,
        originalFilename: file.originalFilename,
        sourcePaths: Array.isArray(sourcePaths) ? sourcePaths : [],
        code: evidence.code || null,
      });
      await client.query('COMMIT');
      return { ...evidence, version: versionResult.rows[0], blob: blobResult.rows[0] };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async replaceFile({ projectId, evidenceId, file, blob, actorId }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(`
        SELECT e.id, e.name, e.status, e.content_hash, e.import_source_paths,
               v.id AS current_version_id, v.version_no AS current_version_no,
               v.blob_id AS current_blob_id, v.original_filename AS current_original_filename,
               b.sha256 AS current_sha256
        FROM evidence_materials e
        JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
        JOIN evidence_blobs b ON b.id = v.blob_id
        WHERE e.id = $1 AND e.project_id = $2 AND e.evidence_kind = 'file'
        FOR UPDATE OF e, v`, [ evidenceId, projectId ]);
      if (!current.rowCount) {
        const error = new Error('证据不存在或没有当前文件版本');
        error.code = 'EVIDENCE_NO_VERSION';
        throw error;
      }
      const original = current.rows[0];
      if (original.status === 'archived') {
        const error = new Error('已归档证据不能替换文件');
        error.code = 'EVIDENCE_REPLACE_STATUS';
        throw error;
      }
      if (original.current_sha256 === blob.sha256) {
        const error = new Error('新文件与当前文件内容相同，无需替换');
        error.code = 'EVIDENCE_SAME_CONTENT';
        throw error;
      }
      const blobResult = await client.query(`
        INSERT INTO evidence_blobs
          (sha256, size_bytes, mime_type, storage_driver, storage_bucket, storage_key)
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (sha256) DO UPDATE SET sha256 = EXCLUDED.sha256
        RETURNING *`, [
        blob.sha256, blob.sizeBytes, blob.mimeType, blob.storageDriver,
        blob.storageBucket || null, blob.storageKey,
      ]);
      const nextVersion = await client.query(`
        SELECT COALESCE(MAX(version_no), 0) + 1 AS version_no
        FROM evidence_versions
        WHERE evidence_id = $1`, [ evidenceId ]);
      const versionNo = Number(nextVersion.rows[0].version_no);
      await client.query(`
        UPDATE evidence_versions
        SET is_current = false
        WHERE id = $1`, [ original.current_version_id ]);
      const versionResult = await client.query(`
        INSERT INTO evidence_versions
          (evidence_id, blob_id, version_no, original_filename, uploaded_by, is_current)
        VALUES ($1, $2, $3, $4, $5, true)
        RETURNING *`, [
        evidenceId, blobResult.rows[0].id, versionNo, file.originalFilename, actorId || null,
      ]);
      const evidenceResult = await client.query(`
        UPDATE evidence_materials
        SET content_hash = $2,
            storage_key = $3,
            status = 'pending_review',
            approved_by = NULL,
            approved_at = NULL,
            updated_at = now()
        WHERE id = $1 AND project_id = $4
        RETURNING *`, [
        evidenceId, blob.sha256, blob.storageKey, projectId,
      ]);
      const directoryAliases = new Set(sourceDirectoryAliases(original.import_source_paths || []));
      const aliases = new Set([
        ...evidenceAliases({
          name: original.name,
          originalFilename: file.originalFilename,
          sourcePaths: original.import_source_paths || [],
        }),
        ...directoryAliases,
      ]);
      for (const alias of aliases) {
        await client.query(`
          INSERT INTO evidence_aliases (alias, evidence_id, alias_kind)
          VALUES ($1, $2, $3)
          ON CONFLICT (alias, evidence_id) DO NOTHING`, [
          alias, evidenceId,
          directoryAliases.has(alias) ? 'source_path_dir' : 'name',
        ]);
      }
      await this.recordAudit(client, actorId, 'replace_file', evidenceId, {
        previousVersionId: original.current_version_id,
        previousVersionNo: original.current_version_no,
        previousBlobId: original.current_blob_id,
        previousOriginalFilename: original.current_original_filename,
        versionId: versionResult.rows[0].id,
        versionNo,
        blobId: blobResult.rows[0].id,
        sha256: blob.sha256,
        originalFilename: file.originalFilename,
        previousStatus: original.status,
        status: 'pending_review',
      });
      await client.query('COMMIT');
      return {
        evidence: evidenceResult.rows[0],
        version: versionResult.rows[0],
        previousVersionId: original.current_version_id,
        blob: blobResult.rows[0],
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async review({ projectId, evidenceId, status, actorId }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(`
        SELECT id, status FROM evidence_materials
        WHERE id = $1 AND project_id = $2 AND evidence_kind = 'file'
        FOR UPDATE`, [ evidenceId, projectId ]);
      if (!current.rowCount) {
        const error = new Error('证据不存在');
        error.code = 'EVIDENCE_NOT_FOUND';
        throw error;
      }
      const previousStatus = current.rows[0].status;
      if (status === 'pending_review' && previousStatus !== 'rejected') {
        const error = new Error('仅已驳回证据可以重新提交审核');
        error.code = 'INVALID_REVIEW_TRANSITION';
        throw error;
      }
      if (status !== 'pending_review' && previousStatus !== 'pending_review') {
        const error = new Error('仅待审核证据可以通过或驳回');
        error.code = 'INVALID_REVIEW_TRANSITION';
        throw error;
      }
      const approved = status === 'active';
      const resubmitted = status === 'pending_review';
      const result = await client.query(`
        UPDATE evidence_materials
        SET status = $3,
            approved_by = CASE
              WHEN $4 THEN $5
              WHEN $6 THEN NULL
              ELSE approved_by
            END,
            approved_at = CASE
              WHEN $4 THEN now()
              WHEN $6 THEN NULL
              ELSE approved_at
            END,
            updated_at = now()
        WHERE id = $1 AND project_id = $2
        RETURNING *`, [ evidenceId, projectId, status, approved, actorId, resubmitted ]);
      await this.recordAudit(
        client,
        actorId,
        approved ? 'approve' : (resubmitted ? 'resubmit_review' : 'reject'),
        evidenceId,
        { previousStatus: current.rows[0].status, status }
      );
      await client.query('COMMIT');
      return result.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async renameEvidence({ projectId, evidenceId, name, sourcePaths, actorId }) {
    const result = await this.pool.query(`
      UPDATE evidence_materials
      SET name = $3,
          import_source_paths = COALESCE($4::jsonb, import_source_paths),
          updated_at = now()
      WHERE id = $1 AND project_id = $2 AND evidence_kind = 'file'
      RETURNING *`, [
      evidenceId, projectId, name,
      sourcePaths === undefined ? null : JSON.stringify(sourcePaths),
    ]);
    if (!result.rowCount) return null;
    const version = await this.pool.query(`
      SELECT original_filename FROM evidence_versions
      WHERE evidence_id = $1 AND is_current = true
      LIMIT 1`, [ evidenceId ]);
    const { AnswerEvidenceDescriptorRepository } = require('./answerEvidenceDescriptors');
    await new AnswerEvidenceDescriptorRepository(this.pool).refreshAliases(this.pool, evidenceId, {
      name,
      originalFilename: version.rows[0]?.original_filename,
      sourcePaths: result.rows[0].import_source_paths || [],
    });
    await this.recordAudit(this.pool, actorId, 'rename', evidenceId, {
      name,
      ...(sourcePaths === undefined ? {} : { sourcePaths }),
    });
    return result.rows[0];
  }

  async batchMoveEvidence({
    projectId, evidenceIds, categoryId, category, cloudCenterId,
    evidencePeriod, candidateEligible, actorId,
  }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const selected = await client.query(`
        SELECT id, evidence_kind FROM evidence_materials
        WHERE project_id = $1 AND id = ANY($2::uuid[])
        FOR UPDATE`, [ projectId, evidenceIds ]);
      if (selected.rowCount !== evidenceIds.length) {
        const error = new Error('部分证据不存在或不属于当前项目');
        error.code = 'EVIDENCE_NOT_FOUND';
        throw error;
      }
      if (selected.rows.some(row => row.evidence_kind !== 'file')) {
        const error = new Error('只能移动证据文件');
        error.code = 'EVIDENCE_NOT_FILE';
        throw error;
      }
      const values = [ projectId, categoryId, cloudCenterId, evidencePeriod, candidateEligible, evidenceIds ];
      const result = await client.query(`
        UPDATE evidence_materials
        SET category_id = $2, cloud_center_id = $3,
            evidence_period = COALESCE($4, evidence_period),
            candidate_eligible = $5, updated_at = now()
        WHERE project_id = $1 AND id = ANY($6::uuid[])
        RETURNING id`, values);
      await client.query(`
        INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        SELECT $1, 'evidence_batch_move', 'evidence_material', id, $2::jsonb
        FROM unnest($3::uuid[]) id`, [
        actorId || null,
        JSON.stringify({ categoryId, category, cloudCenterId, evidencePeriod, candidateEligible }),
        evidenceIds,
      ]);
      await client.query('COMMIT');
      return { updated: result.rowCount };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async copyEvidence({ projectId, evidenceId, categoryId, category, cloudCenterId = null,
    evidencePeriod = 'baseline', candidateEligible = true, actorId }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const source = await client.query(`
        SELECT e.*, v.blob_id, v.original_filename
        FROM evidence_materials e
        JOIN evidence_versions v ON v.evidence_id=e.id AND v.is_current=true
        WHERE e.id=$1 AND e.project_id=$2
        FOR UPDATE OF e`, [ evidenceId, projectId ]);
      if (!source.rowCount) {
        const error = new Error('源证据不存在或没有当前文件版本');
        error.code = 'EVIDENCE_NO_VERSION';
        throw error;
      }
      const original = source.rows[0];
      if (original.evidence_kind !== 'file') {
        const error = new Error('只能为文件证据创建快捷方式');
        error.code = 'EVIDENCE_NOT_FILE';
        throw error;
      }
      if ([ 'archived', 'rejected' ].includes(original.status)) {
        const error = new Error('已归档或已驳回的证据不能创建快捷方式');
        error.code = 'EVIDENCE_COPY_STATUS';
        throw error;
      }
      const target = await client.query(`
        SELECT id,name,is_active,is_virtual,content_periodicity
        FROM evidence_categories WHERE id=$1 AND project_id=$2 FOR SHARE`, [ categoryId, projectId ]);
      if (!target.rowCount || !target.rows[0].is_active) {
        const error = new Error('目标目录不存在或已停用');
        error.code = 'EVIDENCE_NOT_FOUND';
        throw error;
      }
      if (original.category_id === categoryId) {
        const error = new Error('源证据已经位于这个目录');
        error.code = 'EVIDENCE_COPY_SAME_CATEGORY';
        throw error;
      }
      const existingCopy = await client.query(`
        SELECT id FROM evidence_materials
        WHERE project_id=$1 AND category_id=$2 AND copied_from_evidence_id=$3
        LIMIT 1`, [ projectId, categoryId, original.id ]);
      if (existingCopy.rowCount) {
        const error = new Error('该证据已在这个目录创建过快捷方式');
        error.code = 'EVIDENCE_COPY_EXISTS';
        throw error;
      }
      const metadata = {
        ...(original.metadata || {}),
        copyOperation: 'add_to_directory',
      };
      delete metadata.retiredAs;
      delete metadata.replacedMaterialId;
      delete metadata.packageMemberId;
      delete metadata.packageId;
      delete metadata.packageVersionId;
      delete metadata.packageTreeSha256;
      delete metadata.packageMemberPath;
      delete metadata.sourceEvidenceId;
      delete metadata.copiedFromEvidenceId;
      delete metadata.copiedFromCode;
      if (metadata.systemType === 'package_member') delete metadata.systemType;
      const inserted = await client.query(`
        INSERT INTO evidence_materials
          (project_id,cloud_center_id,code,name,evidence_kind,category_id,
           topic,evidence_period,description,confidentiality,effective_from,effective_to,
           status,content_hash,storage_key,metadata,created_by,import_source_paths,
           copied_from_evidence_id,
           import_staged_path,candidate_eligible,updated_at)
        VALUES ($1,$2,NULL,$3,'file',$4,$5,$6,$7,$8,$9,$10,
                'pending_review',$11,$12,$13::jsonb,$14,$15::jsonb,$17,NULL,$16,now())
        RETURNING *`, [
        projectId, cloudCenterId, original.name, categoryId, original.topic,
        evidencePeriod === null ? original.evidence_period : evidencePeriod,
        original.description, original.confidentiality, original.effective_from,
        original.effective_to, original.content_hash, original.storage_key,
        JSON.stringify(metadata), actorId || null,
        JSON.stringify(original.import_source_paths || []), candidateEligible, original.id,
      ]);
      const copy = inserted.rows[0];
      const version = await client.query(`
        INSERT INTO evidence_versions
          (evidence_id,blob_id,version_no,original_filename,uploaded_by,uploaded_at,
           is_current)
        SELECT $1,blob_id,1,original_filename,$2,now(),true
        FROM evidence_versions WHERE evidence_id=$3 AND is_current=true
        RETURNING id`, [ copy.id, actorId || null, original.id ]);
      if (!version.rowCount) {
        const error = new Error('源证据当前版本不存在');
        error.code = 'EVIDENCE_NO_VERSION';
        throw error;
      }
      await client.query(`
        INSERT INTO evidence_aliases(alias,evidence_id,alias_kind)
        SELECT alias,$1,alias_kind FROM evidence_aliases WHERE evidence_id=$2
        ON CONFLICT(alias,evidence_id) DO NOTHING`, [ copy.id, original.id ]);
      await this.recordAudit(client, actorId, 'copy_to_category', copy.id, {
        sourceEvidenceId: original.id,
        sourceCode: original.code,
        categoryId,
        category,
        cloudCenterId,
        blobId: original.blob_id,
        reusedBlob: true,
        status: 'pending_review',
      });
      await this.recordAudit(client, actorId, 'copied_to_category', original.id, {
        copiedEvidenceId: copy.id,
        categoryId,
        category,
        blobId: original.blob_id,
      });
      await client.query('COMMIT');
      return { ...copy, versionId: version.rows[0].id, sourceEvidenceId: original.id };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async batchRejectEvidence({ projectId, evidenceIds, actorId }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const selected = await client.query(`
        SELECT id, name, status, evidence_kind
        FROM evidence_materials
        WHERE project_id = $1 AND id = ANY($2::uuid[])
        FOR UPDATE`, [ projectId, evidenceIds ]);
      if (selected.rowCount !== evidenceIds.length) {
        const error = new Error('部分证据不存在或不属于当前项目');
        error.code = 'EVIDENCE_NOT_FOUND';
        throw error;
      }
      const notFile = selected.rows.find(row => row.evidence_kind !== 'file');
      if (notFile) {
        const error = new Error(`“${notFile.name}”不是证据文件，不能驳回`);
        error.code = 'EVIDENCE_NOT_FILE';
        throw error;
      }
      const eligible = selected.rows.filter(row => row.status === 'pending_review');
      const skipped = selected.rows.filter(row => row.status !== 'pending_review').map(row => ({
        id: row.id,
        name: row.name,
        status: row.status,
      }));
      if (!eligible.length) {
        await client.query('COMMIT');
        return { updated: 0, skipped };
      }
      const eligibleIds = eligible.map(row => row.id);
      const result = await client.query(`
        UPDATE evidence_materials
        SET status = 'rejected', updated_at = now()
        WHERE project_id = $1 AND id = ANY($2::uuid[])
        RETURNING id`, [ projectId, eligibleIds ]);
      await client.query(`
        INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        SELECT $1, 'evidence_batch_reject', 'evidence_material', id,
               jsonb_build_object('previousStatus', 'pending_review', 'status', 'rejected')
        FROM unnest($2::uuid[]) id`, [ actorId || null, eligibleIds ]);
      await client.query('COMMIT');
      return { updated: result.rowCount, skipped };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async batchArchiveEvidence({ projectId, evidenceIds, actorId }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const selected = await client.query(`
        SELECT id, status, evidence_kind FROM evidence_materials
        WHERE project_id = $1 AND id = ANY($2::uuid[])
        FOR UPDATE`, [ projectId, evidenceIds ]);
      if (selected.rowCount !== evidenceIds.length) {
        const error = new Error('部分证据不存在或不属于当前项目');
        error.code = 'EVIDENCE_NOT_FOUND';
        throw error;
      }
      if (selected.rows.some(row => row.evidence_kind !== 'file')) {
        const error = new Error('只能归档证据文件');
        error.code = 'EVIDENCE_NOT_FILE';
        throw error;
      }
      const result = await client.query(`
        UPDATE evidence_materials
        SET status = 'archived', candidate_eligible = false, updated_at = now()
        WHERE project_id = $1 AND id = ANY($2::uuid[])
        RETURNING id`, [ projectId, evidenceIds ]);
      await client.query(`
        INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        SELECT $1, 'evidence_batch_archive', 'evidence_material', id,
               jsonb_build_object('status', 'archived', 'preservedBlob', true)
        FROM unnest($2::uuid[]) id`, [ actorId || null, evidenceIds ]);
      await client.query('COMMIT');
      return { updated: result.rowCount };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async batchDeleteEvidence({ projectId, evidenceIds, actorId }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const selected = await client.query(`
        SELECT e.id, e.name, e.code, e.status, e.evidence_kind, e.content_hash,
               e.import_source_paths
        FROM evidence_materials e
        WHERE e.project_id = $1 AND e.id = ANY($2::uuid[])
        FOR UPDATE`, [ projectId, evidenceIds ]);
      if (selected.rowCount !== evidenceIds.length) {
        const error = new Error('部分证据不存在或不属于当前项目');
        error.code = 'EVIDENCE_NOT_FOUND';
        throw error;
      }
      const invalid = selected.rows.find(row =>
        row.evidence_kind !== 'file' || !['rejected', 'archived'].includes(row.status));
      if (invalid) {
        const error = new Error(`证据“${invalid.name}”尚未驳回或归档，不能删除`);
        error.code = 'EVIDENCE_DELETE_STATUS';
        throw error;
      }
      const references = await client.query(`
        SELECT e.id, e.name,
          (SELECT count(*)::integer FROM evidence_package_members WHERE source_evidence_id = e.id) AS package_source_count,
          (SELECT count(*)::integer FROM answer_evidence WHERE evidence_id = e.id) AS answer_count,
          (SELECT count(*)::integer FROM result_evidence WHERE evidence_id = e.id) AS result_count,
          (SELECT count(*)::integer FROM descriptor_evidence_links
           WHERE evidence_id = e.id
              OR evidence_version_id IN (SELECT id FROM evidence_versions WHERE evidence_id = e.id)) AS descriptor_count
        FROM evidence_materials e
        WHERE e.project_id = $1 AND e.id = ANY($2::uuid[])`, [ projectId, evidenceIds ]);
      const referenced = references.rows.find(row =>
        Number(row.package_source_count) || Number(row.answer_count)
        || Number(row.result_count) || Number(row.descriptor_count));
      if (referenced) {
        const error = new Error(`证据“${referenced.name}”仍被引用，不能删除`);
        error.code = 'EVIDENCE_DELETE_REFERENCED';
        throw error;
      }
      const blobs = await client.query(`
        SELECT DISTINCT v.evidence_id, b.*
        FROM evidence_versions v
        JOIN evidence_blobs b ON b.id = v.blob_id
        WHERE v.evidence_id = ANY($1::uuid[])`, [ evidenceIds ]);
      await client.query(`
        INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        SELECT $1, 'evidence_batch_delete', 'evidence_material', id,
               jsonb_build_object('status', 'deleted')
        FROM unnest($2::uuid[]) id`, [ actorId || null, evidenceIds ]);
      const deleted = await client.query(`
        DELETE FROM evidence_materials
        WHERE project_id = $1 AND id = ANY($2::uuid[])
        RETURNING id`, [ projectId, evidenceIds ]);
      const blobIds = [ ...new Set(blobs.rows.map(blob => blob.id)) ];
      let orphanBlobs = [];
      if (blobIds.length) {
        const cleanup = await client.query(`
          SELECT b.*, a.preview_storage_driver, a.preview_storage_bucket, a.preview_storage_key
          FROM evidence_blobs b
          LEFT JOIN evidence_preview_assets a ON a.blob_id = b.id
          WHERE b.id = ANY($1::uuid[])
            AND NOT EXISTS (SELECT 1 FROM evidence_versions v WHERE v.blob_id = b.id)
            AND NOT EXISTS (SELECT 1 FROM evidence_package_members m WHERE m.blob_id = b.id)
            AND NOT EXISTS (SELECT 1 FROM evidence_package_versions pv WHERE pv.archive_storage_key = b.storage_key)
            AND NOT EXISTS (SELECT 1 FROM evidence_materials e WHERE e.storage_key = b.storage_key)
            AND NOT EXISTS (
              SELECT 1 FROM standard_import_jobs j
              WHERE j.storage_key = b.storage_key OR j.comparison_storage_key = b.storage_key
            )
          FOR UPDATE OF b`, [ blobIds ]);
        orphanBlobs = cleanup.rows.map(blob => {
          const source = blobs.rows.find(item => item.id === blob.id);
          return { ...blob, evidence_id: source?.evidence_id || null };
        });
        if (orphanBlobs.length) {
          await client.query('DELETE FROM evidence_blobs WHERE id = ANY($1::uuid[])', [
            orphanBlobs.map(blob => blob.id),
          ]);
        }
      }
      await client.query('COMMIT');
      return { count: deleted.rowCount, orphanBlobs, evidence: selected.rows };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async recordBatchEvidenceObjectCleanup({ evidenceIds, actorId, results }) {
    await this.pool.query(`
      INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
      VALUES ($1, 'evidence_batch_object_cleanup', 'evidence_batch', NULL, $2::jsonb)`, [
      actorId || null,
      JSON.stringify({
        evidenceIds,
        results,
        deletedCount: results.filter(item => item.deleted).length,
        failedCount: results.filter(item => !item.deleted).length,
      }),
    ]);
  }

  async archiveEvidence({ projectId, evidenceId, actorId }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(`
        SELECT id, name, status, evidence_kind, candidate_eligible
        FROM evidence_materials
        WHERE id = $1 AND project_id = $2
        FOR UPDATE`, [ evidenceId, projectId ]);
      if (!current.rowCount || current.rows[0].evidence_kind !== 'file') {
        const error = new Error('证据不存在');
        error.code = 'EVIDENCE_NOT_FOUND';
        throw error;
      }
      if (current.rows[0].status === 'archived') {
        await client.query('COMMIT');
        return { ...current.rows[0], alreadyArchived: true };
      }
      const result = await client.query(`
        UPDATE evidence_materials
        SET status = 'archived', candidate_eligible = false, updated_at = now()
        WHERE id = $1 AND project_id = $2
        RETURNING *`, [ evidenceId, projectId ]);
      await this.recordAudit(client, actorId, 'archive', evidenceId, {
        previousStatus: current.rows[0].status,
        status: 'archived',
        preservedBlob: true,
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

  async deleteRejectedEvidence({ projectId, evidenceId, actorId }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(`
        SELECT e.id, e.name, e.code, e.status, e.evidence_kind, e.candidate_eligible,
               e.content_hash, e.import_source_paths
        FROM evidence_materials e
        WHERE e.id = $1 AND e.project_id = $2
        FOR UPDATE`, [ evidenceId, projectId ]);
      if (!current.rowCount || current.rows[0].evidence_kind !== 'file') {
        const error = new Error('证据不存在');
        error.code = 'EVIDENCE_NOT_FOUND';
        throw error;
      }
      const evidence = current.rows[0];
      if (!['rejected', 'archived'].includes(evidence.status)) {
        const error = new Error('只有已驳回或已归档的证据可以删除');
        error.code = 'EVIDENCE_DELETE_STATUS';
        throw error;
      }
      const references = await client.query(`
        SELECT
          (SELECT count(*)::integer FROM evidence_package_members WHERE source_evidence_id = $1) AS package_source_count,
          (SELECT count(*)::integer FROM answer_evidence WHERE evidence_id = $1) AS answer_count,
          (SELECT count(*)::integer FROM result_evidence WHERE evidence_id = $1) AS result_count,
          (SELECT count(*)::integer FROM descriptor_evidence_links
           WHERE evidence_id = $1
              OR evidence_version_id IN (SELECT id FROM evidence_versions WHERE evidence_id = $1)) AS descriptor_count`, [
        evidenceId,
      ]);
      const refs = references.rows[0];
      if (Number(refs.package_source_count) || Number(refs.answer_count)
        || Number(refs.result_count) || Number(refs.descriptor_count)) {
        const error = new Error('证据仍被包来源、应答、检查结果或证据描述引用，不能删除');
        error.code = 'EVIDENCE_DELETE_REFERENCED';
        error.details = refs;
        throw error;
      }
      const blobs = await client.query(`
        SELECT DISTINCT b.*
        FROM evidence_versions v
        JOIN evidence_blobs b ON b.id = v.blob_id
        WHERE v.evidence_id = $1`, [ evidenceId ]);
      await client.query('DELETE FROM evidence_materials WHERE id = $1 AND project_id = $2', [
        evidenceId, projectId,
      ]);
      const blobIds = blobs.rows.map(blob => blob.id);
      let orphanBlobs = [];
      if (blobIds.length) {
        const cleanup = await client.query(`
          SELECT b.*, a.preview_storage_driver, a.preview_storage_bucket, a.preview_storage_key
          FROM evidence_blobs b
          LEFT JOIN evidence_preview_assets a ON a.blob_id = b.id
          WHERE b.id = ANY($1::uuid[])
            AND NOT EXISTS (SELECT 1 FROM evidence_versions v WHERE v.blob_id = b.id)
            AND NOT EXISTS (SELECT 1 FROM evidence_package_members m WHERE m.blob_id = b.id)
            AND NOT EXISTS (
              SELECT 1 FROM evidence_package_versions pv
              WHERE pv.archive_storage_key = b.storage_key
            )
            AND NOT EXISTS (
              SELECT 1 FROM evidence_materials e
              WHERE e.storage_key = b.storage_key
            )
            AND NOT EXISTS (
              SELECT 1 FROM standard_import_jobs j
              WHERE j.storage_key = b.storage_key OR j.comparison_storage_key = b.storage_key
            )
          FOR UPDATE OF b`, [ blobIds ]);
        orphanBlobs = cleanup.rows;
        if (orphanBlobs.length) {
          await client.query('DELETE FROM evidence_blobs WHERE id = ANY($1::uuid[])', [
            orphanBlobs.map(blob => blob.id),
          ]);
        }
      }
      await this.recordAudit(client, actorId, 'delete', evidenceId, {
        name: evidence.name,
        code: evidence.code,
        previousStatus: evidence.status,
        sha256: evidence.content_hash,
        sourcePaths: evidence.import_source_paths || [],
        orphanObjects: orphanBlobs.map(blob => ({
          blobId: blob.id,
          storageDriver: blob.storage_driver,
          storageBucket: blob.storage_bucket,
          storageKey: blob.storage_key,
          sha256: blob.sha256,
          sizeBytes: Number(blob.size_bytes),
        })),
      });
      await client.query('COMMIT');
      return { evidence, orphanBlobs };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async recordEvidenceObjectCleanup({ evidenceId, actorId, results }) {
    await this.recordAudit(this.pool, actorId, 'delete_object_cleanup', evidenceId, {
      results,
      deletedCount: results.filter(item => item.deleted).length,
      failedCount: results.filter(item => !item.deleted).length,
    });
  }

  async updateMetadata({ projectId, evidenceId, name, cloudCenterId, categoryId, category, topic, evidencePeriod, description, confidentiality, effectiveFrom, effectiveTo, candidateEligible = true, sourcePaths, previousSourcePaths, actorId }) {
    const result = await this.pool.query(`
      UPDATE evidence_materials
      SET cloud_center_id = $3, category_id = $4, topic = $5,
          evidence_period = $6, description = $7, confidentiality = $8,
          effective_from = $9, effective_to = $10, candidate_eligible = $11,
          import_source_paths = COALESCE($12::jsonb, import_source_paths),
          name = COALESCE($13, name),
          updated_at = now()
      WHERE id = $1 AND project_id = $2
      RETURNING *`, [
      evidenceId, projectId, cloudCenterId, categoryId, topic, evidencePeriod,
      description, confidentiality, effectiveFrom, effectiveTo, candidateEligible,
      sourcePaths === undefined ? null : JSON.stringify(sourcePaths),
      name || null,
    ]);
    if (result.rowCount) {
      const version = await this.pool.query(`
        SELECT original_filename FROM evidence_versions
        WHERE evidence_id = $1 AND is_current = true LIMIT 1`, [ evidenceId ]);
      const { AnswerEvidenceDescriptorRepository } = require('./answerEvidenceDescriptors');
      await new AnswerEvidenceDescriptorRepository(this.pool).refreshAliases(this.pool, evidenceId, {
        name: result.rows[0].name,
        originalFilename: version.rows[0]?.original_filename,
        sourcePaths: result.rows[0].import_source_paths || [],
      });
      await this.recordAudit(this.pool, actorId, 'update_metadata', evidenceId, {
        category, topic, confidentiality,
        ...(name ? { name } : {}),
        ...(sourcePaths === undefined ? {} : { sourcePaths, previousSourcePaths }),
      });
    }
    return result.rows[0] || null;
  }

  async findEvidenceForMetadata(projectId, evidenceId) {
    const result = await this.pool.query(`
      SELECT id, project_id, name, code, category_id, cloud_center_id, topic, evidence_period,
             description, confidentiality, effective_from, effective_to, candidate_eligible,
             import_source_paths
      FROM evidence_materials
      WHERE id = $1 AND project_id = $2 AND evidence_kind = 'file'`, [ evidenceId, projectId ]);
    return result.rows[0] || null;
  }

  async findEvidenceForReplacement(projectId, evidenceId) {
    const result = await this.pool.query(`
      SELECT e.id, e.project_id, e.name, e.status, e.content_hash, e.category_id,
             e.import_source_paths, v.id AS current_version_id, v.version_no,
             v.original_filename, b.sha256 AS current_sha256
      FROM evidence_materials e
      JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
      JOIN evidence_blobs b ON b.id = v.blob_id
      WHERE e.id = $1 AND e.project_id = $2 AND e.evidence_kind = 'file'`, [
      evidenceId, projectId,
    ]);
    return result.rows[0] || null;
  }

  async cloudCenterBelongsToProject(projectId, cloudCenterId) {
    if (!cloudCenterId) return true;
    const result = await this.pool.query(`
      SELECT 1 FROM project_cloud_centers WHERE project_id = $1 AND cloud_center_id = $2`,
    [ projectId, cloudCenterId ]);
    return result.rowCount > 0;
  }

  async recordAudit(client, actorId, action, evidenceId, metadata) {
    await client.query(`
      INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
      VALUES ($1, $2, 'evidence_material', $3, $4::jsonb)`, [
      actorId || null, `evidence_${action}`, evidenceId, JSON.stringify(metadata || {}),
    ]);
  }
}

module.exports = EvidenceRepository;
