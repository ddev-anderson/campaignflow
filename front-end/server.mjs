import http from 'node:http';
import https from 'node:https';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)));
const PORT = Number(process.env.PORT ?? 5173);
const API_TARGET = (process.env.API_TARGET ?? 'http://localhost:3000').replace(/\/+$/, '');
const PROXY_PREFIXES = ['/campaigns', '/health'];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.csv': 'text/csv; charset=utf-8',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xls': 'application/vnd.ms-excel',
  '.txt': 'text/plain; charset=utf-8',
};

function isProxyPath(pathname) {
  return PROXY_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function proxyToApi(req, res) {
  let target;
  try {
    target = new URL(API_TARGET);
  } catch {
    sendJson(res, 500, {
      statusCode: 500,
      message: `API_TARGET inválido: ${API_TARGET}`,
      error: 'Internal Server Error',
    });
    return;
  }

  const client = target.protocol === 'https:' ? https : http;
  const headers = { ...req.headers, host: target.host };
  const proxyReq = client.request(
    {
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port || (target.protocol === 'https:' ? 443 : 80),
      method: req.method,
      path: req.url,
      headers,
    },
    (proxyRes) => {
      const responseHeaders = { ...proxyRes.headers };
      delete responseHeaders.connection;
      delete responseHeaders['keep-alive'];
      delete responseHeaders['transfer-encoding'];

      res.writeHead(proxyRes.statusCode ?? 502, responseHeaders);
      proxyRes.pipe(res);
    },
  );

  proxyReq.on('error', () => {
    if (!res.headersSent) {
      sendJson(res, 502, {
        statusCode: 502,
        message: `Não foi possível conectar à API em ${API_TARGET}. Verifique se o backend está rodando (docker compose up --build na raiz do projeto).`,
        error: 'Bad Gateway',
      });
    } else {
      res.destroy();
    }
  });

  req.pipe(proxyReq);
}

function serveFile(req, res, filePath) {
  const extension = extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[extension] ?? 'application/octet-stream';
  const stats = statSync(filePath);

  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': stats.size,
    'Cache-Control': 'no-cache',
  });

  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  createReadStream(filePath).pipe(res);
}

function handleStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, {
      statusCode: 405,
      message: 'Método não permitido.',
      error: 'Method Not Allowed',
    });
    return;
  }

  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    sendJson(res, 400, { statusCode: 400, message: 'URL inválida.', error: 'Bad Request' });
    return;
  }

  const relativePath =
    decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
  const filePath = normalize(join(ROOT, relativePath));

  if (!(filePath === ROOT || filePath.startsWith(`${ROOT}${sep}`))) {
    sendJson(res, 403, { statusCode: 403, message: 'Acesso negado.', error: 'Forbidden' });
    return;
  }

  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    sendJson(res, 404, {
      statusCode: 404,
      message: `Arquivo não encontrado: ${decodedPath}`,
      error: 'Not Found',
    });
    return;
  }

  serveFile(req, res, filePath);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

  if (isProxyPath(url.pathname)) {
    proxyToApi(req, res);
    return;
  }

  handleStatic(req, res, url.pathname);
});

server.listen(PORT, () => {
  console.log(`CampaignFlow front-end em http://localhost:${PORT}`);
  console.log(`Proxy da API: /campaigns e /health -> ${API_TARGET}`);
});
