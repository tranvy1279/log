'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { createAppServer, resolvePublicPath } = require('../server');

async function startTestServer(options) {
  const server = createAppServer(options);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    server,
    port,
    baseUrl: `http://127.0.0.1:${port}`,
  };
}

async function closeTestServer(server) {
  if (typeof server.closeAllConnections === 'function') {
    server.closeAllConnections();
  }
  await new Promise((resolve) => server.close(resolve));
}

function rawHttpGetStatus(port, rawPath) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: rawPath }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
  });
}

test('serves static assets and rejects directory traversal', async () => {
  assert.equal(resolvePublicPath('/../package.json'), null);
  assert.equal(resolvePublicPath('/%2e%2e/server.js'), null);

  const { server, port, baseUrl } = await startTestServer();
  try {
    const home = await fetch(`${baseUrl}/`);
    assert.equal(home.status, 200);
    const html = await home.text();
    assert.match(html, /Ping Log Checker/);

    const traversalStatus = await rawHttpGetStatus(port, '/%2e%2e/package.json');
    assert.equal(traversalStatus, 403);

    const missing = await fetch(`${baseUrl}/package.json`);
    assert.equal(missing.status, 404);

    const meta = await (await fetch(`${baseUrl}/api/initial-log`)).json();
    assert.equal(meta.available, false);
  } finally {
    await closeTestServer(server);
  }
});

test('serves preloaded CLI log file via initial-log endpoints', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'log-checker-'));
  const tmpFile = path.join(tmpDir, 'sample.txt');
  const sampleContent =
    '18-Dec-26 14:51:46.77 - Reply from 192.168.1.1: bytes=32 time=5ms TTL=64\r\n';
  fs.writeFileSync(tmpFile, sampleContent, 'utf8');

  const { server, baseUrl } = await startTestServer({ initialLogPath: tmpFile });
  try {
    const meta = await (await fetch(`${baseUrl}/api/initial-log`)).json();
    assert.equal(meta.available, true);
    assert.equal(meta.fileName, 'sample.txt');

    const contentRes = await fetch(`${baseUrl}/api/initial-log/content`);
    assert.equal(contentRes.status, 200);
    const text = await contentRes.text();
    assert.equal(text, sampleContent);
  } finally {
    await closeTestServer(server);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
