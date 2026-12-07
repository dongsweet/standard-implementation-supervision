'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { spawn } = require('node:child_process');
const { Pool } = require('pg');
const { createStorageProvider } = require('../app/lib/storage');
const { STORAGE_SETTING_KEYS, storageConfigFromRows } = require('../app/lib/storageConfig');
const packageName = require('../package.json').name;

const pollMs = Number(process.env.PREVIEW_WORKER_POLL_MS || 5000);
const timeoutMs = Number(process.env.PREVIEW_CONVERT_TIMEOUT_MS || 180000);
const convertMaxBytes = Number(process.env.EVIDENCE_PREVIEW_CONVERT_MAX_MB || 50) * 1024 * 1024;
const maxAttempts = Number(process.env.PREVIEW_MAX_ATTEMPTS || 3);
const retryDelayMs = Number(process.env.PREVIEW_RETRY_DELAY_MS || 30000);
const staleLockMs = Number(process.env.PREVIEW_STALE_LOCK_MS || 15 * 60 * 1000);
const workerId = process.env.PREVIEW_WORKER_ID || `${os.hostname()}-${process.pid}`;
const libreOfficeBin = process.env.PREVIEW_LIBREOFFICE_BIN || 'soffice';
const officeExtensions = new Set([ '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.rtf' ]);

let stopping = false;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function errorMessage(error) {
  return String(error?.message || error || '未知错误').slice(0, 4000);
}

function extensionOf(filename) {
  return path.extname(String(filename || '')).toLowerCase();
}

async function getStorage() {
  const settings = await pool.query(
    'SELECT key,value FROM system_settings WHERE key=ANY($1::text[])',
    [ Object.values(STORAGE_SETTING_KEYS) ]
  );
  return createStorageProvider(storageConfigFromRows(settings.rows, {
    fallback: {
      driver: process.env.STORAGE_DRIVER || 'local',
      localRoot: process.env.STORAGE_LOCAL_ROOT || '/app/storage',
      endpoint: process.env.S3_ENDPOINT || '',
      bucket: process.env.S3_BUCKET || '',
      region: process.env.S3_REGION || 'us-east-1',
      accessKeyId: process.env.S3_ACCESS_KEY_ID || '',
      prefix: process.env.S3_PREFIX || 'standard-implementation-supervision',
      timeoutMs: 15000,
    },
    encryptionKey: process.env.EGG_KEYS || `${packageName}_local_development_key`,
  }));
}

async function resetStaleJobs() {
  await pool.query(`
    UPDATE evidence_preview_jobs
    SET status='pending', locked_at=NULL, locked_by=NULL, available_at=now(), updated_at=now()
    WHERE status='processing' AND locked_at < now() - ($1::bigint * interval '1 millisecond')`,
  [ staleLockMs ]);
  await pool.query(`
    UPDATE evidence_preview_assets a
    SET status='pending', updated_at=now()
    FROM evidence_preview_jobs j
    WHERE j.blob_id=a.blob_id AND j.status='pending' AND a.status='processing'`);
}

async function claimJob() {
  const result = await pool.query(`
    WITH candidate AS (
      SELECT j.id
      FROM evidence_preview_jobs j
      JOIN evidence_preview_assets a ON a.blob_id=j.blob_id
      WHERE j.status='pending' AND j.available_at <= now()
        AND a.status IN ('pending','failed')
        AND j.attempts < $2
      ORDER BY j.available_at,j.id
      FOR UPDATE OF j SKIP LOCKED
      LIMIT 1
    )
    UPDATE evidence_preview_jobs j
    SET status='processing', attempts=j.attempts+1, locked_at=now(),
        locked_by=$1, updated_at=now()
    FROM candidate
    WHERE j.id=candidate.id
    RETURNING j.*`, [ workerId, maxAttempts ]);
  if (!result.rowCount) return null;
  const job = result.rows[0];
  await pool.query(`
    UPDATE evidence_preview_assets
    SET status='processing', error_message=NULL, updated_at=now()
    WHERE blob_id=$1`, [ job.blob_id ]);
  const file = await pool.query(`
    SELECT b.id,b.sha256,b.size_bytes,b.mime_type,b.storage_driver,b.storage_bucket,b.storage_key,
           v.original_filename,e.code,e.name
    FROM evidence_blobs b
    JOIN evidence_versions v ON v.blob_id=b.id AND v.is_current=true
    JOIN evidence_materials e ON e.id=v.evidence_id AND e.evidence_kind='file'
    WHERE b.id=$1
    ORDER BY e.updated_at DESC,e.id
    LIMIT 1`, [ job.blob_id ]);
  if (!file.rowCount) {
    await failJob(job, new Error('找不到证据原文件'));
    return null;
  }
  return { job, file: file.rows[0] };
}

async function failJob(job, error, { retry = true } = {}) {
  const message = errorMessage(error);
  const nextStatus = retry && Number(job.attempts) < maxAttempts ? 'pending' : 'failed';
  const delay = Math.min(retryDelayMs * Math.max(1, Number(job.attempts) || 1), 5 * 60 * 1000);
  await pool.query(`
    UPDATE evidence_preview_jobs
    SET status=$2, locked_at=NULL, locked_by=NULL,
        last_error=$3,
        available_at=CASE WHEN $2='pending' THEN now()+($4::bigint * interval '1 millisecond') ELSE available_at END,
        updated_at=now()
    WHERE id=$1`, [ job.id, nextStatus, message, delay ]);
  await pool.query(`
    UPDATE evidence_preview_assets
    SET status=$2, error_message=$3, updated_at=now()
    WHERE blob_id=$1`, [ job.blob_id, nextStatus === 'failed' ? 'failed' : 'pending', message ]);
  console.error(`[preview] blob=${job.blob_id} status=${nextStatus}: ${message}`);
}

async function convertToPdf(file, workDir) {
  const extension = extensionOf(file.original_filename) || '.bin';
  const inputPath = path.join(workDir, `source${extension}`);
  const outputDir = path.join(workDir, 'output');
  await fsp.mkdir(outputDir, { recursive: true });
  const storage = await getStorage();
  const stream = await storage.createReadStream(file.storage_key);
  await pipeline(stream, fs.createWriteStream(inputPath, { mode: 0o600 }));
  const args = [
    '--headless', '--nologo', '--nodefault', '--nofirststartwizard',
    '--norestore', '--nolockcheck', '--convert-to', 'pdf',
    '--outdir', outputDir, inputPath,
  ];
  await new Promise((resolve, reject) => {
    const child = spawn(libreOfficeBin, args, {
      stdio: [ 'ignore', 'pipe', 'pipe' ],
      env: {
        ...process.env,
        HOME: workDir,
        XDG_CACHE_HOME: path.join(workDir, 'cache'),
        XDG_CONFIG_HOME: path.join(workDir, 'config'),
      },
    });
    let stderr = '';
    let stdout = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`LibreOffice 转换超时（>${timeoutMs} ms）`));
    }, timeoutMs);
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) reject(new Error(`LibreOffice 退出码 ${code}: ${stderr || stdout}`));
      else resolve();
    });
  });
  const files = await fsp.readdir(outputDir);
  const pdfName = files.find(name => path.extname(name).toLowerCase() === '.pdf');
  if (!pdfName) throw new Error('LibreOffice 未生成 PDF 文件');
  return path.join(outputDir, pdfName);
}

async function sha256File(filename) {
  const hash = crypto.createHash('sha256');
  const stream = fs.createReadStream(filename);
  for await (const chunk of stream) hash.update(chunk);
  return hash.digest('hex');
}

async function completeJob(task, pdfPath) {
  const storage = await getStorage();
  const sizeBytes = (await fsp.stat(pdfPath)).size;
  const sha256 = await sha256File(pdfPath);
  const key = `evidence-previews/sha256/${task.file.sha256.slice(0, 2)}/${task.file.sha256}.pdf`;
  await storage.putFile(key, pdfPath, {
    sizeBytes,
    payloadHash: sha256,
    contentType: 'application/pdf',
    timeoutMs: Math.max(timeoutMs, 120000),
  });
  const actual = await storage.hash(key);
  if (actual !== sha256) throw new Error('预览 PDF 回读哈希不一致');
  const updated = await pool.query(`
    UPDATE evidence_preview_assets
    SET status='ready', preview_storage_driver=$2, preview_storage_bucket=$3,
        preview_storage_key=$4, preview_content_type='application/pdf',
        preview_size_bytes=$5, preview_sha256=$6, error_message=NULL,
        generated_at=now(), updated_at=now()
    WHERE blob_id=$1
    RETURNING blob_id`, [
    task.file.id, storage.driver, storage.bucket || null, key, sizeBytes, sha256,
  ]);
  if (!updated.rowCount) {
    await storage.remove(key).catch(() => {});
    throw new Error('预览任务已取消');
  }
  await pool.query(`
    UPDATE evidence_preview_jobs
    SET status='failed', locked_at=NULL, locked_by=NULL, last_error=NULL, updated_at=now()
    WHERE id=$1 AND status='processing'`, [ task.job.id ]);
}

async function processJob(task) {
  if (!officeExtensions.has(extensionOf(task.file.original_filename))) {
    throw new Error('仅支持 Office 文件转换预览');
  }
  if (Number(task.file.size_bytes) > convertMaxBytes) {
    throw new Error(`Office 文件超过 ${Math.round(convertMaxBytes / 1024 / 1024)} MB 转换预览上限`);
  }
  const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'evidence-preview-'));
  try {
    const pdfPath = await convertToPdf(task.file, workDir);
    await completeJob(task, pdfPath);
    console.log(`[preview] completed blob=${task.file.id} file=${task.file.original_filename}`);
  } finally {
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function run() {
  console.log(`[preview] worker=${workerId} poll=${pollMs}ms maxAttempts=${maxAttempts}`);
  while (!stopping) {
    try {
      await resetStaleJobs();
      const task = await claimJob();
      if (!task) {
        await sleep(pollMs);
        continue;
      }
      try {
        await processJob(task);
      } catch (error) {
        await failJob(task.job, error);
      }
    } catch (error) {
      console.error(`[preview] worker loop: ${errorMessage(error)}`);
      await sleep(pollMs);
    }
  }
  await pool.end();
}

process.on('SIGTERM', () => { stopping = true; });
process.on('SIGINT', () => { stopping = true; });

run().catch(error => {
  console.error(error.stack || errorMessage(error));
  process.exitCode = 1;
});
