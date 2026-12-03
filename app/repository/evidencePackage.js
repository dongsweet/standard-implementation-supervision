'use strict';

class EvidencePackageRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async list(projectId) {
    const result = await this.pool.query(`
      SELECT p.id, p.state, p.notes, p.cloud_center_id, cc.name AS branch_name,
             s.id AS subject_id, s.name AS subject_name, s.category,
             v.id AS current_version_id, v.name AS current_version_name,
             v.package_kind, v.tree_sha256, v.file_count, v.total_bytes,
             v.first_seen_path, v.status AS version_status,
             COALESCE((
               SELECT jsonb_agg(src.source_path ORDER BY src.is_first_seen DESC, src.source_path)
               FROM evidence_package_sources src
               WHERE src.package_version_id = v.id
             ), '[]'::jsonb) AS source_paths
      FROM evidence_packages p
      JOIN evidence_subjects s ON s.id = p.subject_id
      JOIN cloud_centers cc ON cc.id = p.cloud_center_id
      LEFT JOIN evidence_package_versions v ON v.package_id = p.id AND v.is_current = true
      WHERE p.project_id = $1
      ORDER BY s.name, cc.name`, [ projectId ]);
    return result.rows;
  }

  async findPackage(projectId, packageId) {
    const result = await this.pool.query(`
      SELECT p.id, p.state, p.notes, p.project_id, p.cloud_center_id,
             cc.code AS branch_code, cc.name AS branch_name,
             s.id AS subject_id, s.name AS subject_name, s.category,
             s.source_identifiers, v.id AS current_version_id,
             v.name AS current_version_name, v.package_kind, v.tree_sha256,
             v.file_count, v.total_bytes, v.first_seen_path,
             v.archive_storage_driver, v.archive_storage_bucket,
             v.archive_storage_key, v.archive_size_bytes
      FROM evidence_packages p
      JOIN evidence_subjects s ON s.id = p.subject_id
      JOIN cloud_centers cc ON cc.id = p.cloud_center_id
      LEFT JOIN evidence_package_versions v ON v.package_id = p.id AND v.is_current = true
      WHERE p.project_id = $1 AND p.id = $2`, [ projectId, packageId ]);
    const pkg = result.rows[0];
    if (!pkg) return null;
    const [ versions, members, sources ] = await Promise.all([
      this.pool.query(`
        SELECT id, version_no, name, package_kind, tree_sha256, file_count,
               total_bytes, is_current, status, created_at
        FROM evidence_package_versions
        WHERE package_id = $1
        ORDER BY version_no DESC`, [ packageId ]),
      pkg.current_version_id
        ? this.pool.query(`
            SELECT relative_path, size_bytes, sha256, source_path
            FROM evidence_package_members
            WHERE package_version_id = $1
            ORDER BY ordinal`, [ pkg.current_version_id ])
        : Promise.resolve({ rows: [] }),
      pkg.current_version_id
        ? this.pool.query(`
            SELECT source_path, is_first_seen
            FROM evidence_package_sources
            WHERE package_version_id = $1
            ORDER BY is_first_seen DESC, source_path`, [ pkg.current_version_id ])
        : Promise.resolve({ rows: [] }),
    ]);
    return { package: pkg, versions: versions.rows, members: members.rows, sources: sources.rows };
  }

  async findCategoryForPackage(projectId, packageId) {
    const result = await this.pool.query(`
      SELECT c.id, c.parent_id
      FROM evidence_packages p
      LEFT JOIN evidence_package_versions current_version
        ON current_version.package_id = p.id AND current_version.is_current = true
      JOIN evidence_categories c
        ON c.project_id = p.project_id
       AND (
         c.reference_package_version_id = current_version.id
         OR (
           c.subject_id = p.subject_id
           AND c.reference_cloud_center_ids @> jsonb_build_array(p.cloud_center_id::text)
         )
       )
      WHERE p.project_id = $1 AND p.id = $2
      ORDER BY (c.reference_package_version_id = current_version.id) DESC, c.sort_order, c.id
      LIMIT 1`, [ projectId, packageId ]);
    return result.rows[0] || null;
  }

  async findDownload(projectId, packageId) {
    const result = await this.pool.query(`
      SELECT v.id, v.name, v.archive_storage_driver, v.archive_storage_bucket,
             v.archive_storage_key, v.archive_size_bytes, v.archive_sha256
      FROM evidence_packages p
      JOIN evidence_package_versions v ON v.package_id = p.id AND v.is_current = true
      WHERE p.project_id = $1 AND p.id = $2 AND p.state = 'ready'`, [ projectId, packageId ]);
    return result.rows[0] || null;
  }

  async packageSuggestions(projectId, descriptorId, limit = 8) {
    const result = await this.pool.query(`
      SELECT d.id, d.normalized_value, d.evidence_code, d.normalized_title,
             pa.cloud_center_id
      FROM answer_evidence_descriptors d
      JOIN project_standard_answers pa ON pa.id = d.answer_id
      WHERE d.id = $1 AND d.project_id = $2 AND d.is_active = true`, [ descriptorId, projectId ]);
    const descriptor = result.rows[0];
    if (!descriptor) return [];
    const candidates = await this.pool.query(`
      SELECT v.id, v.name, v.file_count, v.total_bytes, v.tree_sha256,
             p.id AS package_id, p.state, p.cloud_center_id,
             cc.name AS branch_name,
             (
               max(CASE
                 WHEN a.alias = $2 THEN 100
                 WHEN $3 IS NOT NULL AND a.alias LIKE $3 || '%' THEN 80
                 WHEN length($4) >= 6 AND a.alias LIKE '%' || $4 || '%' THEN 60
                 ELSE 0
               END)
               + CASE WHEN p.cloud_center_id = $5 THEN 30 ELSE 0 END
             )::integer AS score
      FROM evidence_packages p
      JOIN evidence_subjects s ON s.id = p.subject_id
      JOIN cloud_centers cc ON cc.id = p.cloud_center_id
      JOIN evidence_package_versions v ON v.package_id = p.id AND v.is_current = true
      JOIN evidence_package_aliases a ON a.package_id = p.id
      WHERE p.project_id = $1 AND p.state = 'ready'
        AND (
          a.alias = $2
          OR ($3 IS NOT NULL AND length($3) >= 4 AND a.alias LIKE $3 || '%')
          OR (length($4) >= 6 AND a.alias LIKE '%' || $4 || '%')
        )
      GROUP BY v.id, p.id, cc.name
      ORDER BY score DESC, cc.name
      LIMIT $6`, [
      projectId,
      descriptor.normalized_value,
      descriptor.evidence_code,
      descriptor.normalized_title,
      descriptor.cloud_center_id,
      limit,
    ]);
    return candidates.rows;
  }

  async linkDescriptor({ projectId, descriptorId, packageVersionId, actorId, method = 'manual' }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const target = await client.query(`
        SELECT v.id, p.id AS package_id
        FROM evidence_package_versions v
        JOIN evidence_packages p ON p.id = v.package_id
        WHERE v.id = $1 AND v.is_current = true AND p.project_id = $2 AND p.state = 'ready'
        FOR UPDATE OF p`, [ packageVersionId, projectId ]);
      if (!target.rowCount) {
        const error = new Error('证据包不存在或当前版本不可用');
        error.code = 'PACKAGE_NOT_AVAILABLE';
        throw error;
      }
      await client.query(`
        INSERT INTO descriptor_evidence_links
          (descriptor_id, evidence_id, evidence_version_id, package_version_id,
           match_method, confirmed_by)
        VALUES ($1, NULL, NULL, $2, $3, $4)
        ON CONFLICT (descriptor_id) DO UPDATE SET
          evidence_id = NULL,
          evidence_version_id = NULL,
          package_version_id = EXCLUDED.package_version_id,
          match_method = EXCLUDED.match_method,
          confirmed_by = EXCLUDED.confirmed_by,
          confirmed_at = now()`, [ descriptorId, packageVersionId, method, actorId ]);
      await client.query(`
        UPDATE answer_evidence_descriptors
        SET state = 'linked', updated_at = now()
        WHERE id = $1 AND project_id = $2`, [ descriptorId, projectId ]);
      await client.query('COMMIT');
      return target.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

module.exports = { EvidencePackageRepository };
