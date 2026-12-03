'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const { createStorageProvider } = require('../app/lib/storage');
const { STORAGE_SETTING_KEYS, storageConfigFromRows } = require('../app/lib/storageConfig');
const packageName = require('../package.json').name;

const PROJECT_ID = '3703f947-1f3e-41fb-844f-217be9f06d44';
const PARENT_CODE = '03';
const SUBJECT_CODE = 'SUBJ-DRILL-6040';
const SUBJECT_NAME = '应急演练方案评审及工作安排截图';
const NORMALIZED = '应急演练方案评审与工作安排截图';

function argument(name, fallback = null) {
  const prefix = `--${name}=`;
  const value = process.argv.slice(2).find(item => item.startsWith(prefix));
  return value ? value.slice(prefix.length) : fallback;
}

async function getStorage(pool) {
  const settings = await pool.query(`
    SELECT key, value FROM system_settings
    WHERE key = ANY($1::text[])`, [ Object.values(STORAGE_SETTING_KEYS) ]);
  const config = storageConfigFromRows(settings.rows, {
    fallback: {
      driver: process.env.STORAGE_DRIVER || 'local',
      localRoot: process.env.STORAGE_LOCAL_ROOT || '/app/storage',
      endpoint: process.env.S3_ENDPOINT || '',
      bucket: process.env.S3_BUCKET || '',
      region: process.env.S3_REGION || 'us-east-1',
      accessKeyId: process.env.S3_ACCESS_KEY_ID || '',
      prefix: process.env.S3_PREFIX || '',
      timeoutMs: Number(process.env.S3_TIMEOUT_MS || 15000),
    },
    encryptionKey: process.env.EGG_KEYS || `${packageName}_local_development_key`,
  });
  return createStorageProvider(config);
}

function validatePlan(plan) {
  if (plan.projectId !== PROJECT_ID) throw new Error('计划项目不匹配');
  if (plan.subjectName !== SUBJECT_NAME) throw new Error('计划事项名称不匹配');
  if (plan.packages.length !== 3) throw new Error('计划必须恰有三个分支包');
  const codes = plan.packages.flatMap(pkg => pkg.members.map(member => member.evidenceCode));
  if (codes.length !== 45 || new Set(codes).size !== 45) throw new Error('成员记录必须恰好覆盖 45 条且无重复');
  return new Set(codes);
}

async function validateDatabase(pool, plan, archiveRoot) {
  const codes = [ ...validatePlan(plan) ];
  const category = await pool.query(`
    SELECT id, name FROM evidence_categories
    WHERE project_id = $1 AND code = $2`, [ PROJECT_ID, PARENT_CODE ]);
  if (category.rowCount !== 1) throw new Error('运行维护记录分类不唯一');
  const centers = await pool.query(`
    SELECT cc.id, cc.code, cc.name FROM project_cloud_centers pcc
    JOIN cloud_centers cc ON cc.id = pcc.cloud_center_id
    WHERE pcc.project_id = $1 AND cc.code IN ('BRANCH-FZ','BRANCH-XJ','BRANCH-TY')`,
  [ PROJECT_ID ]);
  if (centers.rowCount !== 3) throw new Error('项目三分支不完整');
  const records = await pool.query(`
    SELECT e.id, e.code, e.content_hash, e.status, e.candidate_eligible,
           e.import_source_paths, v.id version_id, v.blob_id
    FROM evidence_materials e
    JOIN evidence_versions v ON v.evidence_id = e.id AND v.is_current = true
    WHERE e.project_id = $1 AND e.code = ANY($2::text[])`, [ PROJECT_ID, codes ]);
  if (records.rowCount !== codes.length) throw new Error(`候选记录数量不一致：${records.rowCount}`);
  const byCode = new Map(records.rows.map(row => [ row.code, row ]));
  const validation = [];
  for (const pkg of plan.packages) {
    const item = { branch: pkg.branchName, memberCount: pkg.memberCount, errors: [] };
    if (!fs.existsSync(path.join(archiveRoot, pkg.zipName))) item.errors.push('归档缺失');
    for (const member of pkg.members) {
      const record = byCode.get(member.evidenceCode);
      if (!record) { item.errors.push(`记录缺失：${member.evidenceCode}`); continue; }
      if (record.content_hash !== member.sha256) item.errors.push(`哈希不一致：${member.evidenceCode}`);
      if (record.status !== 'pending_review' || record.candidate_eligible !== true) {
        item.errors.push(`记录状态不可归档：${member.evidenceCode}`);
      }
      const paths = Array.isArray(record.import_source_paths) ? record.import_source_paths : [];
      if (paths.includes(member.sourcePath) && !paths.some(value => value.startsWith('12 应急响应与灾备\\2026年12月\\'))) {
        item.errors.push(`来源仍是2025且未追加2026：${member.evidenceCode}`);
      }
    }
    validation.push(item);
  }
  return { category: category.rows[0], centerByCode: new Map(centers.rows.map(row => [ row.code, row ])), byCode, validation };
}

async function archiveUpload(storage, pkg, archiveRoot) {
  const key = `evidence-packages/drill-6040-202612/${pkg.treeSha256.slice(0, 16)}.zip`;
  await storage.putFile(key, path.join(archiveRoot, pkg.zipName), {
    sizeBytes: pkg.archiveBytes,
    payloadHash: pkg.archiveSha256,
    contentType: 'application/zip',
    timeoutMs: 120000,
  });
  return key;
}

async function main() {
  const planPath = path.resolve(argument('plan'));
  const archiveRoot = path.resolve(argument('archives'));
  const apply = process.argv.includes('--apply');
  const actorId = String(argument('actor') || '').trim() || null;
  const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  try {
    const checked = await validateDatabase(pool, plan, archiveRoot);
    const failed = checked.validation.filter(item => item.errors.length);
    if (!apply || failed.length) {
      process.stdout.write(JSON.stringify({
        mode: apply ? 'apply-blocked' : 'dry-run',
        validation: checked.validation,
      }, null, 2) + '\n');
      if (failed.length) process.exitCode = 2;
      return;
    }
    const storage = await getStorage(pool);
    const uploads = [];
    for (const pkg of plan.packages) {
      uploads.push({ branch: pkg.branchName, key: await archiveUpload(storage, pkg, archiveRoot) });
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const existingSubject = await client.query(`
        SELECT id FROM evidence_subjects WHERE project_id = $1 AND normalized_name = $2
        FOR UPDATE`, [ PROJECT_ID, NORMALIZED ]);
      let subjectId;
      if (existingSubject.rowCount) {
        subjectId = existingSubject.rows[0].id;
        await client.query(`
          UPDATE evidence_subjects SET category_id=$2, category=$3, updated_at=now() WHERE id=$1`,
        [ subjectId, checked.category.id, checked.category.name ]);
      } else {
        const inserted = await client.query(`
          INSERT INTO evidence_subjects
            (project_id,name,normalized_name,category_id,category,description,source_identifiers,metadata,created_by)
          VALUES ($1,$2,$3,$4,$5,$6,'[]'::jsonb,$7::jsonb,$8)
          RETURNING id`, [
          PROJECT_ID, SUBJECT_NAME, NORMALIZED,
          checked.category.id, checked.category.name,
          '应急演练方案评审、工作安排及演练过程材料。',
          JSON.stringify({ sourceDirectory: '12 应急响应与灾备\\2026年12月', sourceIdentifier: '6040' }),
          actorId,
        ]);
        subjectId = inserted.rows[0].id;
      }
      const parent = await client.query(`
        SELECT id, parent_id, subject_id FROM evidence_categories
        WHERE project_id=$1 AND code=$2`, [ PROJECT_ID, SUBJECT_CODE ]);
      let subjectFolderId;
      if (parent.rowCount) {
        subjectFolderId = parent.rows[0].id;
        await client.query(`
          UPDATE evidence_categories SET parent_id=$3, subject_id=$4, name=$5,
            is_active=true,is_virtual=false,is_referenceable=true,
            reference_visibility='public',reference_cloud_center_id=NULL,
            reference_cloud_center_ids='[]'::jsonb,content_periodicity='none',
            reference_package_version_id=NULL,updated_at=now()
          WHERE project_id=$1 AND id=$2`, [ PROJECT_ID, subjectFolderId, checked.category.id, subjectId, SUBJECT_NAME ]);
      } else {
        const inserted = await client.query(`
          INSERT INTO evidence_categories
            (project_id,parent_id,subject_id,code,name,description,sort_order,
             is_active,is_periodic,content_periodicity,is_virtual,is_referenceable,
             reference_visibility,reference_cloud_center_ids,reference_aliases,updated_at)
          VALUES ($1,$2,$3,$4,$5,$6,10,true,true,'none',false,true,
                  'public','[]'::jsonb,$7::jsonb,now()) RETURNING id`, [
          PROJECT_ID, checked.category.id, subjectId, SUBJECT_CODE, SUBJECT_NAME,
          '应急演练方案评审、工作安排及演练过程材料。',
          JSON.stringify([ '应急演练方案评审及工作安排截图', '6040' ]),
        ]);
        subjectFolderId = inserted.rows[0].id;
      }
      const versions = [];
      for (const pkg of plan.packages) {
        const center = checked.centerByCode.get(pkg.branchCode);
        const slot = await client.query(`
          INSERT INTO evidence_packages
            (subject_id,project_id,cloud_center_id,state,notes,metadata)
          VALUES ($1,$2,$3,'ready',NULL,$4::jsonb)
          ON CONFLICT (subject_id,cloud_center_id) DO UPDATE SET
            state='ready',notes=NULL,updated_at=now()
          RETURNING id`, [ subjectId, PROJECT_ID, center.id,
          JSON.stringify({ sourceDirectory: pkg.sourcePath }) ]);
        const packageId = slot.rows[0].id;
        const upload = uploads.find(item => item.branch === pkg.branchName);
        const version = await client.query(`
          INSERT INTO evidence_package_versions
            (package_id,version_no,name,package_kind,tree_sha256,file_count,total_bytes,
             archive_storage_driver,archive_storage_bucket,archive_storage_key,
             archive_sha256,archive_size_bytes,first_seen_path,is_current,status,metadata,created_by)
          VALUES ($1,1,$2,'folder_package',$3,$4,$5,$6,$7,$8,$9,$10,$11,true,'current',$12::jsonb,$13)
          RETURNING id`, [
          packageId, `${center.name} · ${SUBJECT_NAME}`, pkg.treeSha256,
          pkg.memberCount, pkg.totalBytes, storage.driver, storage.bucket || null,
          upload.key, pkg.archiveSha256, pkg.archiveBytes, pkg.sourcePath,
          JSON.stringify({ sourceDirectory: pkg.sourcePath, noPeriod: true }), actorId,
        ]);
        const versionId = version.rows[0].id;
        await client.query(`
          INSERT INTO evidence_package_sources (package_version_id,source_path,is_first_seen)
          VALUES ($1,$2,true)`, [ versionId, pkg.sourcePath ]);
        for (let index = 0; index < pkg.members.length; index += 1) {
          const member = pkg.members[index];
          const record = checked.byCode.get(member.evidenceCode);
          await client.query(`
            INSERT INTO evidence_package_members
              (package_version_id,ordinal,relative_path,blob_id,source_evidence_id,size_bytes,sha256,source_path)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [
            versionId, index + 1, member.relativePath, record.blob_id, record.id,
            member.sizeBytes, member.sha256, member.sourcePath,
          ]);
        }
        versions.push({ branch: center.name, packageId, versionId });
      }
      for (let index = 0; index < plan.packages.length; index += 1) {
        const pkg = plan.packages[index];
        const center = checked.centerByCode.get(pkg.branchCode);
        const branchVersion = versions[index];
        const branchCode = `${SUBJECT_CODE}-${pkg.branchCode.replace(/^BRANCH-/, '')}`;
        await client.query(`
          INSERT INTO evidence_categories
            (project_id,parent_id,subject_id,code,name,description,sort_order,
             is_active,is_periodic,content_periodicity,is_virtual,is_referenceable,
             reference_visibility,reference_cloud_center_id,reference_cloud_center_ids,
             reference_package_version_id,reference_aliases,updated_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,true,false,'none',true,false,
                  'branch',$8,$9::jsonb,$10,'[]'::jsonb,now())
          ON CONFLICT (project_id,code) DO UPDATE SET
            parent_id=EXCLUDED.parent_id,subject_id=EXCLUDED.subject_id,
            is_active=true,is_periodic=false,content_periodicity='none',
            is_virtual=true,is_referenceable=false,reference_visibility='branch',
            reference_cloud_center_id=EXCLUDED.reference_cloud_center_id,
            reference_cloud_center_ids=EXCLUDED.reference_cloud_center_ids,
            reference_package_version_id=EXCLUDED.reference_package_version_id,
            updated_at=now()`, [
          PROJECT_ID, subjectFolderId, subjectId, branchCode,
          `内部容器-${branchCode}`, `${center.name}演练材料包`,
          (index + 1) * 10, center.id, JSON.stringify([ center.id ]),
          branchVersion.versionId,
        ]);
      }
      for (const pkg of plan.packages) {
        for (const member of pkg.members) {
          const record = checked.byCode.get(member.evidenceCode);
          const paths = [ ...new Set([ ...(record.import_source_paths || []), member.sourcePath ]) ];
          await client.query(`
            UPDATE evidence_materials SET import_source_paths=$3::jsonb,updated_at=now()
            WHERE id=$1 AND project_id=$2`, [ record.id, PROJECT_ID, JSON.stringify(paths) ]);
        }
      }
      const memberCodes = [ ...checked.byCode.keys() ];
      await client.query(`
        UPDATE evidence_materials SET status='archived',candidate_eligible=false,
          metadata=COALESCE(metadata,'{}'::jsonb)||$3::jsonb,updated_at=now()
        WHERE project_id=$1 AND code=ANY($2::text[])`, [
        PROJECT_ID, memberCodes, JSON.stringify({ retiredAs: 'evidence_package_member', packageSubject: SUBJECT_NAME }),
      ]);
      await client.query(`
        INSERT INTO audit_logs (actor_user_id,action,entity_type,entity_id,metadata)
        VALUES ($1,'governance_archive_6040_branch_packages','evidence_subject',$2,$3::jsonb)`, [
        actorId, subjectId, JSON.stringify({
          memberCount: memberCodes.length, packages: versions,
          sourceDirectory: '12 应急响应与灾备\\2026年12月',
        }),
      ]);
      await client.query('COMMIT');
      process.stdout.write(JSON.stringify({ mode: 'apply', subjectId, versions, memberCount: memberCodes.length }, null, 2) + '\n');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
}
module.exports = { validatePlan, SUBJECT_NAME };
