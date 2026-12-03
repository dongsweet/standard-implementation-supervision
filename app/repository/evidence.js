'use strict';

const VALID_STATUSES = new Set([ 'pending_review', 'active', 'expired', 'archived', 'rejected' ]);

class EvidenceRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async list({
    projectId, search = '', status = '', categoryId = '', categoryScope = 'subtree',
    rootOnly = false, fileOnly = false, period = '', year = '', page = 1, pageSize = 20,
  }) {
    const predicates = [ 'e.project_id = $1' ];
    const values = [ projectId ];
    if (fileOnly) predicates.push("e.evidence_kind = 'file'");
    if (VALID_STATUSES.has(status)) {
      values.push(status);
      predicates.push(`e.status = $${values.length}`);
    }
    if (rootOnly) {
      predicates.push('e.category_id IS NULL');
    } else if (categoryId) {
      values.push(categoryId);
      const categoryParameter = values.length;
      if (categoryScope === 'direct') {
        predicates.push(`e.category_id = $${categoryParameter}`);
      } else {
        predicates.push(`e.category_id IN (
          WITH RECURSIVE scoped AS (
            SELECT id FROM evidence_categories
            WHERE project_id = $1 AND id = $${categoryParameter}
            UNION ALL
            SELECT child.id FROM evidence_categories child
            JOIN scoped parent ON child.parent_id = parent.id
            WHERE child.project_id = $1
          )
          SELECT id FROM scoped
        )`);
      }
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
    if (search) {
      values.push(`%${search}%`);
      predicates.push(`(
        e.name ILIKE $${values.length}
        OR COALESCE(e.code, '') ILIKE $${values.length}
        OR COALESCE(ec.name, e.category, '') ILIKE $${values.length}
        OR COALESCE(e.topic, '') ILIKE $${values.length}
        OR COALESCE(e.description, '') ILIKE $${values.length}
        OR COALESCE(v.original_filename, '') ILIKE $${values.length}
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
             e.category, e.topic, e.evidence_period, e.description, e.confidentiality,
             e.import_source_paths, e.import_staged_path, e.candidate_eligible,
             e.effective_from, e.effective_to, e.status, e.created_by,
             e.approved_by, e.approved_at, e.created_at, e.updated_at,
             v.id AS current_version_id, v.version_no, v.original_filename, v.uploaded_at,
             b.id AS blob_id, b.sha256, b.size_bytes, b.mime_type,
             cc.name AS cloud_center_name,
             u.display_name AS created_by_name,
             au.display_name AS approved_by_name,
             (SELECT count(*)::integer FROM answer_evidence ae WHERE ae.evidence_id = e.id) AS answer_ref_count,
             (SELECT count(*)::integer FROM result_evidence re WHERE re.evidence_id = e.id) AS result_ref_count,
             (SELECT count(*)::integer FROM evidence_versions ev WHERE ev.evidence_id = e.id) AS version_count,
             (SELECT p.id
              FROM evidence_package_members pm
              JOIN evidence_package_versions pv ON pv.id = pm.package_version_id
              JOIN evidence_packages p ON p.id = pv.package_id
              WHERE pm.source_evidence_id = e.id
              ORDER BY pv.is_current DESC, pv.version_no DESC
              LIMIT 1) AS package_id
      FROM evidence_materials e
      LEFT JOIN evidence_categories ec ON ec.id = e.category_id
      LEFT JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
      LEFT JOIN evidence_blobs b ON b.id = v.blob_id
      LEFT JOIN cloud_centers cc ON cc.id = e.cloud_center_id
      LEFT JOIN users u ON u.id = e.created_by
      LEFT JOIN users au ON au.id = e.approved_by
      WHERE ${where}
      ORDER BY
        CASE e.status WHEN 'pending_review' THEN 0 WHEN 'active' THEN 1 ELSE 2 END,
        e.updated_at DESC, e.name
      LIMIT $${values.length + 1} OFFSET $${values.length + 2}`, [
      ...values, pageSize, (currentPage - 1) * pageSize,
    ]);
    return { rows: rows.rows, total, page: currentPage, pageSize, pageCount };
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
        SELECT category_id,
               count(*)::integer AS direct_total,
               count(*) FILTER (WHERE status = 'active')::integer AS direct_active_count,
               count(*) FILTER (WHERE status = 'pending_review')::integer AS direct_pending_count
        FROM evidence_materials
        WHERE project_id = $1 AND category_id IS NOT NULL
        GROUP BY category_id
      ), direct_size AS (
        SELECT e.category_id, COALESCE(sum(b.size_bytes), 0)::bigint AS direct_size_bytes
        FROM evidence_materials e
        LEFT JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
        LEFT JOIN evidence_blobs b ON b.id = v.blob_id
        WHERE e.project_id = $1 AND e.category_id IS NOT NULL
        GROUP BY e.category_id
      ), subtree AS (
        SELECT ancestor.id AS category_id,
               count(e.id)::integer AS total,
               count(e.id) FILTER (WHERE e.status = 'active')::integer AS active_count,
               count(e.id) FILTER (WHERE e.status = 'pending_review')::integer AS pending_count,
               COALESCE(sum(b.size_bytes), 0)::bigint AS size_bytes
        FROM category_tree ancestor
        JOIN category_tree descendant ON descendant.path_ids @> ARRAY[ancestor.id]
        LEFT JOIN evidence_materials e ON e.category_id = descendant.id AND e.project_id = $1
        LEFT JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
        LEFT JOIN evidence_blobs b ON b.id = v.blob_id
        GROUP BY ancestor.id
      )
      SELECT c.id, c.parent_id, c.subject_id, c.code, c.name, c.description, c.sort_order,
             c.is_active, c.is_periodic, c.content_periodicity, c.is_virtual, c.is_referenceable, c.reference_visibility,
             c.reference_cloud_center_id, c.reference_cloud_center_ids,
             c.reference_package_version_id, c.reference_aliases,
             ref_pkg.id AS reference_package_id,
             ref_pkg.state AS reference_package_state,
             ref_version.name AS reference_package_name,
             ref_version.file_count AS reference_package_file_count,
             ref_version.total_bytes AS reference_package_total_bytes,
             tree.root_id, tree.path_ids, tree.path_names,
             COALESCE(st.total, 0)::integer AS total,
             COALESCE(st.active_count, 0)::integer AS active_count,
             COALESCE(st.pending_count, 0)::integer AS pending_count,
             COALESCE(st.size_bytes, 0)::bigint AS size_bytes,
             COALESCE(d.direct_total, 0)::integer AS direct_total,
             COALESCE(d.direct_active_count, 0)::integer AS direct_active_count,
             COALESCE(d.direct_pending_count, 0)::integer AS direct_pending_count,
             COALESCE(ds.direct_size_bytes, 0)::bigint AS direct_size_bytes,
             (SELECT count(*)::integer FROM category_tree child
              WHERE child.parent_id = c.id) AS child_count
      FROM evidence_categories c
      JOIN category_tree tree ON tree.id = c.id
      LEFT JOIN evidence_package_versions ref_version ON ref_version.id = c.reference_package_version_id
      LEFT JOIN evidence_packages ref_pkg ON ref_pkg.id = ref_version.package_id
      LEFT JOIN subtree st ON st.category_id = c.id
      LEFT JOIN direct d ON d.category_id = c.id
      LEFT JOIN direct_size ds ON ds.category_id = c.id
      WHERE c.project_id = $1
      ORDER BY tree.path_order, tree.path_ids, c.name`, [ projectId ]);
    return result.rows;
  }

  async listPackageMembers({ projectId, packageVersionId, search = '' }) {
    const values = [ projectId, packageVersionId ];
    let searchClause = '';
    if (search) {
      values.push(`%${search}%`);
      searchClause = 'AND (member.relative_path ILIKE $3 OR member.source_path ILIKE $3)';
    }
    const result = await this.pool.query(`
      SELECT member.id, member.relative_path, member.size_bytes, member.sha256,
             member.source_path, member.source_evidence_id,
             evidence.evidence_period,
             evidence.updated_at, evidence.created_at,
             users.display_name AS created_by_name
      FROM evidence_package_versions version
      JOIN evidence_packages package ON package.id = version.package_id
      JOIN evidence_package_members member
        ON member.package_version_id = version.id
      LEFT JOIN evidence_materials evidence ON evidence.id = member.source_evidence_id
      LEFT JOIN users ON users.id = evidence.created_by
      WHERE package.project_id = $1 AND version.id = $2
        ${searchClause}
      ORDER BY member.relative_path`, values);
    return result.rows;
  }

  async listFolders({ projectId, categoryId, categoryScope = 'subtree', year = '' }) {
    const values = [ projectId, categoryId ];
    let memberClause = `WITH RECURSIVE scoped AS (
      SELECT id FROM evidence_categories
      WHERE project_id = $1 AND id = $2
      UNION ALL
      SELECT child.id FROM evidence_categories child
      JOIN scoped parent ON child.parent_id = parent.id
      WHERE child.project_id = $1
    )
    SELECT e.* FROM evidence_materials e JOIN scoped s ON s.id = e.category_id
    `;
    if (categoryScope === 'direct') {
      values[1] = categoryId;
      memberClause = 'SELECT e.* FROM evidence_materials e WHERE e.project_id = $1 AND e.category_id = $2';
    }
    const predicates = [ 'e.project_id = $1' ];
    let keyExpression;
    let labelExpression;
    if (/^20\d{2}$/.test(year)) {
      values.push(year);
      predicates.push(`e.evidence_period LIKE $3 || '%' AND e.evidence_period <> 'baseline'`);
      keyExpression = 'e.evidence_period';
      labelExpression = 'e.evidence_period';
    } else {
      keyExpression = `CASE WHEN COALESCE(e.evidence_period, 'baseline') = 'baseline' THEN 'baseline'
        ELSE left(e.evidence_period, 4) END`;
      labelExpression = keyExpression;
    }
    const result = await this.pool.query(`
      SELECT ${keyExpression} AS folder_key,
             ${labelExpression} AS folder_label,
             count(e.id)::integer AS total,
             count(e.id) FILTER (WHERE e.status = 'pending_review')::integer AS pending_count,
             count(e.id) FILTER (WHERE e.status = 'active')::integer AS active_count,
             COALESCE(sum(b.size_bytes), 0)::bigint AS size_bytes
      FROM (${memberClause}) e
      LEFT JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
      LEFT JOIN evidence_blobs b ON b.id = v.blob_id
      WHERE ${predicates.slice(1).join(' AND ') || 'TRUE'}
      GROUP BY ${keyExpression}
      ORDER BY CASE WHEN (${keyExpression}) = 'baseline' THEN 1 ELSE 0 END,
               (${keyExpression}) DESC`, values);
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
          SET category = $3, updated_at = now()
          WHERE project_id = $1 AND category_id = $2`, [ projectId, categoryId, name ]);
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

  async listOptions(projectId, search = '', limit = 100) {
    const values = [ projectId ];
    let fileSearch = '';
    let packageSearch = '';
    if (search) {
      values.push(`%${search}%`);
      fileSearch = 'AND (e.name ILIKE $2 OR COALESCE(e.topic, \'\') ILIKE $2 OR COALESCE(v.original_filename, \'\') ILIKE $2)';
      packageSearch = 'AND (pv.name ILIKE $2 OR s.name ILIKE $2 OR cc.name ILIKE $2)';
    }
    values.push(limit);
    const result = await this.pool.query(`
      SELECT target.id, target.name, target.category_id, target.category_name,
             target.category, target.topic, target.cloud_center_id, target.version_id,
             target.original_filename, target.size_bytes, target.mime_type,
             target.status, target.target_type, target.package_version_id,
             target.folder_category_id
      FROM (
        SELECT e.id, e.name, e.category_id, ec.name AS category_name,
               e.category, e.topic, e.cloud_center_id, v.id AS version_id,
               v.original_filename, b.size_bytes, b.mime_type, e.status,
               'file'::text AS target_type, NULL::uuid AS package_version_id,
               NULL::uuid AS folder_category_id,
               e.name AS sort_name
        FROM evidence_materials e
        LEFT JOIN evidence_categories ec ON ec.id = e.category_id
        JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
        JOIN evidence_blobs b ON b.id = v.blob_id
        WHERE e.project_id = $1 AND e.evidence_kind = 'file'
          AND e.candidate_eligible = true
          AND e.status IN ('pending_review', 'active')
          AND (e.effective_to IS NULL OR e.effective_to >= CURRENT_DATE)
          AND NOT EXISTS (
            WITH RECURSIVE category_path AS (
              SELECT id, parent_id, is_virtual FROM evidence_categories WHERE id = e.category_id
              UNION ALL
              SELECT parent.id, parent.parent_id, parent.is_virtual
              FROM evidence_categories parent JOIN category_path child ON child.parent_id = parent.id
            ) SELECT 1 FROM category_path WHERE is_virtual
          )
          ${fileSearch}
        UNION ALL
        SELECT p.id, s.name || ' · ' || cc.name || ' · 文件夹包',
               s.category_id, ec.name, s.category, s.category,
               p.cloud_center_id, pv.id, pv.name, pv.total_bytes,
               'application/zip', 'active', 'package'::text, pv.id, NULL::uuid, s.name
        FROM evidence_packages p
        JOIN evidence_subjects s ON s.id = p.subject_id
        JOIN cloud_centers cc ON cc.id = p.cloud_center_id
        JOIN evidence_package_versions pv ON pv.package_id = p.id AND pv.is_current = true
        LEFT JOIN evidence_categories ec ON ec.id = s.category_id
        WHERE p.project_id = $1 AND p.state = 'ready'
          ${packageSearch}
        UNION ALL
        SELECT c.id, (CASE WHEN c.reference_visibility = 'branch' THEN '【特有·' || COALESCE(cc.name, '分支') || '】' ELSE '【公共】' END) || c.name,
               c.id, c.name, c.name, NULL, c.reference_cloud_center_id, NULL,
               c.name, NULL, 'application/x-directory', 'active', 'folder'::text, NULL, c.id, c.name
        FROM evidence_categories c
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
          ${search ? 'AND (c.name ILIKE $2 OR c.code ILIKE $2)' : ''}
      ) target
      ORDER BY target.sort_name, target.topic
      LIMIT $${values.length}`, values);
    return result.rows.map(row => ({
      ...row,
      select_value: row.target_type === 'package'
        ? `package:${row.package_version_id}`
        : row.target_type === 'folder' ? `folder:${row.folder_category_id}`
        : row.id,
    }));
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
          AND (e.effective_to IS NULL OR e.effective_to >= CURRENT_DATE)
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
    confidentiality = 'internal', effectiveFrom = null, effectiveTo = null, actorId, file, blob,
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
          (project_id, cloud_center_id, code, name, evidence_kind, category_id, category,
           topic, evidence_period, description, confidentiality, effective_from, effective_to,
           status, content_hash, storage_key, created_by, updated_at)
        VALUES ($1, $2, $3, $4, 'file', $5, $6, $7, $8, $9, $10, $11, $12,
                'pending_review', $13, $14, $15, now())
        RETURNING *`, [
        projectId, cloudCenterId, code, name, categoryId, category, topic, evidencePeriod,
        description, confidentiality, effectiveFrom, effectiveTo, blob.sha256,
        blob.storageKey, actorId,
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
      const approved = status === 'active';
      const result = await client.query(`
        UPDATE evidence_materials
        SET status = $3,
            approved_by = CASE WHEN $4 THEN $5 ELSE approved_by END,
            approved_at = CASE WHEN $4 THEN now() ELSE approved_at END,
            updated_at = now()
        WHERE id = $1 AND project_id = $2
        RETURNING *`, [ evidenceId, projectId, status, approved, actorId ]);
      await this.recordAudit(client, actorId, approved ? 'approve' : 'reject', evidenceId, {
        previousStatus: current.rows[0].status,
        status,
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

  async updateMetadata({ projectId, evidenceId, cloudCenterId, categoryId, category, topic, evidencePeriod, description, confidentiality, effectiveFrom, effectiveTo, actorId }) {
    const result = await this.pool.query(`
      UPDATE evidence_materials
      SET cloud_center_id = $3, category_id = $4, category = $5, topic = $6,
          evidence_period = $7, description = $8, confidentiality = $9,
          effective_from = $10, effective_to = $11, updated_at = now()
      WHERE id = $1 AND project_id = $2
      RETURNING *`, [
      evidenceId, projectId, cloudCenterId, categoryId, category, topic, evidencePeriod,
      description, confidentiality, effectiveFrom, effectiveTo,
    ]);
    if (result.rowCount) {
      const version = await this.pool.query(`
        SELECT original_filename FROM evidence_versions
        WHERE evidence_id = $1 AND is_current = true LIMIT 1`, [ evidenceId ]);
      const { AnswerEvidenceDescriptorRepository } = require('./answerEvidenceDescriptors');
      await new AnswerEvidenceDescriptorRepository(this.pool).refreshAliases(this.pool, evidenceId, {
        name: result.rows[0].name,
        originalFilename: version.rows[0]?.original_filename,
      });
      await this.recordAudit(this.pool, actorId, 'update_metadata', evidenceId, {
        category, topic, confidentiality,
      });
    }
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
