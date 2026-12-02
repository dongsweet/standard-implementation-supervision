'use strict';

const path = require('node:path');
const { Pool } = require('pg');
const { createStorageProvider } = require('../app/lib/storage');
const { migrateBlob } = require('../app/lib/evidenceStorageMigration');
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
  const ids = String(argument('ids') || '').split(',').map(value => value.trim()).filter(Boolean);
  if (!ids.length) throw new Error('必须提供 --ids=<逗号分隔的 blob ID>');
  const actorId = String(argument('actor') || '').trim() || null;
  const localRoot = process.env.STORAGE_LOCAL_ROOT || '/app/storage';
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 2,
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
    if (storageConfig.driver !== 's3') throw new Error('当前系统存储不是 MinIO/S3');
    const target = createStorageProvider(storageConfig);
    const local = createStorageProvider({ driver: 'local', localRoot });
    const result = await pool.query(`
      SELECT id, sha256, size_bytes, mime_type, storage_driver, storage_bucket, storage_key
      FROM evidence_blobs
      WHERE deleted_at IS NULL
        AND id = ANY($1::uuid[])
        AND storage_driver = 'local'`, [ ids ]);
    if (result.rowCount !== ids.length) {
      throw new Error(`待核对记录数量不一致：请求 ${ids.length}，可迁移 ${result.rowCount}`);
    }
    const output = [];
    for (const blob of result.rows) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const migrated = await migrateBlob({ blob, local, target, client });
        await client.query('COMMIT');
        output.push({ id: blob.id, status: migrated.status });
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    }
    await pool.query(`
      INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
      VALUES ($1, 'reconcile_evidence_storage', 'evidence_blob', NULL, $2::jsonb)`, [
      actorId,
      JSON.stringify({ ids, results: output, target: {
        driver: target.driver, bucket: target.bucket, endpoint: target.endpoint,
      } }),
    ]);
    process.stdout.write(JSON.stringify(output, null, 2) + '\n');
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
