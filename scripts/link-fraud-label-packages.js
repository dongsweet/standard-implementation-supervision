'use strict';

const { Pool } = require('pg');

function argument(name) {
  const prefix = `--${name}=`;
  return process.argv.slice(2).find(item => item.startsWith(prefix))?.slice(prefix.length) || '';
}

async function main() {
  const projectId = argument('project');
  const actorId = argument('actor') || null;
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  try {
    const branches = await pool.query(`
      SELECT cc.id, cc.code
      FROM project_cloud_centers pcc JOIN cloud_centers cc ON cc.id = pcc.cloud_center_id
      WHERE pcc.project_id = $1 AND cc.code IN ('BRANCH-FZ','BRANCH-XJ','BRANCH-TY')`,
    [ projectId ]);
    const branchByCode = new Map(branches.rows.map(row => [ row.code, row.id ]));
    const packages = await pool.query(`
      SELECT p.id, p.cloud_center_id, p.state, cc.code
      FROM evidence_packages p JOIN cloud_centers cc ON cc.id = p.cloud_center_id
      JOIN evidence_subjects s ON s.id = p.subject_id
      WHERE p.project_id = $1 AND s.normalized_name = '防伪标签与防拆标签照片'`,
    [ projectId ]);
    const packageByBranch = new Map(packages.rows.map(row => [ row.cloud_center_id, row ]));
    const target = await pool.query(`
      SELECT d.id, pa.cloud_center_id
      FROM answer_evidence_descriptors d
      JOIN project_standard_answers pa ON pa.id = d.answer_id
      WHERE d.project_id = $1 AND d.is_active = true
        AND d.value = '《1048-防伪标签照片&防拆标签照片》'
      ORDER BY d.id`, [ projectId ]);
    const result = [];
    for (const descriptor of target.rows) {
      const pkg = packageByBranch.get(descriptor.cloud_center_id);
      if (!pkg || pkg.state !== 'ready' || pkg.code === 'BRANCH-TY') {
        result.push({ descriptorId: descriptor.id, status: 'manual_required_missing_branch' });
        continue;
      }
      const version = await pool.query(`
        SELECT id FROM evidence_package_versions
        WHERE package_id = $1 AND is_current = true`, [ pkg.id ]);
      await pool.query(`
        INSERT INTO descriptor_evidence_links
          (descriptor_id, evidence_id, evidence_version_id, package_version_id,
           match_method, confirmed_by)
        VALUES ($1, NULL, NULL, $2, 'governance_package', $3)
        ON CONFLICT (descriptor_id) DO UPDATE SET
          evidence_id = NULL, evidence_version_id = NULL,
          package_version_id = EXCLUDED.package_version_id,
          match_method = EXCLUDED.match_method,
          confirmed_by = EXCLUDED.confirmed_by,
          confirmed_at = now()`, [ descriptor.id, version.rows[0].id, actorId ]);
      await pool.query(`
        UPDATE answer_evidence_descriptors SET state = 'linked', updated_at = now()
        WHERE id = $1`, [ descriptor.id ]);
      result.push({
        descriptorId: descriptor.id,
        branch: pkg.code,
        packageVersionId: version.rows[0].id,
        status: 'linked_package',
      });
    }
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
