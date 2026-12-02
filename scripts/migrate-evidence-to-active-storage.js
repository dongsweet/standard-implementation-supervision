'use strict';

const fsp = require('node:fs/promises');
const path = require('node:path');
const { Pool } = require('pg');
const { createStorageProvider } = require('../app/lib/storage');
const {
  migrateBlob,
  sha256File,
} = require('../app/lib/evidenceStorageMigration');
const {
  STORAGE_SETTING_KEYS,
  storageConfigFromRows,
} = require('../app/lib/storageConfig');
const packageName = require('../package.json').name;

function argument(name, fallback = null) {
  const prefix = `--${name}=`;
  const value = process.argv.slice(2).find(item => item.startsWith(prefix));
  return value ? value.slice(prefix.length) : fallback;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const limit = Math.max(0, Number.parseInt(argument('limit', '0'), 10) || 0);
  const concurrency = Math.min(8, Math.max(1, Number.parseInt(argument('concurrency', '3'), 10) || 3));
  const reportPath = path.resolve(argument('report', '/tmp/evidence-storage-migration-report.json'));
  const actorId = String(argument('actor') || '').trim() || null;
  const localRoot = process.env.STORAGE_LOCAL_ROOT || '/app/storage';
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: concurrency + 2,
    connectionTimeoutMillis: 10000,
  });

  try {
    const settings = await pool.query(`
      SELECT key, value FROM system_settings
      WHERE key = ANY($1::text[])`, [ Object.values(STORAGE_SETTING_KEYS) ]);
    const storageConfig = storageConfigFromRows(settings.rows, {
      fallback: {
        driver: process.env.STORAGE_DRIVER || 'local',
        localRoot,
        endpoint: process.env.S3_ENDPOINT || '',
        bucket: process.env.S3_BUCKET || '',
        region: process.env.S3_REGION || 'us-east-1',
        accessKeyId: process.env.S3_ACCESS_KEY_ID || '',
        prefix: process.env.S3_PREFIX || '',
        timeoutMs: Number(process.env.S3_TIMEOUT_MS || 15000),
      },
      encryptionKey: process.env.EGG_KEYS || `${packageName}_local_development_key`,
    });
    if (storageConfig.driver !== 's3') {
      throw new Error('当前系统存储不是 MinIO/S3，未执行迁移');
    }
    const target = createStorageProvider(storageConfig);
    const local = createStorageProvider({ driver: 'local', localRoot });

    const result = await pool.query(`
      SELECT id, sha256, size_bytes, mime_type, storage_driver, storage_bucket, storage_key
      FROM evidence_blobs
      WHERE deleted_at IS NULL
        AND storage_driver = 'local'
      ORDER BY created_at, id`);
    const blobs = limit ? result.rows.slice(0, limit) : result.rows;
    if (!blobs.length) throw new Error('没有需要迁移的证据文件');

    const report = {
      mode: dryRun ? 'dry-run' : 'migrate',
      target: { driver: target.driver, bucket: target.bucket, endpoint: target.endpoint },
      selected: blobs.length,
      migrated: 0,
      alreadyTarget: 0,
      reusedVerified: 0,
      failed: 0,
      bytes: 0,
      migratedBytes: 0,
      items: [],
    };
    let cursor = 0;
    const workers = Array.from({ length: concurrency }, async () => {
      while (true) {
        const index = cursor;
        cursor += 1;
        if (index >= blobs.length) return;
        const blob = blobs[index];
        const item = { id: blob.id, key: blob.storage_key, sizeBytes: Number(blob.size_bytes) };
        try {
          if (dryRun) {
            const sourceFile = local.resolveKey(blob.storage_key);
            const stat = await fsp.stat(sourceFile);
            const localSha256 = await sha256File(sourceFile);
            if (stat.size !== Number(blob.size_bytes) || localSha256 !== blob.sha256) {
              throw new Error('本地文件校验失败');
            }
            item.status = 'verified';
          } else {
            const client = await pool.connect();
            try {
              await client.query('BEGIN');
              const migrated = await migrateBlob({ blob, local, target, client });
              await client.query('COMMIT');
              item.status = migrated.status;
              if (migrated.status === 'migrated') {
                report.migrated += 1;
                report.migratedBytes += Number(blob.size_bytes);
              } else if (migrated.status === 'reused_verified') report.reusedVerified += 1;
              else report.alreadyTarget += 1;
              report.bytes += Number(blob.size_bytes);
            } catch (error) {
              await client.query('ROLLBACK');
              throw error;
            } finally {
              client.release();
            }
          }
        } catch (error) {
          report.failed += 1;
          item.status = 'failed';
          item.error = error.message;
          process.stderr.write(`FAILED ${blob.id} ${blob.storage_key}: ${error.message}\n`);
        }
        report.items.push(item);
        const completed = report.items.length;
        if (completed % 50 === 0) {
          process.stderr.write(`processed ${completed}/${blobs.length}, migrated ${report.migrated}, verified ${report.reusedVerified + report.alreadyTarget}, failed ${report.failed}\n`);
        }
      }
    });
    await Promise.all(workers);
    if (!dryRun && report.bytes) {
      await pool.query(`
        INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        VALUES ($1, 'migrate_evidence_storage', 'evidence_blob', NULL, $2::jsonb)`, [
        actorId,
        JSON.stringify({
          target: report.target,
          selected: report.selected,
          migrated: report.migrated,
          reusedVerified: report.reusedVerified,
          alreadyTarget: report.alreadyTarget,
          failed: report.failed,
          bytes: report.bytes,
          migratedBytes: report.migratedBytes,
        }),
      ]);
    }
    await fsp.mkdir(path.dirname(reportPath), { recursive: true });
    await fsp.writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
    process.stdout.write(JSON.stringify({
      report: reportPath,
      mode: report.mode,
      target: report.target,
      selected: report.selected,
      migrated: report.migrated,
      reusedVerified: report.reusedVerified,
      alreadyTarget: report.alreadyTarget,
      failed: report.failed,
      bytes: report.bytes,
      migratedBytes: report.migratedBytes,
    }, null, 2) + '\n');
    if (report.failed) process.exitCode = 2;
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  main,
};
