'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { Pool } = require('pg');
const { parseCsv } = require('../app/lib/evidenceImportPlan');
const {
  evidenceNameFor,
  mimeTypeFor,
  normalizeManifestRow,
  resolveStagedPath,
} = require('../app/lib/evidenceStagingImport');
const { createStorageProvider } = require('../app/lib/storage');

function argument(name, fallback = null) {
  const prefix = `--${name}=`;
  const value = process.argv.slice(2).find(item => item.startsWith(prefix));
  return value ? value.slice(prefix.length) : fallback;
}

function sha256File(filename) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filename);
    stream.on('data', chunk => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

async function main() {
  const root = path.resolve(argument('root'));
  const manifest = path.resolve(argument('manifest', path.join(root, '清单', 'staged-items.csv')));
  const projectId = String(argument('project') || '').trim();
  const actorId = String(argument('actor') || '').trim() || null;
  const dryRun = process.argv.includes('--dry-run');
  const limit = Number.parseInt(argument('limit', '0'), 10) || 0;
  if (!projectId) throw new Error('必须提供 --project=<项目ID>');
  const rows = parseCsv(fs.readFileSync(manifest, 'utf8')).map(normalizeManifestRow);
  if (!rows.length) throw new Error('暂存清单为空');

  const storageConfig = {
    driver: process.env.STORAGE_DRIVER || 'local',
    localRoot: process.env.STORAGE_LOCAL_ROOT || '/app/storage',
    s3Endpoint: process.env.S3_ENDPOINT || '',
    s3Bucket: process.env.S3_BUCKET || '',
    s3Region: process.env.S3_REGION || 'us-east-1',
    s3AccessKeyId: process.env.S3_ACCESS_KEY_ID || '',
    s3SecretAccessKey: process.env.S3_SECRET_ACCESS_KEY || '',
    s3Prefix: process.env.S3_PREFIX || '',
    s3TimeoutMs: Number(process.env.S3_TIMEOUT_MS || 15000),
  };
  if (storageConfig.driver !== 'local') {
    throw new Error('批量导入器当前只支持本地存储；MinIO 配置完成后再切换');
  }
  const storage = createStorageProvider(storageConfig);
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 4,
    connectionTimeoutMillis: 10000,
  });
  const project = await pool.query('SELECT id, name FROM projects WHERE id = $1', [ projectId ]);
  if (!project.rowCount) throw new Error(`项目不存在：${projectId}`);
  const categoryResult = await pool.query(`
    SELECT id, name FROM evidence_categories WHERE project_id = $1 AND is_active = true`,
  [ projectId ]);
  const categoryByName = new Map(categoryResult.rows.map(row => [ row.name, row.id ]));
  for (const category of new Set(rows.map(row => row.category))) {
    if (!categoryByName.has(category)) throw new Error(`项目缺少启用分类：${category}`);
  }

  const result = { scanned: 0, imported: 0, skippedExisting: 0, skippedMissing: 0, failed: 0, bytes: 0, items: [] };
  for (const row of rows) {
    result.scanned += 1;
    if (limit && result.imported >= limit) break;
    const sourcePath = resolveStagedPath(root, row.stagedPath);
    if (!fs.existsSync(sourcePath)) {
      result.skippedMissing += 1;
      result.items.push({ stageId: row.stageId, status: 'missing', path: sourcePath });
      continue;
    }
    const stat = await fsp.stat(sourcePath);
    const code = `STAGE-${row.stageId}`;
    const existing = await pool.query(`
      SELECT id FROM evidence_materials WHERE project_id = $1 AND code = $2 LIMIT 1`,
    [ projectId, code ]);
    if (existing.rowCount) {
      result.skippedExisting += 1;
      continue;
    }
    try {
      const actualHash = await sha256File(sourcePath);
      if (actualHash !== row.sha256) throw new Error(`SHA-256 不一致：${actualHash}`);
      const storageKey = `evidence-blobs/sha256/${row.sha256.slice(0, 2)}/${row.sha256}`;
      if (!dryRun) {
        const target = storage.resolveKey(storageKey);
        if (!fs.existsSync(target)) {
          await fsp.mkdir(path.dirname(target), { recursive: true });
          const temporary = `${target}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
          await fsp.copyFile(sourcePath, temporary);
          const copiedHash = await sha256File(temporary);
          if (copiedHash !== row.sha256) {
            await fsp.rm(temporary, { force: true });
            throw new Error(`复制后 SHA-256 不一致：${copiedHash}`);
          }
          await fsp.rename(temporary, target);
        }
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const blobResult = await client.query(`
            INSERT INTO evidence_blobs
              (sha256, size_bytes, mime_type, storage_driver, storage_bucket, storage_key)
            VALUES ($1, $2, $3, 'local', NULL, $4)
            ON CONFLICT (sha256) DO UPDATE SET sha256 = EXCLUDED.sha256
            RETURNING id`, [ row.sha256, stat.size, mimeTypeFor(sourcePath), storageKey ]);
          const evidence = await client.query(`
            INSERT INTO evidence_materials
              (project_id, code, name, evidence_kind, category_id, category, topic,
               evidence_period, description, confidentiality, status, content_hash,
               storage_key, created_by, updated_at)
            VALUES ($1, $2, $3, 'file', $4, $5, $6, $7, $8, 'internal',
                    'pending_review', $9, $10, $11, now())
            RETURNING id`, [
            projectId,
            code,
            evidenceNameFor(row.stagedPath).slice(0, 500),
            categoryByName.get(row.category),
            row.category,
            row.center || null,
            row.period || 'baseline',
            `来源：${row.source}`.slice(0, 2000),
            row.sha256,
            storageKey,
            actorId,
          ]);
          const version = await client.query(`
            INSERT INTO evidence_versions
              (evidence_id, blob_id, version_no, original_filename, uploaded_by, is_current)
            VALUES ($1, $2, 1, $3, $4, true)
            RETURNING id`, [
            evidence.rows[0].id,
            blobResult.rows[0].id,
            path.basename(row.stagedPath).slice(0, 500),
            actorId,
          ]);
          await client.query(`
            INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
            VALUES ($1, 'evidence_batch_import', 'evidence_material', $2, $3::jsonb)`, [
            actorId,
            evidence.rows[0].id,
            JSON.stringify({
              stageId: row.stageId,
              category: row.category,
              period: row.period || 'baseline',
              sourceFiles: row.sourceFiles,
              handling: row.handling,
              sha256: row.sha256,
              versionId: version.rows[0].id,
            }),
          ]);
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally {
          client.release();
        }
      }
      result.imported += 1;
      result.bytes += stat.size;
      result.items.push({ stageId: row.stageId, status: dryRun ? 'verified' : 'imported', category: row.category });
      if (result.scanned % 50 === 0) {
        process.stderr.write(`processed ${result.scanned}/${rows.length}, imported ${result.imported}\n`);
      }
    } catch (error) {
      result.failed += 1;
      result.items.push({ stageId: row.stageId, status: 'failed', error: error.message });
      process.stderr.write(`FAILED ${row.stageId}: ${error.message}\n`);
    }
  }
  await pool.end();
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  if (result.failed || result.skippedMissing) process.exitCode = 2;
}

main().catch(error => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
