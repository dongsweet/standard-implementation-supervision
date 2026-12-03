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

}

module.exports = { EvidencePackageRepository };
