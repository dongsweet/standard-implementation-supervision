'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

function normalizeStorageKey(key) {
  const value = String(key || '').trim();
  if (!value || value.includes('\0') || value.includes('\\') || value.startsWith('/')) {
    throw new Error('无效的存储对象键');
  }
  const segments = value.split('/');
  if (segments.some(segment => !segment || segment === '.' || segment === '..' || !/^[A-Za-z0-9._-]+$/.test(segment))) {
    throw new Error('无效的存储对象键');
  }
  return segments.join('/');
}

class LocalStorageProvider {
  constructor(root) {
    this.root = path.resolve(root);
    this.driver = 'local';
  }

  resolveKey(key) {
    const normalized = normalizeStorageKey(key);
    const target = path.resolve(this.root, ...normalized.split('/'));
    const rootPrefix = this.root.endsWith(path.sep) ? this.root : this.root + path.sep;
    if (!target.startsWith(rootPrefix)) throw new Error('存储对象路径越界');
    return target;
  }

  async put(key, data) {
    const target = this.resolveKey(key);
    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
    await fs.mkdir(path.dirname(target), { recursive: true });
    const temporary = `${target}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
    try {
      await fs.writeFile(temporary, buffer, { mode: 0o600, flag: 'wx' });
      await fs.rename(temporary, target);
    } catch (error) {
      await fs.rm(temporary, { force: true }).catch(() => {});
      throw error;
    }
    return { key: normalizeStorageKey(key), sizeBytes: buffer.length, driver: this.driver };
  }

  async get(key) {
    return fs.readFile(this.resolveKey(key));
  }

  async head(key) {
    const stat = await fs.stat(this.resolveKey(key));
    return { key: normalizeStorageKey(key), sizeBytes: stat.size, driver: this.driver };
  }

  async remove(key) {
    await fs.rm(this.resolveKey(key), { force: true });
  }

  async createUploadUrl() {
    throw new Error('local provider 不支持直传地址');
  }

  async createDownloadUrl() {
    throw new Error('local provider 不支持签名下载地址');
  }

  async copy(sourceKey, targetKey) {
    const data = await this.get(sourceKey);
    return this.put(targetKey, data);
  }
}

function createStorageProvider(config = {}) {
  if ((config.driver || 'local') !== 'local') throw new Error(`暂不支持的存储驱动: ${config.driver}`);
  return new LocalStorageProvider(config.localRoot || path.join(process.cwd(), 'storage'));
}

module.exports = {
  LocalStorageProvider,
  createStorageProvider,
  normalizeStorageKey,
};
