'use strict';

const Service = require('egg').Service;
const SystemSettingRepository = require('../repository/systemSetting');
const { createStorageProvider, normalizeStorageKey } = require('../lib/storage');
const { decryptSecret, encryptSecret } = require('../lib/secretBox');

const KEYS = {
  driver: 'storage_driver',
  s3Endpoint: 'storage_s3_endpoint',
  s3Bucket: 'storage_s3_bucket',
  s3Region: 'storage_s3_region',
  s3AccessKeyId: 'storage_s3_access_key_id',
  s3SecretAccessKey: 'storage_s3_secret_access_key',
  s3Prefix: 'storage_s3_prefix',
  s3TimeoutMs: 'storage_s3_timeout_ms',
};

function normalizeEndpoint(value) {
  const endpoint = String(value || '').trim().replace(/\/+$/, '');
  if (!endpoint) return '';
  let parsed;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new Error('对象存储地址格式无效');
  }
  if (![ 'http:', 'https:' ].includes(parsed.protocol)) throw new Error('对象存储地址必须使用 http 或 https');
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('对象存储地址不能包含账号、密码、查询参数或锚点');
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, '');
}

class StorageService extends Service {
  get repository() {
    return new SystemSettingRepository(this.ctx.app.db);
  }

  async storedValues() {
    return this.repository.getMany(Object.values(KEYS));
  }

  decryptStoredSecret(rows) {
    const value = String(rows.get(KEYS.s3SecretAccessKey)?.value || '');
    if (!value) return '';
    if (!value.startsWith('v1:')) return '';
    try {
      return decryptSecret(value, this.config.keys);
    } catch {
      throw new Error('对象存储密钥无法解密，请重新填写');
    }
  }

  async getConfig({ includeSecret = false, overrides = {} } = {}) {
    const rows = await this.storedValues();
    const get = (key, fallback = '') => String(rows.get(key)?.value || fallback);
    const driver = String(overrides.driver || get(KEYS.driver, this.config.storage.driver || 'local')).trim();
    if (![ 'local', 's3' ].includes(driver)) throw new Error('无效的对象存储驱动');
    const suppliedSecret = String(overrides.s3SecretAccessKey || '');
    const clearSecret = overrides.clearS3SecretAccessKey === 'on' || overrides.clearS3SecretAccessKey === true;
    const secretAccessKey = driver !== 's3'
      ? ''
      : clearSecret ? suppliedSecret : (suppliedSecret || this.decryptStoredSecret(rows));
    const timeoutMs = Number(overrides.s3TimeoutMs || get(KEYS.s3TimeoutMs, '15000'));
    const config = {
      driver,
      localRoot: this.config.storage.localRoot,
      endpoint: normalizeEndpoint(overrides.s3Endpoint || get(KEYS.s3Endpoint, this.config.storage.s3Endpoint)),
      bucket: String(overrides.s3Bucket || get(KEYS.s3Bucket, this.config.storage.s3Bucket)).trim(),
      region: String(overrides.s3Region || get(KEYS.s3Region, this.config.storage.s3Region || 'us-east-1')).trim(),
      accessKeyId: String(overrides.s3AccessKeyId || get(KEYS.s3AccessKeyId, this.config.storage.s3AccessKeyId)).trim(),
      prefix: String(overrides.s3Prefix ?? get(KEYS.s3Prefix, 'standard-implementation-supervision')).trim(),
      timeoutMs: Number.isFinite(timeoutMs) ? timeoutMs : 15000,
    };
    if (includeSecret) config.secretAccessKey = secretAccessKey;
    return config;
  }

  async getPublicSettings() {
    const rows = await this.storedValues();
    const get = (key, fallback = '') => String(rows.get(key)?.value || fallback);
    const driver = get(KEYS.driver, this.config.storage.driver || 'local');
    return {
      driver: [ 'local', 's3' ].includes(driver) ? driver : 'local',
      s3Endpoint: get(KEYS.s3Endpoint, this.config.storage.s3Endpoint),
      s3Bucket: get(KEYS.s3Bucket, this.config.storage.s3Bucket),
      s3Region: get(KEYS.s3Region, this.config.storage.s3Region || 'us-east-1'),
      s3AccessKeyId: get(KEYS.s3AccessKeyId, this.config.storage.s3AccessKeyId),
      s3Prefix: get(KEYS.s3Prefix, 'standard-implementation-supervision'),
      s3TimeoutMs: Number(get(KEYS.s3TimeoutMs, '15000')) || 15000,
      secretConfigured: Boolean(rows.get(KEYS.s3SecretAccessKey)?.value),
      updatedAt: rows.get(KEYS.driver)?.updated_at || rows.get(KEYS.s3Endpoint)?.updated_at || null,
    };
  }

  async saveSettings(payload = {}, userId) {
    const driver = String(payload.driver || 'local');
    if (![ 'local', 's3' ].includes(driver)) this.ctx.throw(400, '请选择有效的存储方式');
    let endpoint = '';
    let bucket = '';
    let region = 'us-east-1';
    let accessKeyId = '';
    let prefix = 'standard-implementation-supervision';
    let timeoutMs = 15000;
    if (driver === 's3') {
      try {
        endpoint = normalizeEndpoint(payload.s3Endpoint);
        bucket = String(payload.s3Bucket || '').trim();
        region = String(payload.s3Region || 'us-east-1').trim();
        accessKeyId = String(payload.s3AccessKeyId || '').trim();
        prefix = String(payload.s3Prefix || '').trim();
        timeoutMs = Number(payload.s3TimeoutMs || 15000);
        if (!endpoint) throw new Error('请填写 MinIO/S3 地址');
        if (!/^[A-Za-z0-9._-]{1,100}$/.test(bucket)) throw new Error('Bucket 名称无效');
        if (!/^[A-Za-z0-9._-]{1,64}$/.test(region)) throw new Error('区域名称无效');
        if (!accessKeyId) throw new Error('请填写 Access Key ID');
        if (prefix) normalizeStorageKey(prefix);
        if (!Number.isFinite(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000) {
          throw new Error('连接超时必须在 1000 到 60000 毫秒之间');
        }
      } catch (error) {
        this.ctx.throw(400, error.message);
      }
      const existing = await this.storedValues();
      const suppliedSecret = String(payload.s3SecretAccessKey || '');
      const clearSecret = payload.clearS3SecretAccessKey === 'on' || payload.clearS3SecretAccessKey === true;
      if (!suppliedSecret && !existing.get(KEYS.s3SecretAccessKey)?.value && !clearSecret) {
        this.ctx.throw(400, '请填写 Secret Access Key');
      }
    }
    const entries = [
      { key: KEYS.driver, value: driver },
      { key: KEYS.s3Endpoint, value: endpoint },
      { key: KEYS.s3Bucket, value: bucket },
      { key: KEYS.s3Region, value: region },
      { key: KEYS.s3AccessKeyId, value: accessKeyId },
      { key: KEYS.s3Prefix, value: prefix },
      { key: KEYS.s3TimeoutMs, value: String(timeoutMs) },
    ];
    const suppliedSecret = String(payload.s3SecretAccessKey || '');
    const clearSecret = payload.clearS3SecretAccessKey === 'on' || payload.clearS3SecretAccessKey === true;
    if (clearSecret) entries.push({ key: KEYS.s3SecretAccessKey, value: '', isSecret: true });
    else if (suppliedSecret) entries.push({
      key: KEYS.s3SecretAccessKey,
      value: encryptSecret(suppliedSecret, this.config.keys),
      isSecret: true,
    });
    await this.repository.setMany(entries, userId);
  }

  async createProvider(overrides = {}, { includeSecret = true } = {}) {
    const config = await this.getConfig({ includeSecret, overrides });
    return createStorageProvider(config);
  }

  async testConnection(overrides = {}) {
    try {
      const config = await this.getConfig({ includeSecret: true, overrides });
      const provider = createStorageProvider(config);
      return await provider.health();
    } catch (error) {
      if (error.status) throw error;
      const wrapped = new Error(error.message);
      wrapped.status = 400;
      throw wrapped;
    }
  }
}

module.exports = StorageService;
module.exports.KEYS = KEYS;
