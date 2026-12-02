'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');

function argument(name) {
  const prefix = `--${name}=`;
  return process.argv.slice(2).find(item => item.startsWith(prefix))?.slice(prefix.length) || '';
}

const BRANCH_CODES = Object.freeze({
  fz: 'BRANCH-FZ',
  xj: 'BRANCH-XJ',
  ty: 'BRANCH-TY',
});

async function main() {
  const projectId = argument('project');
  const actorId = argument('actor') || null;
  const manifests = {
    fz: JSON.parse(fs.readFileSync(argument('fz'), 'utf8')),
    xj: JSON.parse(fs.readFileSync(argument('xj'), 'utf8')),
  };
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const branches = await client.query(`
      SELECT cc.id, cc.code FROM project_cloud_centers pcc
      JOIN cloud_centers cc ON cc.id = pcc.cloud_center_id
      WHERE pcc.project_id = $1 AND cc.code = ANY($2::text[])`,
    [ projectId, Object.values(BRANCH_CODES) ]);
    const branchByCode = new Map(branches.rows.map(row => [ row.code, row.id ]));
    if (branches.rowCount !== 3) throw new Error('项目分支不完整');
    const category = await client.query(`
      SELECT DISTINCT ON (ec.name) ec.id, ec.name
      FROM evidence_categories ec
      WHERE ec.project_id = $1 AND ec.name = '合同、资质与供应链'
      ORDER BY ec.name, ec.is_active DESC`, [ projectId ]);
    if (!category.rowCount) throw new Error('缺少证据分类：合同、资质与供应链');

    const subject = await client.query(`
      INSERT INTO evidence_subjects
        (project_id, name, normalized_name, category_id, category, description,
         source_identifiers, metadata, created_by)
      VALUES ($1, '防伪标签与防拆标签照片', '防伪标签与防拆标签照片',
              $2, $3, '证明设备资产防伪标签与防拆标签完整性的照片和视频资料包。',
              $4::jsonb, $5::jsonb, $6)
      ON CONFLICT (project_id, normalized_name) DO UPDATE SET
        updated_at = now(),
        source_identifiers = EXCLUDED.source_identifiers
      RETURNING id`, [
      projectId,
      category.rows[0].id,
      category.rows[0].name,
      JSON.stringify([ '1048', '1425' ]),
      JSON.stringify({ sourceDirectoryName: '1048-防伪标签照片&防拆标签照片' }),
      actorId,
    ]);
    const subjectId = subject.rows[0].id;

    const packagesByCode = {};
    const packagesByBranch = new Map();
    for (const code of Object.values(BRANCH_CODES)) {
      const inserted = await client.query(`
        INSERT INTO evidence_packages
          (subject_id, project_id, cloud_center_id, state, notes, metadata)
        VALUES ($1, $2, $3, $4, $5, $6::jsonb)
        ON CONFLICT (subject_id, cloud_center_id) DO UPDATE SET
          state = EXCLUDED.state, notes = EXCLUDED.notes,
          metadata = EXCLUDED.metadata, updated_at = now()
        RETURNING id`, [
        subjectId,
        projectId,
        branchByCode.get(code),
        code === BRANCH_CODES.ty ? 'missing' : 'ready',
        code === BRANCH_CODES.ty
          ? '统一运维中心尚未提供正式版本。11 章同名目录与抚州维护旧快照内容相同，仅作为历史来源记录，不视为正式版本。'
          : null,
        JSON.stringify({ sourceIdentifier: '1048' }),
      ]);
      packagesByCode[code] = inserted.rows[0].id;
      packagesByBranch.set(branchByCode.get(code), {
        id: inserted.rows[0].id,
        code,
        state: inserted.rows[0].state,
      });
    }

    const summary = [];
    for (const key of [ 'fz', 'xj' ]) {
      const manifest = manifests[key];
      const packageId = packagesByCode[BRANCH_CODES[key]];
      const next = await client.query(`
        SELECT COALESCE(max(version_no), 0) + 1 AS version_no
        FROM evidence_package_versions WHERE package_id = $1`, [ packageId ]);
      const version = await client.query(`
        INSERT INTO evidence_package_versions
          (package_id, version_no, name, package_kind, tree_sha256, file_count,
           total_bytes, archive_storage_driver, archive_storage_bucket,
           archive_storage_key, archive_sha256, archive_size_bytes,
           first_seen_path, is_current, status, metadata, created_by)
        VALUES ($1, $2, $3, 'folder_package', $4, $5, $6, 's3',
                'standard-supervision-test', $7, $8, $9, $10, true, 'current',
                $11::jsonb, $12)
        RETURNING id`, [
        packageId,
        next.rows[0].version_no,
        manifest.name,
        manifest.treeSha256,
        manifest.fileCount,
        manifest.totalBytes,
        key === 'fz'
          ? 'evidence-packages/fraud-labels/fz-v1.zip'
          : 'evidence-packages/fraud-labels/xj-v1.zip',
        manifest.archiveSha256,
        manifest.archiveBytes,
        manifest.sourceDirectory,
        JSON.stringify({ sourceIdentifier: '1048', builtFromImportedSnapshot: true }),
        actorId,
      ]);
      const packageVersionId = version.rows[0].id;
      await client.query(`
        INSERT INTO evidence_package_sources (package_version_id, source_path, is_first_seen)
        VALUES ($1, $2, true)`, [ packageVersionId, manifest.sourceDirectory ]);
      if (key === 'xj') {
        await client.query(`
          INSERT INTO evidence_package_sources (package_version_id, source_path, is_first_seen)
          VALUES ($1, $2, false)
          ON CONFLICT (package_version_id, source_path) DO NOTHING`, [
          packageVersionId,
          '11 维护\\自治区政务云平台证据材料\\1048-防伪标签照片&防拆标签照片',
        ]);
      }
      let matched = 0;
      for (let index = 0; index < manifest.members.length; index += 1) {
        const member = manifest.members[index];
        const existing = await client.query(`
          SELECT e.id, e.name, v.blob_id
          FROM evidence_materials e
          JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
          JOIN evidence_blobs b ON b.id = v.blob_id
          WHERE e.project_id = $1 AND e.evidence_kind = 'file' AND b.sha256 = $2
          LIMIT 1`, [ projectId, member.sha256 ]);
        if (!existing.rowCount) throw new Error(`包成员缺少已导入文件：${member.relativePath}`);
        matched += 1;
        await client.query(`
          INSERT INTO evidence_package_members
            (package_version_id, ordinal, relative_path, blob_id, source_evidence_id,
             size_bytes, sha256, source_path)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [
          packageVersionId,
          index + 1,
          member.relativePath,
          existing.rows[0].blob_id,
          existing.rows[0].id,
          member.sizeBytes,
          member.sha256,
          member.sourcePath,
        ]);
      }
      for (const alias of new Set([
        '1048防伪标签照片防拆标签照片',
        `1048${key === 'fz' ? '曙光抚州市政务云' : '新疆自治区政务云曙光云'}防伪标签照片防拆标签照片`,
        '防伪标签与防拆标签照片',
      ])) {
        await client.query(`
          INSERT INTO evidence_package_aliases (alias, package_id, alias_kind)
          VALUES ($1, $2, 'name')
          ON CONFLICT (alias, package_id) DO NOTHING`, [ alias, packageId ]);
      }
      summary.push({
        branch: key,
        packageId,
        packageVersionId,
        matchedMembers: matched,
        treeSha256: manifest.treeSha256,
      });
    }

    const normalizedAlias = value => String(value || '')
      .normalize('NFKC').toLowerCase()
      .replace(/[《》〈〉【】\[\]（）()·•\-—_:：,，.。\/\\'"“”‘’\s]/g, '');
    const descriptorCandidates = await client.query(`
      SELECT d.id, d.answer_id, d.normalized_value, pa.cloud_center_id
      FROM answer_evidence_descriptors d
      JOIN project_standard_answers pa ON pa.id = d.answer_id
      WHERE d.project_id = $1 AND d.is_active = true`, [ projectId ]);
    const targetValue = normalizedAlias('1048-防伪标签照片&防拆标签照片');
    const descriptors = {
      rows: descriptorCandidates.rows.filter(row => row.normalized_value === targetValue),
    };
    const remap = [];
    for (const descriptor of descriptors.rows) {
      const target = packagesByBranch.get(descriptor.cloud_center_id);
      if (!target || target.state !== 'ready' || target.code === BRANCH_CODES.ty) {
        remap.push({ descriptorId: descriptor.id, status: 'manual_required_missing_branch' });
        continue;
      }
      const version = await client.query(`
        SELECT id FROM evidence_package_versions
        WHERE package_id = $1 AND is_current = true`, [ target.id ]);
      await client.query(`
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
      await client.query(`
        UPDATE answer_evidence_descriptors SET state = 'linked', updated_at = now()
        WHERE id = $1`, [ descriptor.id ]);
      remap.push({
        descriptorId: descriptor.id,
        branch: target.code,
        packageVersionId: version.rows[0].id,
        status: 'linked_package',
      });
    }
    await client.query('COMMIT');
    process.stdout.write(JSON.stringify({ subjectId, packages: summary, descriptors: remap }, null, 2) + '\n');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(error => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
