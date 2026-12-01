'use strict';

const VALID_STATUSES = new Set([ 'pending_review', 'active', 'expired', 'archived', 'rejected' ]);

class EvidenceRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async list({ projectId, search = '', status = '', category = '', page = 1, pageSize = 20 }) {
    const predicates = [ 'e.project_id = $1' ];
    const values = [ projectId ];
    if (VALID_STATUSES.has(status)) {
      values.push(status);
      predicates.push(`e.status = $${values.length}`);
    }
    if (category) {
      values.push(category);
      predicates.push(`COALESCE(e.category, '') = $${values.length}`);
    }
    if (search) {
      values.push(`%${search}%`);
      predicates.push(`(
        e.name ILIKE $${values.length}
        OR COALESCE(e.code, '') ILIKE $${values.length}
        OR COALESCE(e.category, '') ILIKE $${values.length}
        OR COALESCE(e.topic, '') ILIKE $${values.length}
        OR COALESCE(e.description, '') ILIKE $${values.length}
        OR COALESCE(v.original_filename, '') ILIKE $${values.length}
      )`);
    }
    const where = predicates.join(' AND ');
    const count = await this.pool.query(`
      SELECT count(*)::integer AS total
      FROM evidence_materials e
      LEFT JOIN LATERAL (
        SELECT original_filename FROM evidence_versions
        WHERE evidence_id = e.id AND is_current = true LIMIT 1
      ) v ON true
      WHERE ${where}`, values);
    const total = Number(count.rows[0]?.total || 0);
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    const currentPage = Math.min(Math.max(Number(page) || 1, 1), pageCount);
    const rows = await this.pool.query(`
      SELECT e.id, e.project_id, e.cloud_center_id, e.code, e.name, e.evidence_kind,
             e.category, e.topic, e.description, e.confidentiality,
             e.effective_from, e.effective_to, e.status, e.created_by,
             e.approved_by, e.approved_at, e.created_at, e.updated_at,
             v.id AS current_version_id, v.version_no, v.original_filename, v.uploaded_at,
             b.id AS blob_id, b.sha256, b.size_bytes, b.mime_type,
             cc.name AS cloud_center_name,
             u.display_name AS created_by_name,
             au.display_name AS approved_by_name,
             (SELECT count(*)::integer FROM answer_evidence ae WHERE ae.evidence_id = e.id) AS answer_ref_count,
             (SELECT count(*)::integer FROM result_evidence re WHERE re.evidence_id = e.id) AS result_ref_count,
             (SELECT count(*)::integer FROM evidence_versions ev WHERE ev.evidence_id = e.id) AS version_count
      FROM evidence_materials e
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
      SELECT category, count(*)::integer AS total
      FROM evidence_materials
      WHERE project_id = $1 AND btrim(COALESCE(category, '')) <> ''
      GROUP BY category
      ORDER BY category`, [ projectId ]);
    return result.rows;
  }

  async listOptions(projectId, search = '', limit = 100) {
    const values = [ projectId ];
    let searchClause = '';
    if (search) {
      values.push(`%${search}%`);
      searchClause = `AND (e.name ILIKE $2 OR COALESCE(e.topic, '') ILIKE $2 OR COALESCE(v.original_filename, '') ILIKE $2)`;
    }
    values.push(limit);
    const result = await this.pool.query(`
      SELECT e.id, e.name, e.category, e.topic, e.cloud_center_id,
             v.id AS version_id, v.original_filename,
             b.size_bytes, b.mime_type
      FROM evidence_materials e
      JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
      JOIN evidence_blobs b ON b.id = v.blob_id
      WHERE e.project_id = $1 AND e.evidence_kind = 'file' AND e.status = 'active'
        AND (e.effective_to IS NULL OR e.effective_to >= CURRENT_DATE)
        ${searchClause}
      ORDER BY e.name
      LIMIT $${values.length}`, values);
    return result.rows;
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
    projectId, cloudCenterId = null, name, code = null, category = null, topic = null,
    description = null, confidentiality = 'internal', effectiveFrom = null, effectiveTo = null,
    actorId, file, blob,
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
          (project_id, cloud_center_id, code, name, evidence_kind, category, topic,
           description, confidentiality, effective_from, effective_to, status,
           content_hash, storage_key, created_by, updated_at)
        VALUES ($1, $2, $3, $4, 'file', $5, $6, $7, $8, $9, $10,
                'pending_review', $11, $12, $13, now())
        RETURNING *`, [
        projectId, cloudCenterId, code, name, category, topic, description,
        confidentiality, effectiveFrom, effectiveTo, blob.sha256, blob.storageKey, actorId,
      ]);
      const evidence = evidenceResult.rows[0];
      const versionResult = await client.query(`
        INSERT INTO evidence_versions
          (evidence_id, blob_id, version_no, original_filename, uploaded_by, is_current)
        VALUES ($1, $2, 1, $3, $4, true)
        RETURNING *`, [ evidence.id, blobResult.rows[0].id, file.originalFilename, actorId ]);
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

  async updateMetadata({ projectId, evidenceId, cloudCenterId, category, topic, description, confidentiality, effectiveFrom, effectiveTo, actorId }) {
    const result = await this.pool.query(`
      UPDATE evidence_materials
      SET cloud_center_id = $3, category = $4, topic = $5, description = $6,
          confidentiality = $7, effective_from = $8, effective_to = $9, updated_at = now()
      WHERE id = $1 AND project_id = $2
      RETURNING *`, [
      evidenceId, projectId, cloudCenterId, category, topic, description,
      confidentiality, effectiveFrom, effectiveTo,
    ]);
    if (result.rowCount) {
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
