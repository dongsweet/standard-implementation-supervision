'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { storageConfigFromRows } = require('../app/lib/storageConfig');
const { encryptSecret } = require('../app/lib/secretBox');
let StorageServiceModule;
try {
  StorageServiceModule = require('../app/service/storage');
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND') throw error;
}

const StorageService = StorageServiceModule;
const KEYS = StorageServiceModule?.KEYS || {
  driver: 'storage_driver',
  s3Endpoint: 'storage_s3_endpoint',
  s3Bucket: 'storage_s3_bucket',
  s3Region: 'storage_s3_region',
  s3AccessKeyId: 'storage_s3_access_key_id',
  s3SecretAccessKey: 'storage_s3_secret_access_key',
};

function createService(rows = new Map(), config = {}) {
  const service = Object.create(StorageService.prototype);
  let saved;
  Object.defineProperties(service, {
    repository: {
      value: {
        async getMany() { return rows; },
        async setMany(entries) { saved = entries; },
      },
    },
    config: {
      value: {
        keys: 'test-signing-key',
        storage: {
          driver: 'local',
          localRoot: 'D:\\storage',
          s3Endpoint: '',
          s3Bucket: '',
          s3Region: 'us-east-1',
          s3AccessKeyId: '',
        },
        ...config,
      },
    },
    ctx: {
      value: {
        throw(status, message) { throw Object.assign(new Error(message), { status }); },
      },
    },
  });
  return { service, saved: () => saved };
}

test('standalone batch tools load and decrypt the active system storage configuration', () => {
  const secret = encryptSecret('test-secret', 'test-signing-key');
  const config = storageConfigFromRows([
    { key: 'storage_driver', value: 's3' },
    { key: 'storage_s3_endpoint', value: 'http://172.20.38.74:9000' },
    { key: 'storage_s3_bucket', value: 'standard-supervision-test' },
    { key: 'storage_s3_region', value: 'us-east-1' },
    { key: 'storage_s3_access_key_id', value: 'svc-standard-test' },
    { key: 'storage_s3_secret_access_key', value: secret },
    { key: 'storage_s3_prefix', value: 'sis' },
    { key: 'storage_s3_timeout_ms', value: '15000' },
  ], {
    fallback: { localRoot: '/app/storage' },
    encryptionKey: 'test-signing-key',
  });
  assert.equal(config.driver, 's3');
  assert.equal(config.endpoint, 'http://172.20.38.74:9000');
  assert.equal(config.bucket, 'standard-supervision-test');
  assert.equal(config.accessKeyId, 'svc-standard-test');
  assert.equal(config.secretAccessKey, 'test-secret');
  assert.equal(config.prefix, 'sis');
});

test('standalone batch tools fail clearly when object storage settings are incomplete', () => {
  assert.throws(() => storageConfigFromRows([
    { key: 'storage_driver', value: 's3' },
    { key: 'storage_s3_endpoint', value: 'http://172.20.38.74:9000' },
  ], { encryptionKey: 'test-signing-key' }), /对象存储配置不完整/);
});

test('loads encrypted MinIO credentials and public settings never expose the secret', { skip: !StorageService }, async () => {
  const rows = new Map([
    [ KEYS.driver, { value: 's3' } ],
    [ KEYS.s3Endpoint, { value: 'http://127.0.0.1:9000' } ],
    [ KEYS.s3Bucket, { value: 'evidence' } ],
    [ KEYS.s3AccessKeyId, { value: 'minioadmin' } ],
    [ KEYS.s3SecretAccessKey, { value: encryptSecret('minio-secret', 'test-signing-key') } ],
  ]);
  const { service } = createService(rows);
  const config = await service.getConfig({ includeSecret: true });
  assert.equal(config.driver, 's3');
  assert.equal(config.secretAccessKey, 'minio-secret');
  const publicSettings = await service.getPublicSettings();
  assert.equal(publicSettings.secretConfigured, true);
  assert.equal(JSON.stringify(publicSettings).includes('minio-secret'), false);
});

test('tests MinIO connection with an unsaved replacement secret', { skip: !StorageService }, async () => {
  const rows = new Map();
  const { service } = createService(rows);
  service.getConfig = async ({ includeSecret, overrides }) => {
    assert.equal(includeSecret, true);
    assert.equal(overrides.s3SecretAccessKey, 'new-secret');
    return {
      driver: 's3', endpoint: 'http://127.0.0.1:9000', bucket: 'evidence',
      region: 'us-east-1', accessKeyId: 'minioadmin', secretAccessKey: 'new-secret',
      prefix: 'standard', timeoutMs: 3000,
    };
  };
  const originalFetch = global.fetch;
  global.fetch = async (url, options) => new Response(
    options.method === 'GET' ? 'ok' : '',
    { status: 200 }
  );
  try {
    const result = await service.testConnection({
      driver: 's3', s3SecretAccessKey: 'new-secret', s3Endpoint: 'http://127.0.0.1:9000',
      s3Bucket: 'evidence', s3AccessKeyId: 'minioadmin',
    });
    assert.equal(result.ok, true);
    assert.equal(result.bucket, 'evidence');
  } finally {
    global.fetch = originalFetch;
  }
});

test('storage settings persist non-secret fields and encrypt a supplied secret', { skip: !StorageService }, async () => {
  const { service, saved } = createService();
  await service.saveSettings({
    driver: 's3',
    s3Endpoint: 'http://127.0.0.1:9000/',
    s3Bucket: 'evidence',
    s3Region: 'us-east-1',
    s3AccessKeyId: 'minioadmin',
    s3SecretAccessKey: 'minio-secret',
    s3Prefix: 'standard-implementation-supervision',
    s3TimeoutMs: '5000',
  }, 'user-1');
  const entries = saved();
  const secret = entries.find(entry => entry.key === KEYS.s3SecretAccessKey);
  assert.equal(secret.isSecret, true);
  assert.match(secret.value, /^v1:/);
  assert.equal(secret.value.includes('minio-secret'), false);
  assert.equal(entries.find(entry => entry.key === KEYS.driver).value, 's3');
});

test('settings page exposes MinIO fields, encrypted key behavior, and connection testing', () => {
  const view = fs.readFileSync(path.join(__dirname, '../app/view/settings/index.ejs'), 'utf8');
  const controller = fs.readFileSync(path.join(__dirname, '../app/controller/systemSetting.js'), 'utf8');
  const router = fs.readFileSync(path.join(__dirname, '../app/router.js'), 'utf8');
  assert.match(view, /id="storageDriver"/);
  assert.match(view, /MinIO \/ S3 兼容对象存储/);
  assert.match(view, /id="storageS3SecretAccessKey"/);
  assert.match(view, /id="testStorageButton"/);
  assert.match(view, /页面不会回显明文/);
  assert.match(view, /切换存储不会迁移已有文件/);
  assert.match(controller, /saveStorage/);
  assert.match(controller, /testStorage/);
  assert.match(router, /router\.post\('\/settings\/storage'/);
  assert.match(router, /router\.post\('\/settings\/storage\/test'/);
});

test('evidence and PDF import resolve the configured provider instead of fixed local storage', () => {
  const evidence = fs.readFileSync(path.join(__dirname, '../app/service/evidence.js'), 'utf8');
  const pdf = fs.readFileSync(path.join(__dirname, '../app/service/standardPdfImport.js'), 'utf8');
  assert.match(evidence, /this\.ctx\.service\.storage\.createProvider\(\)/);
  assert.match(evidence, /driver: evidence\.storage_driver/);
  assert.match(pdf, /this\.ctx\.service\.storage\.createProvider\(\)/);
  assert.match(pdf, /await storage\.get\(job\.storage_key\)/);
  assert.match(pdf, /os\.tmpdir\(\)/);
  assert.doesNotMatch(pdf, /path\.join\(this\.config\.storage\.localRoot/);
});
