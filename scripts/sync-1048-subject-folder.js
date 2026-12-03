'use strict';

const { Pool } = require('pg');

const DEFAULT_PROJECT_ID = '3703f947-1f3e-41fb-844f-217be9f06d44';
const SUBJECT_NAME = '防伪标签与防拆标签照片';

function argument(name, fallback = null) {
  const prefix = `--${name}=`;
  const value = process.argv.slice(2).find(item => item.startsWith(prefix));
  return value ? value.slice(prefix.length) : fallback;
}

function hasApplyFlag() {
  return process.argv.includes('--apply');
}

class SyncError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

async function loadPreconditions(client, projectId) {
  const project = await client.query(
    'SELECT id, name FROM projects WHERE id = $1',
    [ projectId ]
  );
  if (!project.rowCount) throw new SyncError('PROJECT_NOT_FOUND', `项目不存在：${projectId}`);

  const subject = await client.query(`
    SELECT id, name, project_id, source_identifiers
    FROM evidence_subjects
    WHERE project_id = $1 AND normalized_name = lower($2)
    FOR UPDATE`, [ projectId, SUBJECT_NAME ]);
  if (subject.rowCount !== 1) {
    throw new SyncError(
      'SUBJECT_NOT_UNIQUE',
      `正式证据事项“${SUBJECT_NAME}”应恰好存在 1 条，当前 ${subject.rowCount} 条`
    );
  }

  const category09 = await client.query(`
    SELECT id, code, name, is_active
    FROM evidence_categories
    WHERE project_id = $1 AND code = '09'
    FOR UPDATE`, [ projectId ]);
  if (category09.rowCount !== 1) {
    throw new SyncError(
      'CATEGORY_09_NOT_UNIQUE',
      `分类 09 · 合同、资质与供应链应恰好存在 1 条，当前 ${category09.rowCount} 条`
    );
  }

  const branchCodes = [ 'BRANCH-FZ', 'BRANCH-XJ', 'BRANCH-TY' ];
  const branches = await client.query(`
    SELECT cc.id, cc.code, cc.name, cc.short_name
    FROM project_cloud_centers pcc
    JOIN cloud_centers cc ON cc.id = pcc.cloud_center_id
    WHERE pcc.project_id = $1 AND cc.code = ANY($2::text[])
    ORDER BY cc.code`, [ projectId, branchCodes ]);
  if (branches.rowCount !== branchCodes.length) {
    const found = new Set(branches.rows.map(row => row.code));
    const missing = branchCodes.filter(code => !found.has(code));
    throw new SyncError('BRANCHES_MISSING', `项目缺少分支：${missing.join(', ')}`);
  }

  const packageRows = await client.query(`
    SELECT p.id AS package_id, p.state, p.cloud_center_id, cc.code AS branch_code,
           v.id AS version_id, v.name, v.file_count, v.total_bytes, v.tree_sha256
    FROM evidence_packages p
    JOIN evidence_subjects s ON s.id = p.subject_id
    JOIN cloud_centers cc ON cc.id = p.cloud_center_id
    LEFT JOIN evidence_package_versions v
      ON v.package_id = p.id AND v.is_current = true
    WHERE s.id = $1
    ORDER BY cc.code`, [ subject.rows[0].id ]);

  const branchByName = new Map(branches.rows.map(row => [ row.code, row ]));
  const packageByBranch = new Map(packageRows.rows.map(row => [ row.branch_code, row ]));

  for (const code of branchCodes) {
    const branch = branchByName.get(code);
    const packageRow = packageByBranch.get(code);
    if (!packageRow) throw new SyncError('PACKAGE_SLOT_MISSING', `分支 ${branch.name} 缺少证据包槽位`);
    if (code !== 'BRANCH-TY') {
      if (packageRow.state !== 'ready' || !packageRow.version_id) {
        throw new SyncError(
          'PACKAGE_NOT_READY',
          `分支 ${branch.name} 的当前包不是 ready 状态`
        );
      }
      if (Number(packageRow.file_count) <= 0) {
        throw new SyncError(
          'PACKAGE_EMPTY',
          `分支 ${branch.name} 的当前包没有成员`
        );
      }
    } else if (packageRow.state === 'ready' || packageRow.version_id) {
      throw new SyncError(
        'MISSING_SLOT_HAS_VERSION',
        '统一运维中心槽位应为 missing，不能绑定正式包版本'
      );
    }
  }

  return {
    project: project.rows[0],
    subject: subject.rows[0],
    category09: category09.rows[0],
    branches: branchByName,
    packages: packageByBranch,
  };
}

async function syncSubjectFolder({ client, projectId, apply = false }) {
  if (apply) await client.query('BEGIN');
  let state;
  try {
    state = await loadPreconditions(client, projectId);
  } catch (error) {
    if (apply) await client.query('ROLLBACK');
    throw error;
  }
  const result = {
    mode: apply ? 'apply' : 'dry-run',
    projectId,
    subjectId: state.subject.id,
    subjectName: state.subject.name,
    category09: state.category09,
    branches: [],
    changes: [],
  };

  const branchRows = [
    { code: 'SUBJ-1048-FZ', branchCode: 'BRANCH-FZ', sortOrder: 10 },
    { code: 'SUBJ-1048-XJ', branchCode: 'BRANCH-XJ', sortOrder: 20 },
    { code: 'SUBJ-1048-TY', branchCode: 'BRANCH-TY', sortOrder: 30 },
  ];
  for (const row of branchRows) {
    const branch = state.branches.get(row.branchCode);
    const packageRow = state.packages.get(row.branchCode);
    result.branches.push({
      code: row.code,
      branchId: branch.id,
      branchName: branch.name,
      state: packageRow.state,
      packageId: packageRow.package_id,
      packageVersionId: packageRow.version_id,
      fileCount: packageRow.file_count ? Number(packageRow.file_count) : 0,
      totalBytes: packageRow.total_bytes ? Number(packageRow.total_bytes) : 0,
      treeSha256: packageRow.tree_sha256,
    });
  }

  if (!apply) return result;

  try {
    const category09 = state.category09;
    const subject = state.subject;
    const existing = await client.query(`
      SELECT id FROM evidence_categories
      WHERE project_id = $1 AND code = 'SUBJ-1048'
      FOR UPDATE`, [ projectId ]);
    let subjectFolderId;
    if (existing.rowCount) {
      subjectFolderId = existing.rows[0].id;
      await client.query(`
        UPDATE evidence_categories
        SET parent_id = $3, subject_id = $4, name = $5,
            description = $6, is_active = true, is_virtual = false,
            is_referenceable = true, reference_visibility = 'public',
            reference_cloud_center_id = NULL,
            reference_cloud_center_ids = '[]'::jsonb,
            reference_package_version_id = NULL,
            reference_aliases = $7::jsonb,
            updated_at = now()
        WHERE id = $1 AND project_id = $2`, [
        subjectFolderId, projectId, category09.id, subject.id,
        subject.name,
        '正式证据事项，原始编号 1048 仅作为来源别名。',
        JSON.stringify([ '1048', '防伪标签与防拆标签照片', '1048-防伪标签照片&防拆标签照片' ]),
      ]);
    } else {
      const inserted = await client.query(`
        INSERT INTO evidence_categories
          (project_id, parent_id, subject_id, code, name, description, sort_order,
           is_active, is_periodic, is_virtual, is_referenceable,
           reference_visibility, reference_cloud_center_ids,
           reference_aliases, updated_at)
        VALUES ($1, $2, $3, 'SUBJ-1048', $4, $5,
                COALESCE((
                  SELECT max(sort_order) + 10 FROM evidence_categories
                  WHERE project_id = $1 AND parent_id = $2
                ), 10),
                true, false, false, true, 'public', '[]'::jsonb,
                $6::jsonb, now())
        RETURNING id`, [
        projectId, category09.id, subject.id, subject.name,
        '正式证据事项，原始编号 1048 仅作为来源别名。',
        JSON.stringify([ '1048', '防伪标签与防拆标签照片', '1048-防伪标签照片&防拆标签照片' ]),
      ]);
      subjectFolderId = inserted.rows[0].id;
    }
    result.subjectFolderId = subjectFolderId;

    await client.query(`
      UPDATE evidence_subjects
      SET category_id = $2, category = $3, updated_at = now()
      WHERE id = $1`, [ subject.id, category09.id, category09.name ]);
    result.changes.push('subject.category_id -> 09');

    for (const row of branchRows) {
      const branch = state.branches.get(row.branchCode);
      const packageRow = state.packages.get(row.branchCode);
      const code = row.code;
      const name = `内部容器-${code}`;
      const upserted = await client.query(`
        INSERT INTO evidence_categories
          (project_id, parent_id, subject_id, code, name, description, sort_order,
           is_active, is_periodic, is_virtual, is_referenceable,
           reference_visibility, reference_cloud_center_id, reference_cloud_center_ids,
           reference_package_version_id, reference_aliases, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, true, false, true, false,
                'branch', $8, $9::jsonb, $10, '[]'::jsonb, now())
        ON CONFLICT (project_id, code) DO UPDATE
        SET parent_id = EXCLUDED.parent_id,
            subject_id = EXCLUDED.subject_id,
            is_active = true,
            is_virtual = true,
            is_referenceable = false,
            reference_visibility = 'branch',
            reference_cloud_center_id = EXCLUDED.reference_cloud_center_id,
            reference_cloud_center_ids = EXCLUDED.reference_cloud_center_ids,
            reference_package_version_id = EXCLUDED.reference_package_version_id,
            updated_at = now()
        RETURNING id`, [
        projectId, subjectFolderId, subject.id, code, name,
        `${branch.name}分支槽位`, row.sortOrder, branch.id,
        JSON.stringify([ branch.id ]), packageRow.version_id || null,
      ]);
      result.changes.push(`${code} -> ${branch.name}: ${packageRow.file_count || 0} files`);
      result[code] = upserted.rows[0].id;
    }

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
  return result;
}

async function main() {
  const projectId = argument('project', DEFAULT_PROJECT_ID);
  const apply = hasApplyFlag();
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 1,
    connectionTimeoutMillis: 10000,
  });
  const client = await pool.connect();
  try {
    const result = await syncSubjectFolder({ client, projectId, apply });
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  } finally {
    client.release();
    await pool.end();
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(JSON.stringify({
      error: error.code || 'SYNC_FAILED',
      message: error.message,
    }, null, 2));
    process.exitCode = 1;
  });
}

module.exports = {
  DEFAULT_PROJECT_ID,
  SyncError,
  loadPreconditions,
  syncSubjectFolder,
};
