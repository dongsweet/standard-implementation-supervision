'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { S3StorageProvider } = require('../app/lib/storage');

function provider(overrides = {}) {
  return new S3StorageProvider({
    endpoint: 'http://127.0.0.1:9000',
    bucket: 'standard-supervision',
    region: 'us-east-1',
    accessKeyId: 'minioadmin',
    secretAccessKey: 'minio-secret',
    prefix: 'evidence-root',
    timeoutMs: 3000,
    ...overrides,
  });
}

test('MinIO provider signs path-style PUT requests and uses the configured prefix', async () => {
  const originalFetch = global.fetch;
  let captured;
  global.fetch = async (url, options) => {
    captured = { url: String(url), options };
    return new Response('', { status: 200 });
  };
  try {
    const storage = provider();
    const result = await storage.put('evidence-blobs/sha256/ab/file.pdf', Buffer.from('policy'));
    assert.equal(result.driver, 's3');
    assert.equal(captured.url, 'http://127.0.0.1:9000/standard-supervision/evidence-root/evidence-blobs/sha256/ab/file.pdf');
    assert.equal(captured.options.method, 'PUT');
    assert.match(captured.options.headers.authorization, /^AWS4-HMAC-SHA256 Credential=minioadmin\//);
    assert.match(captured.options.headers.authorization, /SignedHeaders=host;x-amz-content-sha256;x-amz-date/);
    assert.match(captured.options.headers['x-amz-content-sha256'], /^[a-f0-9]{64}$/);
  } finally {
    global.fetch = originalFetch;
  }
});

test('MinIO provider reads objects and exposes bounded presigned URLs', async () => {
  const originalFetch = global.fetch;
  let captured;
  global.fetch = async (url, options) => {
    captured = { url: String(url), options };
    return new Response(Buffer.from('evidence'), {
      status: 200,
      headers: { 'content-length': '8' },
    });
  };
  try {
    const storage = provider();
    assert.equal((await storage.get('folder/proof.txt')).toString(), 'evidence');
    const upload = new URL(storage.createUploadUrl('folder/proof.txt', 120));
    assert.equal(upload.pathname, '/standard-supervision/evidence-root/folder/proof.txt');
    assert.equal(upload.searchParams.get('X-Amz-Algorithm'), 'AWS4-HMAC-SHA256');
    assert.equal(upload.searchParams.get('X-Amz-Expires'), '120');
    assert.match(upload.searchParams.get('X-Amz-Signature'), /^[a-f0-9]{64}$/);
    assert.equal(captured.options.method, 'GET');
  } finally {
    global.fetch = originalFetch;
  }
});

test('MinIO health check verifies bucket and temporary object read/write access', async () => {
  const originalFetch = global.fetch;
  const methods = [];
  global.fetch = async (url, options) => {
    methods.push(options.method);
    return new Response(options.method === 'GET' ? 'ok' : '', { status: 200 });
  };
  try {
    const result = await provider().health();
    assert.equal(result.ok, true);
    assert.deepEqual(methods, [ 'HEAD', 'PUT', 'GET', 'DELETE' ]);
  } finally {
    global.fetch = originalFetch;
  }
});

test('MinIO provider surfaces bucket and authorization errors without leaking secrets', async () => {
  const originalFetch = global.fetch;
  global.fetch = async () => new Response(
    '<Error><Code>AccessDenied</Code><Message>Access Denied.</Message></Error>',
    { status: 403 }
  );
  try {
    await assert.rejects(() => provider().health(), error => {
      assert.match(error.message, /403.*Access Denied/);
      assert.doesNotMatch(error.message, /minio-secret/);
      return true;
    });
  } finally {
    global.fetch = originalFetch;
  }
});

test('MinIO provider validates endpoint, keys, and object keys', async () => {
  assert.throws(() => provider({ endpoint: 'ftp://minio' }), /http 或 https/);
  assert.throws(() => provider({ accessKeyId: '' }), /访问密钥/);
  const storage = provider();
  await assert.rejects(() => storage.get('../../secret'), /无效/);
});
