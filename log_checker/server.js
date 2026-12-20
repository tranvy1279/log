'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const PUBLIC_DIR = path.resolve(__dirname, 'public');

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
});

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function resolvePublicPath(urlPath) {
  const cleanUrl = (urlPath || '/').split('?')[0];
  const relPath = cleanUrl === '/' ? 'index.html' : decodeURIComponent(cleanUrl).replace(/^\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, relPath);
  if (resolved !== PUBLIC_DIR && !resolved.startsWith(PUBLIC_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

function resolveInitialLogPath(initialFileArg) {
  if (!initialFileArg) return null;
  const resolved = path.resolve(initialFileArg);
  try {
    const stat = fs.statSync(resolved);
    if (stat.isFile()) {
      return resolved;
    }
  } catch (_) {
    return null;
  }
  return null;
}

function createAppServer(options) {
  const opts = options || {};
  const initialLogPath = resolveInitialLogPath(opts.initialLogPath);

  return http.createServer((req, res) => {
    const reqUrl = req.url || '/';
    const pathname = reqUrl.split('?')[0];

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    if (pathname === '/api/health') {
      sendJson(res, 200, { ok: true, hasInitialLog: Boolean(initialLogPath) });
      return;
    }

    if (pathname === '/api/initial-log') {
      if (!initialLogPath) {
        sendJson(res, 200, { available: false });
        return;
      }
      fs.stat(initialLogPath, (err, stat) => {
        if (err || !stat.isFile()) {
          sendJson(res, 200, { available: false });
          return;
        }
        sendJson(res, 200, {
          available: true,
          fileName: path.basename(initialLogPath),
          sizeBytes: stat.size,
          mtimeMs: stat.mtimeMs,
        });
      });
      return;
    }

    if (pathname === '/api/initial-log/content') {
      if (!initialLogPath) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('No initial log configured');
        return;
      }
      fs.stat(initialLogPath, (err, stat) => {
        if (err || !stat.isFile()) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Initial log file not found');
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Length': stat.size,
          'Cache-Control': 'no-store',
        });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        const stream = fs.createReadStream(initialLogPath);
        stream.on('error', () => {
          if (!res.headersSent) {
            res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          }
          res.end('Error reading log file');
        });
        stream.pipe(res);
      });
      return;
    }

    let filePath = null;
    try {
      filePath = resolvePublicPath(pathname);
    } catch (_) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    if (!filePath) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    fs.stat(filePath, (err, stat) => {
      if (err || !stat.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      res.writeHead(200, {
        'Content-Type': contentType,
        'Content-Length': stat.size,
        'Cache-Control': 'no-cache',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(filePath).pipe(res);
    });
  });
}

function openBrowser(url) {
  if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}

function startServer(argv) {
  const args = argv.slice(2);
  let shouldOpen = false;
  let port = Number(process.env.PORT || 3456);
  let initialLogPath = null;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--open') {
      shouldOpen = true;
    } else if (arg === '--port' && args[i + 1]) {
      port = Number(args[i + 1]);
      i += 1;
    } else if (!arg.startsWith('--') && !initialLogPath) {
      initialLogPath = arg;
    }
  }

  const server = createAppServer({ initialLogPath });

  function listenOn(targetPort, allowFallback) {
    server.once('error', (err) => {
      if (err.code === 'EADDRINUSE' && allowFallback) {
        listenOn(0, false);
      } else {
        console.error('Failed to start server:', err.message);
        process.exit(1);
      }
    });

    server.listen(targetPort, '127.0.0.1', () => {
      const addr = server.address();
      const url = `http://127.0.0.1:${addr.port}`;
      console.log(`Ping Log Checker running at ${url}`);
      if (initialLogPath) {
        console.log(`Preloaded log file: ${path.resolve(initialLogPath)}`);
      }
      console.log('Press Ctrl+C to stop.');
      if (shouldOpen) {
        openBrowser(url);
      }
    });
  }

  listenOn(port, true);
  return server;
}

if (require.main === module) {
  startServer(process.argv);
}

module.exports = {
  createAppServer,
  resolvePublicPath,
};
