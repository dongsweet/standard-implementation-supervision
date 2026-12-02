'use strict';

const { decryptSecret } = require('./secretBox');

const STORAGE_SETTING_KEYS = Object.freeze({
  driver: 'storage_driver',
  endpoint: 'storage_s3_endpoint',
  bucket: 'storage_s3_bucket',
  region: 'storage_s3_region',
  accessKeyId: 'storage_s3_access_key_id',
  secretAccessKey: 'storage_s3_secret_access_key',
  prefix: 'storage_s3_prefix',
  timeoutMs: 'storage_s3_timeout_ms',
});

function storageConfigFromRows(rows, { fallback = {}, encryptionKey = '' } = {}) {
  const values = rows instanceof Map ? rows : new Map(
    Array.from(rows || []).map(row => [ row.key, row.value ]),
  );
  const get = (key, defaultValue = '') => {
    const value = values.get(key);
    return value === undefined || value === null ? String(defaultValue) : String(value);
  };
  const driver = get(STORAGE_SETTING_KEYS.driver, fallback.driver || 'local').trim().toLowerCase();
  if (![ 'local', 's3' ].includes(driver)) throw new Error(`无效的存储驱动：${driver}`);
  if (driver === 'local') {
    return {
      driver,
      localRoot: fallback.localRoot || '/app/storage',
    };
  }
  const encryptedSecret = get(STORAGE_SETTING_KEYS.secretAccessKey);
  let secretAccessKey = '';
  if (encryptedSecret) {
    try {
      secretAccessKey = decryptSecret(encryptedSecret, encryptionKey);
    } catch {
      throw new Error('对象存储密钥无法解密，请重新保存存储配置');
    }
  }
  const timeoutMs = Number(get(STORAGE_SETTING_KEYS.timeoutMs, fallback.timeoutMs || 15000));
  const config = {
    driver,
    localRoot: fallback.localRoot || '/app/storage',
    endpoint: get(STORAGE_SETTING_KEYS.endpoint, fallback.endpoint || '').trim(),
    bucket: get(STORAGE_SETTING_KEYS.bucket, fallback.bucket || '').trim(),
    region: get(STORAGE_SETTING_KEYS.region, fallback.region || 'us-east-1').trim(),
    accessKeyId: get(STORAGE_SETTING_KEYS.accessKeyId, fallback.accessKeyId || '').trim(),
    secretAccessKey,
    prefix: get(STORAGE_SETTING_KEYS.prefix, fallback.prefix || '').trim(),
    timeoutMs: Number.isFinite(timeoutMs) ? timeoutMs : 15000,
  };
  if (!config.endpoint || !config.bucket || !config.accessKeyId || !config.secretAccessKey) {
    throw new Error('对象存储配置不完整，请先在系统配置中保存并测试连接');
  }
  return config;
}

module.exports = {
  STORAGE_SETTING_KEYS,
  storageConfigFromRows,
};
