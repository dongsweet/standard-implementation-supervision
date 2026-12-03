'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const { createStorageProvider } = require('../app/lib/storage');
const { STORAGE_SETTING_KEYS, storageConfigFromRows } = require('../app/lib/storageConfig');
const packageName = require('../package.json').name;

const PROJECT_ID = '3703f947-1f3e-41fb-844f-217be9f06d44';
const SUBJECT_ID = '8ef0cf80-bb9c-4489-9e81-44b9af68932e';
const SUBJECT_FOLDER_ID = '8ac74f42-3f35-4b20-b84b-ba92dcc306ed';
const FZ_FOLDER_ID = 'a5d75d8c-a43e-4322-9ada-0e4ab05b9109';
const XJ_FOLDER_ID = '0b7752a2-c589-4478-bfd0-f26f5cb0bf20';
const FZ_PACKAGE_ID = '5b3e6334-c658-4da0-b747-c0d6f9119b95';
const FZ_OLD_VERSION_ID = 'f11fbc1b-7a09-4171-beef-91ebfc7c3f84';
const XJ_VERSION_ID = 'bbd772ba-7b55-4fbb-9b20-337e0eff100a';

function argument(name, fallback = null) {
  const prefix = `--${name}=`;
  const value = process.argv.slice(2).find(item => item.startsWith(prefix));
  return value ? value.slice(prefix.length) : fallback;
}

function folderCode(branchCode, prefix) {
  const branch = branchCode.replace(/^BRANCH-/, '');
  const digest = crypto.createHash('sha256').update(prefix).digest('hex').slice(0, 10).toUpperCase();
  return `S1048-${branch}-${digest}`;
}

async function getStorage(pool) {
  const settings = await pool.query(`
    SELECT key, value FROM system_settings
    WHERE key = ANY($1::text[])`, [ Object.values(STORAGE_SETTING_KEYS) ]);
  return createStorageProvider(storageConfigFromRows(settings.rows, {
    fallback: {
      driver: process.env.STORAGE_DRIVER || 'local',
      localRoot: process.env.STORAGE_LOCAL_ROOT || '/app/storage',
      endpoint: process.env.S3_ENDPOINT || '',
      bucket: process.env.S3_BUCKET || '',
      region: process.env.S3_REGION || 'us-east-1',
      accessKeyId: process.env.S3_ACCESS_KEY_ID || '',
      prefix: process.env.S3_PREFIX || '',
      timeoutMs: 15000,
    },
    encryptionKey: process.env.EGG_KEYS || `${packageName}_local_development_key`,
  }));
}

async function validate(pool, plan, archivePath) {
  if (!fs.existsSync(archivePath)) throw new Error('v2 归档缺失');
  const centers = await pool.query(`
    SELECT cc.id, cc.code FROM project_cloud_centers pcc
    JOIN cloud_centers cc ON cc.id=pcc.cloud_center_id
    WHERE pcc.project_id=$1 AND cc.code IN ('BRANCH-FZ','BRANCH-XJ')`, [ PROJECT_ID ]);
  const centerByCode = new Map(centers.rows.map(row => [ row.code, row.id ]));
  const members = await pool.query(`
    SELECT relative_path,size_bytes,sha256,source_path,source_evidence_id
    FROM evidence_package_members WHERE package_version_id=$1`, [ FZ_OLD_VERSION_ID ]);
  const hashes = new Map();
  for (const member of members.rows) {
    if (!hashes.has(member.sha256)) hashes.set(member.sha256, []);
    hashes.get(member.sha256).push(member);
  }
  for (const dropped of plan.fzNewVersion.droppedDuplicates) {
    const candidates = hashes.get(dropped.sha256) || [];
    if (!candidates.length) throw new Error(`被去重内容没有保留项：${dropped.relativePath}`);
  }
  if (plan.fzNewVersion.members.length !== 73) throw new Error('抚州 v2 应包含 73 个成员');
  if (new Set(plan.fzNewVersion.members.map(item => item.sha256)).size !== 73) {
    throw new Error('抚州 v2 仍存在重复内容');
  }
  return { centerByCode };
}

async function main() {
  const plan = JSON.parse(fs.readFileSync(path.resolve(argument('plan')), 'utf8'));
  const archivePath = path.resolve(argument('archive'));
  const apply = process.argv.includes('--apply');
  const actorId = String(argument('actor') || '').trim() || null;
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  try {
    const checked = await validate(pool, plan, archivePath);
    if (!apply) {
      process.stdout.write(JSON.stringify({
        mode: 'dry-run',
        fzMembers: plan.fzNewVersion.members.length,
        dropped: plan.fzNewVersion.droppedDuplicates.length,
        libraryFolders: plan.folderTrees['BRANCH-FZ'].length + plan.folderTrees['BRANCH-XJ'].length,
      }, null, 2) + '\n');
      return;
    }
    const storage = await getStorage(pool);
    const storageKey = `evidence-packages/fraud-labels/fz-v2-${plan.fzNewVersion.treeSha256.slice(0, 16)}.zip`;
    await storage.putFile(storageKey, archivePath, {
      sizeBytes: plan.fzNewVersion.archiveBytes,
      payloadHash: plan.fzNewVersion.archiveSha256,
      contentType: 'application/zip',
      timeoutMs: 120000,
    });
    const actualHash = await storage.hash(storageKey);
    if (actualHash !== plan.fzNewVersion.archiveSha256) throw new Error('v2 归档回读哈希不一致');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const oldVersion = await client.query(`
        SELECT id FROM evidence_package_versions
        WHERE package_id=$1 AND id=$2 AND is_current=true FOR UPDATE`, [ FZ_PACKAGE_ID, FZ_OLD_VERSION_ID ]);
      if (oldVersion.rowCount !== 1) throw new Error('抚州旧版本不是当前版本');
      await client.query(`
        UPDATE evidence_package_versions
        SET is_current=false,status='superseded'
        WHERE id=$1`, [ FZ_OLD_VERSION_ID ]);
      const version = await client.query(`
        INSERT INTO evidence_package_versions
          (package_id,version_no,name,package_kind,tree_sha256,file_count,total_bytes,
           archive_storage_driver,archive_storage_bucket,archive_storage_key,
           archive_sha256,archive_size_bytes,first_seen_path,is_current,status,metadata,created_by)
        VALUES ($1,2,$2,'folder_package',$3,$4,$5,$6,$7,$8,$9,$10,$11,true,'current',$12::jsonb,$13)
        RETURNING id`, [
        FZ_PACKAGE_ID,
        '曙光抚州市政务云 · 防伪标签与防拆标签照片 · 去重版',
        plan.fzNewVersion.treeSha256,
        plan.fzNewVersion.fileCount,
        plan.fzNewVersion.totalBytes,
        storage.driver,
        storage.bucket || null,
        storageKey,
        plan.fzNewVersion.archiveSha256,
        plan.fzNewVersion.archiveBytes,
        plan.fzNewVersion.members[0].source_path,
        JSON.stringify({
          deduplicated: true,
          basedOnVersionId: FZ_OLD_VERSION_ID,
          droppedDuplicatePaths: plan.fzNewVersion.droppedDuplicates.map(item => item.relativePath),
        }),
        actorId,
      ]);
      const fzVersionId = version.rows[0].id;
      await client.query(`
        INSERT INTO evidence_package_sources (package_version_id,source_path,is_first_seen)
        SELECT $1,source_path,is_first_seen FROM evidence_package_sources WHERE package_version_id=$2`,
      [ fzVersionId, FZ_OLD_VERSION_ID ]);
      for (let index = 0; index < plan.fzNewVersion.members.length; index += 1) {
        const member = plan.fzNewVersion.members[index];
        await client.query(`
          INSERT INTO evidence_package_members
            (package_version_id,ordinal,relative_path,blob_id,source_evidence_id,size_bytes,sha256,source_path)
          SELECT $1,$2,$3,blob_id,source_evidence_id,$4,$5,$6
          FROM evidence_package_members
          WHERE package_version_id=$7 AND relative_path=$3`, [
          fzVersionId, index + 1, member.relative_path, member.size_bytes,
          member.sha256, member.source_path, FZ_OLD_VERSION_ID,
        ]);
      }
      await client.query(`
        UPDATE evidence_categories
        SET reference_package_version_id=$2,updated_at=now()
        WHERE id=$1 AND project_id=$3`,
      [ FZ_FOLDER_ID, fzVersionId, PROJECT_ID ]);
      const trees = {
        [FZ_FOLDER_ID]: { branchCode: 'BRANCH-FZ', folders: plan.folderTrees['BRANCH-FZ'], versionId: fzVersionId },
        [XJ_FOLDER_ID]: { branchCode: 'BRANCH-XJ', folders: plan.folderTrees['BRANCH-XJ'], versionId: XJ_VERSION_ID },
      };
      for (const [ branchFolderId, tree ] of Object.entries(trees)) {
        const parentByPrefix = new Map([ [ '', branchFolderId ] ]);
        for (const folder of tree.folders) {
          const parentPrefix = folder.prefix.split('/').slice(0, -1).join('/');
          const parentId = parentByPrefix.get(parentPrefix);
          if (!parentId) throw new Error(`找不到父目录：${folder.prefix}`);
          const code = folderCode(tree.branchCode, folder.prefix);
          const inserted = await client.query(`
            INSERT INTO evidence_categories
              (project_id,parent_id,subject_id,code,name,description,sort_order,
               is_active,is_periodic,content_periodicity,is_virtual,is_referenceable,
               reference_visibility,reference_cloud_center_id,reference_cloud_center_ids,
               reference_package_version_id,reference_aliases,updated_at)
            VALUES ($1,$2,$3,$4,$5,$6,$7,true,false,'none',false,false,'public',NULL,'[]'::jsonb,NULL,'[]'::jsonb,now())
            ON CONFLICT (project_id,code) DO UPDATE SET
              parent_id=EXCLUDED.parent_id,subject_id=EXCLUDED.subject_id,name=EXCLUDED.name,
              description=EXCLUDED.description,sort_order=EXCLUDED.sort_order,
              is_virtual=false,is_referenceable=false,reference_visibility='public',
              reference_cloud_center_id=NULL,reference_cloud_center_ids='[]'::jsonb,
              reference_package_version_id=NULL,updated_at=now()
            RETURNING id`, [
            PROJECT_ID, parentId, SUBJECT_ID, code, folder.name,
            `包内原始目录：${folder.prefix}`, folder.prefix.split('/').length * 10,
          ]);
          parentByPrefix.set(folder.prefix, inserted.rows[0].id);
        }
      }
      await client.query(`
        INSERT INTO audit_logs (actor_user_id,action,entity_type,entity_id,metadata)
        VALUES ($1,'deduplicate_and_expand_1048_package','evidence_subject',$2,$3::jsonb)`, [
        actorId, SUBJECT_ID, JSON.stringify({
          oldVersionId: FZ_OLD_VERSION_ID,
          newVersionId: fzVersionId,
          before: plan.sourceMemberCounts.fzBefore,
          after: plan.sourceMemberCounts.fzAfter,
          dropped: plan.fzNewVersion.droppedDuplicates,
          folders: plan.folderTrees,
        }),
      ]);
      await client.query('COMMIT');
      process.stdout.write(JSON.stringify({
        mode: 'apply', fzVersionId, moduleFolders: plan.folderTrees,
      }, null, 2) + '\n');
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
