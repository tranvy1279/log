'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const EXE_PATH = path.resolve(__dirname, '..', 'LogChecker.exe');

function launchExe(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(EXE_PATH, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill();
        reject(new Error(`Timed out waiting for exe startup. stdout=${stdout} stderr=${stderr}`));
      }
    }, 10000);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      const match = /listening on (http:\/\/127\.0\.0\.1:\d+\/)/.exec(stdout);
      if (match && !settled) {
        settled = true;
        clearTimeout(timeout);
        resolve({ child, baseUrl: match[1].replace(/\/$/, '') });
      }
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });

    child.on('exit', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        reject(new Error(`Exe exited early with code ${code}. stdout=${stdout} stderr=${stderr}`));
      }
    });
  });
}

const exeTest =
  process.platform === 'win32' && fs.existsSync(EXE_PATH) ? test : test.skip;

// The bundled .exe is a Windows binary; skip (do not fail) elsewhere.
exeTest('LogChecker.exe serves embedded assets, initial log, and shuts down cleanly', async () => {
  assert.equal(fs.existsSync(EXE_PATH), true, 'LogChecker.exe should exist (run npm run build:exe first)');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'log-exe-test-'));
  const tmpFile = path.join(tmpDir, 'app.log');
  const sample = '2026-12-18 14:51:46,120 INFO [main] com.example.App - service started\r\n2026-12-18 14:51:47,200 ERROR [main] com.example.App - database timeout\r\n';
  fs.writeFileSync(tmpFile, sample, 'utf8');

  const { child, baseUrl } = await launchExe(['--no-browser', '--port', '0', tmpFile]);
  try {
    const assetPaths = [
      '/',
      '/styles.css',
      '/parser.js',
      '/analytics.js',
      '/chart.js',
      '/app.js',
      '/favicon.ico',
    ];
    for (const p of assetPaths) {
      const res = await fetch(`${baseUrl}${p}`);
      assert.equal(res.status, 200, `Expected 200 for ${p}`);
      await res.arrayBuffer();
    }

    const health = await (await fetch(`${baseUrl}/api/health`)).json();
    assert.deepEqual(health, { ok: true, mode: 'exe', hasInitialLog: true });

    const meta = await (await fetch(`${baseUrl}/api/initial-log`)).json();
    assert.equal(meta.available, true);
    assert.equal(meta.fileName, 'router.txt');

    const content = await (await fetch(`${baseUrl}/api/initial-log/content`)).text();
    assert.equal(content, sample);

    const missing = await fetch(`${baseUrl}/does-not-exist`);
    assert.equal(missing.status, 404);

    // Verify clean exit via /api/shutdown
    const exitPromise = new Promise((resolve) => child.once('exit', resolve));
    const shutdownRes = await fetch(`${baseUrl}/api/shutdown`);
    assert.equal(shutdownRes.status, 200);
    const code = await exitPromise;
    assert.equal(code, 0);
  } finally {
    if (child.exitCode === null) {
      child.kill();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

exeTest('LogChecker.exe auto-exits cleanly after keepalive client disconnects', async () => {
  const { child, baseUrl } = await launchExe(['--no-browser', '--port', '0']);
  const controller = new AbortController();
  try {
    const res = await fetch(`${baseUrl}/api/keepalive`, { signal: controller.signal });
    assert.equal(res.status, 200);
    const reader = res.body.getReader();
    await reader.read();

    const exitPromise = new Promise((resolve) => child.once('exit', resolve));
    controller.abort();
    const code = await Promise.race([
      exitPromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error('Did not auto-exit after keepalive disconnect')), 8000)),
    ]);
    assert.equal(code, 0);
  } finally {
    controller.abort();
    if (child.exitCode === null) {
      child.kill();
    }
  }
});
