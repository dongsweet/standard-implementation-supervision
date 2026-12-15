'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Pool } = require('pg');
const { parseCsv } = require('../app/lib/evidenceImportPlan');
const { evidenceNameFor, mimeTypeFor, normalizeManifestRow, resolveStagedPath } = require('../app/lib/evidenceStagingImport');
const { createStorageProvider } = require('../app/lib/storage');
const { STORAGE_SETTING_KEYS, storageConfigFromRows } = require('../app/lib/storageConfig');
const packageName = require('../package.json').name;

function argument(name) {
  const prefix = `--${name}=`;
  return process.argv.slice(2).find(item => item.startsWith(prefix))?.slice(prefix.length) || '';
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
  const manifest = path.resolve(argument('manifest'));
  const projectId = argument('project');
  const actorId = argument('actor') || null;
  const rows = parseCsv(fs.readFileSync(manifest, 'utf8')).map(normalizeManifestRow);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  try {
    const settings = await pool.query(`SELECT key, value FROM system_settings WHERE key = ANY($1::text[])`, [ Object.values(STORAGE_SETTING_KEYS) ]);
    const storage = createStorageProvider(storageConfigFromRows(settings.rows, {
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
    }));
    const categories = await pool.query(`SELECT id, name FROM evidence_categories WHERE project_id = $1 AND is_active`, [ projectId ]);
    const categoryIds = new Map(categories.rows.map(row => [ row.name, row.id ]));
    const output = [];
    for (const row of rows) {
      const sourcePath = resolveStagedPath(root, row.stagedPath);
      const stat = await fs.promises.stat(sourcePath);
      const hash = await sha256File(sourcePath);
      if (hash !== row.sha256 || stat.size !== Number(row.sizeBytes)) throw new Error(`source mismatch: ${row.stageId}`);
      const storageKey = `evidence-blobs/sha256/${hash.slice(0, 2)}/${hash}`;
      await storage.putFile(storageKey, sourcePath, {
        sizeBytes: stat.size,
        payloadHash: hash,
        contentType: mimeTypeFor(sourcePath),
        timeoutMs: 60000,
      });
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const blob = await client.query(`
          INSERT INTO evidence_blobs (sha256, size_bytes, mime_type, storage_driver, storage_bucket, storage_key)
          VALUES ($1, $2, $3, $4, $5, $6)
          ON CONFLICT (sha256) DO UPDATE SET storage_driver = EXCLUDED.storage_driver,
            storage_bucket = EXCLUDED.storage_bucket, storage_key = EXCLUDED.storage_key
          RETURNING id`, [ hash, stat.size, mimeTypeFor(sourcePath), storage.driver, storage.driver === 's3' ? storage.bucket : null, storageKey ]);
        const evidence = await client.query(`
          INSERT INTO evidence_materials
            (project_id, code, name, evidence_kind, category_id, topic, evidence_period,
             description, confidentiality, status, content_hash, storage_key,
             import_source_paths, import_staged_path, created_by, updated_at)
          VALUES ($1, $2, $3, 'file', $4, $5, $6, $7, 'internal', 'pending_review',
                  $8, $9, $10::jsonb, $11, $12, now())
          RETURNING id`, [
          projectId, `STAGE-${row.stageId}`, evidenceNameFor(row.stagedPath).slice(0, 500),
          categoryIds.get(row.category), row.center || null, row.period || 'baseline',
          `来源：${row.source}`.slice(0, 2000), hash, storageKey,
          JSON.stringify([ row.source ]), row.stagedPath, actorId,
        ]);
        await client.query(`
          INSERT INTO evidence_versions (evidence_id, blob_id, version_no, original_filename, uploaded_by, is_current)
          VALUES ($1, $2, 1, $3, $4, true)`, [ evidence.rows[0].id, blob.rows[0].id, path.basename(row.stagedPath), actorId ]);
        const { AnswerEvidenceDescriptorRepository } = require('../app/repository/answerEvidenceDescriptors');
        await new AnswerEvidenceDescriptorRepository(pool).refreshAliases(client, evidence.rows[0].id, {
          name: evidenceNameFor(row.stagedPath).slice(0, 500),
          originalFilename: path.basename(row.stagedPath),
          sourcePaths: [ String(row.source || '').trim() ].filter(Boolean),
        });
        await client.query('COMMIT');
        output.push({ stageId: row.stageId, evidenceId: evidence.rows[0].id, status: 'imported' });
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    }
    process.stdout.write(JSON.stringify(output, null, 2) + '\n');
  } finally {
    await pool.end();
  }
}
main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
