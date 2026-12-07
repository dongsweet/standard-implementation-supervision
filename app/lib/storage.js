'use strict';

const crypto = require('node:crypto');
const nativeFs = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Readable } = require('node:stream');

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

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function hmac(key, value, encoding) {
  return crypto.createHmac('sha256', key).update(value).digest(encoding);
}

function encodePathSegment(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, character =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
}

function canonicalQuery(parameters) {
  return Object.entries(parameters)
    .sort(([ left ], [ right ]) => left < right ? -1 : left > right ? 1 : 0)
    .map(([ key, value ]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('&');
}

function amzDate(date = new Date()) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

class S3StorageProvider {
  constructor(config = {}) {
    if (!config.endpoint) throw new Error('S3/MinIO 地址未配置');
    if (!config.bucket) throw new Error('S3/MinIO Bucket 未配置');
    if (!config.accessKeyId || !config.secretAccessKey) throw new Error('S3/MinIO 访问密钥未配置');
    let endpoint;
    try {
      endpoint = new URL(config.endpoint);
    } catch {
      throw new Error('S3/MinIO 地址格式无效');
    }
    if (![ 'http:', 'https:' ].includes(endpoint.protocol)) throw new Error('S3/MinIO 地址必须使用 http 或 https');
    if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
      throw new Error('S3/MinIO 地址不能包含账号、密码或查询参数');
    }
    this.driver = 's3';
    this.endpoint = endpoint.origin;
    this.basePath = endpoint.pathname.replace(/\/+$/, '');
    this.bucket = normalizeStorageKey(config.bucket);
    this.region = String(config.region || 'us-east-1').trim();
    this.accessKeyId = String(config.accessKeyId);
    this.secretAccessKey = String(config.secretAccessKey);
    this.prefix = String(config.prefix || '').replace(/^\/+|\/+$/g, '');
    if (this.prefix) normalizeStorageKey(this.prefix);
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(this.bucket)) throw new Error('S3/MinIO Bucket 名称无效');
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(this.region)) throw new Error('S3/MinIO 区域名称无效');
    this.timeoutMs = Math.max(1000, Math.min(Number(config.timeoutMs) || 15000, 60000));
  }

  physicalKey(key) {
    const normalized = normalizeStorageKey(key);
    return this.prefix ? `${this.prefix}/${normalized}` : normalized;
  }

  objectPath(key) {
    const physicalKey = this.physicalKey(key);
    const bucketPath = `/${encodePathSegment(this.bucket)}`;
    const objectPath = physicalKey.split('/').map(encodePathSegment).join('/');
    return `${this.basePath}${bucketPath}/${objectPath}`;
  }

  bucketPath() {
    return `${this.basePath}/${encodePathSegment(this.bucket)}/`;
  }

  signingKey(dateStamp) {
    const dateKey = hmac(`AWS4${this.secretAccessKey}`, dateStamp);
    const regionKey = hmac(dateKey, this.region);
    const serviceKey = hmac(regionKey, 's3');
    return hmac(serviceKey, 'aws4_request');
  }

  authorization({ method, canonicalPath, query = {}, headers, payloadHash, timestamp }) {
    const dateStamp = timestamp.slice(0, 8);
    const scope = `${dateStamp}/${this.region}/s3/aws4_request`;
    const normalizedHeaders = Object.fromEntries(Object.entries(headers)
      .map(([ key, value ]) => [ key.toLowerCase(), String(value).trim() ]));
    const signedHeaderNames = Object.keys(normalizedHeaders).sort();
    const canonicalHeaders = signedHeaderNames.map(name => `${name}:${normalizedHeaders[name]}\n`).join('');
    const signedHeaders = signedHeaderNames.join(';');
    const canonicalRequest = [
      method,
      canonicalPath,
      canonicalQuery(query),
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n');
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      timestamp,
      scope,
      sha256Hex(canonicalRequest),
    ].join('\n');
    const signature = hmac(this.signingKey(dateStamp), stringToSign, 'hex');
    return `AWS4-HMAC-SHA256 Credential=${this.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  }

  async signedFetch({
    method = 'GET',
    key = null,
    bucket = false,
    body = null,
    query = {},
    timeoutMs = null,
    payloadHash: suppliedPayloadHash = null,
    extraHeaders = {},
  }) {
    const timestamp = amzDate();
    const payloadHash = suppliedPayloadHash || sha256Hex(body || '');
    const canonicalPath = bucket ? this.bucketPath() : this.objectPath(key);
    const headers = Object.fromEntries(Object.entries(extraHeaders)
      .map(([ name, value ]) => [ name.toLowerCase(), String(value) ]));
    Object.assign(headers, {
      host: new URL(this.endpoint).host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': timestamp,
    });
    headers.authorization = this.authorization({
      method, canonicalPath, query, headers, payloadHash, timestamp,
    });
    const requestUrl = new URL(`${this.endpoint}${canonicalPath}`);
    requestUrl.search = canonicalQuery(query);
    const timeout = Number(timeoutMs) || this.timeoutMs;
    const controller = new AbortController();
    let timer = null;
    let response;
    try {
      response = await Promise.race([
        fetch(requestUrl, {
          method,
          headers,
          body: body || undefined,
          duplex: body && typeof body.pipe === 'function' ? 'half' : undefined,
          signal: controller.signal,
        }),
        new Promise((resolve, reject) => {
          timer = setTimeout(() => {
            const error = new Error(`请求超过${timeout}毫秒`);
            error.name = 'TimeoutError';
            controller.abort();
            reject(error);
          }, timeout);
        }),
      ]);
    } catch (error) {
      throw new Error(`无法连接对象存储：${error.message}`);
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      const message = text.match(/<Message>([^<]+)<\/Message>/i)?.[1] || text.slice(0, 300) || response.statusText;
      throw new Error(`对象存储请求失败（${response.status}）：${message}`);
    }
    return response;
  }

  async put(key, data) {
    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
    await this.signedFetch({ method: 'PUT', key, body: buffer });
    return { key: normalizeStorageKey(key), sizeBytes: buffer.length, driver: this.driver };
  }

  async putFile(key, filename, {
    sizeBytes,
    payloadHash,
    contentType = 'application/octet-stream',
    timeoutMs = null,
  } = {}) {
    const size = Number(sizeBytes);
    const hash = String(payloadHash || '').toLowerCase();
    if (!Number.isSafeInteger(size) || size < 0) throw new Error('文件大小无效');
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('文件 SHA-256 无效');
    const stream = nativeFs.createReadStream(filename);
    try {
      await this.signedFetch({
        method: 'PUT',
        key,
        body: stream,
        payloadHash: hash,
        timeoutMs,
        extraHeaders: {
          'content-length': size,
          'content-type': contentType,
        },
      });
    } finally {
      stream.destroy();
    }
    return { key: normalizeStorageKey(key), sizeBytes: size, driver: this.driver };
  }

  async hash(key, timeoutMs = null) {
    const response = await this.signedFetch({ method: 'GET', key, timeoutMs });
    const hash = crypto.createHash('sha256');
    if (!response.body) return hash.digest('hex');
    for await (const chunk of response.body) hash.update(Buffer.from(chunk));
    return hash.digest('hex');
  }

  async get(key) {
    const response = await this.signedFetch({ method: 'GET', key });
    return Buffer.from(await response.arrayBuffer());
  }

  async createReadStream(key, { start = null, end = null } = {}) {
    const extraHeaders = Number.isSafeInteger(start) && start >= 0
      ? { range: `bytes=${start}-${Number.isSafeInteger(end) ? end : ''}` }
      : {};
    const response = await this.signedFetch({ method: 'GET', key, extraHeaders });
    return response.body ? Readable.fromWeb(response.body) : Readable.from([]);
  }

  async head(key, timeoutMs = null) {
    const response = await this.signedFetch({ method: 'HEAD', key, timeoutMs });
    return {
      key: normalizeStorageKey(key),
      sizeBytes: Number(response.headers.get('content-length') || 0),
      driver: this.driver,
    };
  }

  async remove(key) {
    await this.signedFetch({ method: 'DELETE', key });
  }

  async copy(sourceKey, targetKey) {
    const data = await this.get(sourceKey);
    return this.put(targetKey, data);
  }

  createUploadUrl(key, expiresSeconds = 900) {
    return this.presignedUrl('PUT', key, expiresSeconds);
  }

  createDownloadUrl(key, expiresSeconds = 900) {
    return this.presignedUrl('GET', key, expiresSeconds);
  }

  presignedUrl(method, key, expiresSeconds = 900) {
    const timestamp = amzDate();
    const dateStamp = timestamp.slice(0, 8);
    const scope = `${dateStamp}/${this.region}/s3/aws4_request`;
    const expires = Math.max(1, Math.min(Number(expiresSeconds) || 900, 604800));
    const canonicalPath = this.objectPath(key);
    const query = {
      'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
      'X-Amz-Credential': `${this.accessKeyId}/${scope}`,
      'X-Amz-Date': timestamp,
      'X-Amz-Expires': String(expires),
      'X-Amz-SignedHeaders': 'host',
    };
    const canonicalRequest = [
      method,
      canonicalPath,
      canonicalQuery(query),
      `host:${new URL(this.endpoint).host}\n`,
      'host',
      'UNSIGNED-PAYLOAD',
    ].join('\n');
    const stringToSign = [
      'AWS4-HMAC-SHA256', timestamp, scope, sha256Hex(canonicalRequest),
    ].join('\n');
    query['X-Amz-Signature'] = hmac(this.signingKey(dateStamp), stringToSign, 'hex');
    const url = new URL(`${this.endpoint}${canonicalPath}`);
    url.search = canonicalQuery(query);
    return url.toString();
  }

  async health() {
    await this.signedFetch({ method: 'HEAD', bucket: true });
    const key = `.healthchecks/${crypto.randomUUID()}.txt`;
    try {
      await this.put(key, Buffer.from('ok'));
      const data = await this.get(key);
      if (data.toString() !== 'ok') throw new Error('对象存储读写校验失败');
    } finally {
      await this.remove(key).catch(() => {});
    }
    return { ok: true, driver: this.driver, bucket: this.bucket, endpoint: this.endpoint };
  }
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

  async putFile(key, filename, { sizeBytes } = {}) {
    const target = this.resolveKey(key);
    const expectedSize = Number(sizeBytes);
    await fs.mkdir(path.dirname(target), { recursive: true });
    const temporary = `${target}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
    try {
      await fs.copyFile(filename, temporary, nativeFs.constants.COPYFILE_EXCL);
      await fs.chmod(temporary, 0o600);
      const stat = await fs.stat(temporary);
      if (!stat.isFile() || (Number.isFinite(expectedSize) && stat.size !== expectedSize)) {
        throw new Error('本地预览文件大小不一致');
      }
      await fs.rename(temporary, target);
      return { key: normalizeStorageKey(key), sizeBytes: stat.size, driver: this.driver };
    } catch (error) {
      await fs.rm(temporary, { force: true }).catch(() => {});
      throw error;
    }
  }

  async get(key) {
    return fs.readFile(this.resolveKey(key));
  }

  async createReadStream(key, { start = null, end = null } = {}) {
    return nativeFs.createReadStream(this.resolveKey(key), {
      ...(Number.isSafeInteger(start) ? { start } : {}),
      ...(Number.isSafeInteger(end) ? { end } : {}),
    });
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

  async health() {
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    await fs.access(this.root, fs.constants.R_OK | fs.constants.W_OK);
    return { ok: true, driver: this.driver, root: this.root };
  }
}

function createStorageProvider(config = {}) {
  const driver = String(config.driver || 'local').toLowerCase();
  if (driver === 'local') return new LocalStorageProvider(config.localRoot || path.join(process.cwd(), 'storage'));
  if (driver === 's3') return new S3StorageProvider(config);
  throw new Error(`暂不支持的存储驱动: ${config.driver}`);
}

module.exports = {
  LocalStorageProvider,
  S3StorageProvider,
  createStorageProvider,
  normalizeStorageKey,
  sha256Hex,
};
