'use strict';

const {
  evidenceAliases,
  parseDescriptorValue,
  splitDescriptorValues,
} = require('../lib/evidenceDescriptors');

class AnswerEvidenceDescriptorRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async syncForAnswer(client, { answerId, projectId, cloudCenterId = null, value }) {
    const parsed = splitDescriptorValues(value).map(item => parseDescriptorValue(item.value));
    const existing = await client.query(`
      SELECT id, ordinal, value, normalized_value, normalized_title, is_active
      FROM answer_evidence_descriptors
      WHERE answer_id = $1
      ORDER BY ordinal, id`, [ answerId ]);
    if (existing.rows.length) {
      await client.query(`
        UPDATE answer_evidence_descriptors
        SET ordinal = ordinal + 100000
        WHERE answer_id = $1`, [ answerId ]);
    }
    const existingRows = existing.rows.map(row => ({
      ...row,
      reparsed: parseDescriptorValue(row.value),
    }));
    const used = new Set();
    for (let index = 0; index < parsed.length; index += 1) {
      const descriptor = parsed[index];
      const candidate = existingRows.find(row => !used.has(row.id)
        && row.reparsed.normalizedValue === descriptor.normalizedValue);
      if (candidate) {
        used.add(candidate.id);
        await client.query(`
          UPDATE answer_evidence_descriptors
          SET value = $2, normalized_value = $3, evidence_code = $4,
              evidence_title = $5, normalized_title = $6, ordinal = $7,
              is_active = true, updated_at = now()
          WHERE id = $1`, [
          candidate.id,
          descriptor.value,
          descriptor.normalizedValue,
          descriptor.evidenceCode,
          descriptor.evidenceTitle,
          descriptor.normalizedTitle,
          index + 1,
        ]);
        continue;
      }
      const inserted = await client.query(`
        INSERT INTO answer_evidence_descriptors
          (answer_id, project_id, cloud_center_id, ordinal, value,
           normalized_value, evidence_code, evidence_title, normalized_title)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING id`, [
        answerId,
        projectId,
        cloudCenterId || null,
        index + 1,
        descriptor.value,
        descriptor.normalizedValue,
        descriptor.evidenceCode,
        descriptor.evidenceTitle,
        descriptor.normalizedTitle,
      ]);
      used.add(inserted.rows[0].id);
    }
    const unused = existingRows.filter(row => !used.has(row.id) && row.is_active);
    if (unused.length) {
      await client.query(`
        UPDATE answer_evidence_descriptors
        SET is_active = false, updated_at = now()
        WHERE id = ANY($1::uuid[])`, [ unused.map(row => row.id) ]);
    }
    return parsed.length;
  }

  async refreshAliases(client, evidenceId, data = {}) {
    const aliases = evidenceAliases(data);
    await client.query('DELETE FROM evidence_aliases WHERE evidence_id = $1', [ evidenceId ]);
    for (const alias of aliases) {
      await client.query(`
        INSERT INTO evidence_aliases (alias, evidence_id, alias_kind)
        VALUES ($1, $2, 'name')
        ON CONFLICT (alias, evidence_id) DO NOTHING`, [ alias, evidenceId ]);
    }
    return aliases.length;
  }

  async suggestions(projectId, descriptorId, limit = 8) {
    const result = await this.pool.query(`
      SELECT d.id, d.value, d.normalized_value, d.normalized_title, d.evidence_code, d.evidence_title
      FROM answer_evidence_descriptors d
      WHERE d.id = $1 AND d.project_id = $2 AND d.is_active = true`, [ descriptorId, projectId ]);
    const descriptor = result.rows[0];
    if (!descriptor) return [];
    const candidates = await this.pool.query(`
      SELECT e.id, e.name, e.category, e.topic, e.evidence_period, e.status,
             v.id AS version_id, v.original_filename,
             max(
               CASE
                 WHEN a.alias = $2 THEN 100
                 WHEN $3 IS NOT NULL AND a.alias LIKE $3 || '%' THEN 80
                 WHEN a.alias LIKE '%' || $4 || '%' OR $4 LIKE '%' || a.alias || '%' THEN 60
                 ELSE 0
               END
             )::integer AS score
      FROM evidence_materials e
      JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
      LEFT JOIN evidence_aliases a ON a.evidence_id = e.id
      WHERE e.project_id = $1 AND e.evidence_kind = 'file'
        AND e.status IN ('pending_review', 'active')
        AND a.alias IS NOT NULL
        AND (
          a.alias = $2
          OR ($3 IS NOT NULL AND length($3) >= 4 AND a.alias LIKE $3 || '%')
          OR (
            length($4) >= 8
            AND length(a.alias) >= 6
            AND (a.alias LIKE '%' || $4 || '%' OR $4 LIKE '%' || a.alias || '%')
          )
        )
      GROUP BY e.id, v.id
      ORDER BY score DESC, e.topic, e.name
      LIMIT $5`, [
      projectId,
      descriptor.normalized_value,
      descriptor.evidence_code,
      descriptor.normalized_title,
      limit,
    ]);
    return candidates.rows;
  }

  async suggestState(projectId, descriptorId) {
    const suggestions = await this.suggestions(projectId, descriptorId);
    const state = suggestions.length ? 'suggested' : 'unmatched';
    await this.pool.query(`
      UPDATE answer_evidence_descriptors
      SET state = CASE WHEN state = 'linked' THEN state ELSE $3 END, updated_at = now()
      WHERE id = $1 AND project_id = $2`, [ descriptorId, projectId, state ]);
    return { state, suggestions };
  }

  async linkedDescriptors(projectId, answerIds) {
    if (!answerIds.length) return [];
    const result = await this.pool.query(`
      SELECT d.id, d.answer_id, d.value, d.state,
             l.evidence_id, l.evidence_version_id,
             e.name AS evidence_name, e.evidence_kind, e.topic, e.status AS evidence_status,
             v.original_filename,
             (
               SELECT jsonb_agg(jsonb_build_object(
                 'id', candidate.id,
                 'name', candidate.name,
                 'topic', candidate.topic,
                 'status', candidate.status,
                 'original_filename', candidate.original_filename
               ) ORDER BY candidate.name)
               FROM (
                 SELECT DISTINCT e2.id, e2.name, e2.topic, e2.status, v2.original_filename
                 FROM evidence_aliases a2
                 JOIN evidence_materials e2 ON e2.id = a2.evidence_id
                 JOIN evidence_versions v2 ON v2.evidence_id = e2.id AND v2.is_current = true
                 WHERE e2.project_id = $1
                   AND e2.evidence_kind = 'file'
                   AND e2.status IN ('pending_review', 'active')
                   AND (
                     a2.alias = d.normalized_value
                     OR (d.evidence_code IS NOT NULL AND length(d.evidence_code) >= 4 AND a2.alias LIKE d.evidence_code || '%')
                     OR (
                       length(d.normalized_title) >= 8
                       AND length(a2.alias) >= 6
                       AND (
                         a2.alias LIKE '%' || d.normalized_title || '%'
                         OR d.normalized_title LIKE '%' || a2.alias || '%'
                       )
                     )
                   )
                 ORDER BY e2.topic, e2.name
                 LIMIT 8
               ) candidate
             ) AS suggestions
      FROM answer_evidence_descriptors d
      LEFT JOIN descriptor_evidence_links l ON l.descriptor_id = d.id
      LEFT JOIN evidence_materials e ON e.id = l.evidence_id
      LEFT JOIN evidence_versions v ON v.id = l.evidence_version_id
      WHERE d.project_id = $1 AND d.answer_id = ANY($2::uuid[]) AND d.is_active = true
      ORDER BY d.answer_id, d.ordinal`, [ projectId, answerIds ]);
    return result.rows;
  }

  async removeLegacyEvidenceDescriptors(projectId, externalClient = null) {
    const client = externalClient || await this.pool.connect();
    const ownTransaction = !externalClient;
    try {
      if (ownTransaction) await client.query('BEGIN');
      await client.query(`
        DELETE FROM answer_evidence ae
        USING evidence_materials e
        WHERE ae.evidence_id = e.id
          AND e.project_id = $1
          AND e.evidence_kind = 'descriptor'`, [ projectId ]);
      const removed = await client.query(`
        DELETE FROM evidence_materials
        WHERE project_id = $1 AND evidence_kind = 'descriptor'
        RETURNING id`, [ projectId ]);
      if (ownTransaction) await client.query('COMMIT');
      return removed.rowCount;
    } catch (error) {
      if (ownTransaction) await client.query('ROLLBACK');
      throw error;
    } finally {
      if (ownTransaction) client.release();
    }
  }

  async link({ projectId, descriptorId, evidenceId, actorId, method = 'manual' }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const evidence = await client.query(`
        SELECT e.id, v.id AS version_id
        FROM evidence_materials e
        JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
        WHERE e.project_id = $1 AND e.id = $2 AND e.evidence_kind = 'file'
          AND e.status IN ('pending_review', 'active')
        FOR UPDATE OF e`, [ projectId, evidenceId ]);
      if (!evidence.rowCount) {
        const error = new Error('证据不存在、未审核或尚未上传文件');
        error.code = 'EVIDENCE_NOT_AVAILABLE';
        throw error;
      }
      const descriptor = await client.query(`
        SELECT id FROM answer_evidence_descriptors
        WHERE id = $1 AND project_id = $2 AND is_active = true
        FOR UPDATE`, [ descriptorId, projectId ]);
      if (!descriptor.rowCount) {
        const error = new Error('证据描述不存在');
        error.code = 'DESCRIPTOR_NOT_FOUND';
        throw error;
      }
      await client.query(`
        INSERT INTO descriptor_evidence_links
          (descriptor_id, evidence_id, evidence_version_id, match_method, confirmed_by)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (descriptor_id) DO UPDATE SET
          evidence_id = EXCLUDED.evidence_id,
          evidence_version_id = EXCLUDED.evidence_version_id,
          match_method = EXCLUDED.match_method,
          confirmed_by = EXCLUDED.confirmed_by,
          confirmed_at = now()`, [ descriptorId, evidenceId, evidence.rows[0].version_id, method, actorId ]);
      await client.query(`
        UPDATE answer_evidence_descriptors
        SET state = 'linked', updated_at = now()
        WHERE id = $1`, [ descriptorId ]);
      await client.query('COMMIT');
      return evidence.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async unlink({ projectId, descriptorId }) {
    const result = await this.pool.query(`
      DELETE FROM descriptor_evidence_links l
      USING answer_evidence_descriptors d
      WHERE l.descriptor_id = d.id AND d.id = $1 AND d.project_id = $2
      RETURNING d.id`, [ descriptorId, projectId ]);
    if (result.rowCount) {
      await this.pool.query(`
        UPDATE answer_evidence_descriptors
        SET state = 'unmatched', updated_at = now()
        WHERE id = $1`, [ descriptorId ]);
    }
    return result.rowCount > 0;
  }
}

module.exports = { AnswerEvidenceDescriptorRepository };
