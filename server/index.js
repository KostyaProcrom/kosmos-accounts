import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { config } from './config.js';
import { db, initDb } from './db.js';
import {
  applySecurityHeaders,
  HttpError,
  sendError,
  sendJson,
  sendText,
} from './http.js';
import { apiLocation } from './url.js';
import { handleWebApi } from './routes/web.js';
import { handleYggdrasil } from './routes/yggdrasil.js';
import { cleanupExpiredSessions, cleanupGameTokens, syncOwnerRoles } from './store.js';
import { gcTextures, getTexture, initTextures } from './textures.js';

const PAGES = {
  '/': 'index.html',
  '/login': 'login.html',
  '/register': 'register.html',
  '/profile': 'profile.html',
  '/admin': 'admin.html',
  '/404': '404.html',
};

const YGGDRASIL_PREFIXES = ['/api/yggdrasil'];
const YGGDRASIL_ROOTS = ['/authserver/', '/sessionserver/', '/api/profiles/minecraft'];

// Временный журнал запросов текстур: помогает понять, что именно
// запрашивает игра и что мы ей отдаём.
const textureLog = [];

function recordTexture(entry) {
  textureLog.push({ at: new Date().toISOString(), ...entry });
  if (textureLog.length > 200) textureLog.splice(0, textureLog.length - 200);
}


function isYggdrasilPath(pathname) {
  if (pathname === '/api/yggdrasil' || pathname.startsWith('/api/yggdrasil/')) return true;
  return YGGDRASIL_ROOTS.some((prefix) => pathname.startsWith(prefix));
}

async function servePage(req, res, pathname) {
  const file = PAGES[pathname];
  if (!file) return false;

  const filePath = path.join(config.publicDir, file);
  const stat = await fs.promises.stat(filePath).catch(() => null);
  if (!stat) return false;

  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': stat.size,
    'Cache-Control': 'no-cache',
  });

  if (req.method === 'HEAD') {
    res.end();
    return true;
  }

  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(filePath);
    stream.on('error', reject);
    stream.on('end', resolve);
    stream.pipe(res);
  });
  return true;
}

async function serveAsset(req, res, pathname) {
  if (!pathname.startsWith('/assets/') && pathname !== '/favicon.svg') {
    return false;
  }

  const safePath = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.resolve(config.publicDir, `.${safePath}`);
  const publicRoot = path.resolve(config.publicDir);

  if (filePath !== publicRoot && !filePath.startsWith(publicRoot + path.sep)) {
    return false;
  }

  let stat;
  try {
    stat = await fs.promises.stat(filePath);
  } catch {
    return false;
  }
  if (!stat.isFile()) return false;

  const extension = path.extname(filePath).toLowerCase();
  const types = {
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
  };

  // Код и стили должны перепроверяться, иначе после обновления сайта
  // браузер продолжит использовать старые модули. Картинки и шрифты
  // можно кэшировать надолго.
  const longLived = ['.png', '.svg', '.ico', '.woff2'].includes(extension);
  const cacheControl = longLived ? 'public, max-age=3600' : 'no-cache';

  const modifiedSince = req.headers['if-modified-since'];
  if (modifiedSince) {
    const since = Date.parse(modifiedSince);
    if (Number.isFinite(since) && Math.floor(stat.mtimeMs / 1000) <= Math.floor(since / 1000)) {
      res.writeHead(304, { 'Cache-Control': cacheControl });
      res.end();
      return true;
    }
  }

  res.writeHead(200, {
    'Content-Type': types[extension] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': cacheControl,
    'Last-Modified': stat.mtime.toUTCString(),
  });

  if (req.method === 'HEAD') {
    res.end();
    return true;
  }

  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(filePath);
    stream.on('error', reject);
    stream.on('end', resolve);
    stream.pipe(res);
  });
  return true;
}

async function serveTexture(req, res, pathname) {
  const meta = {
    method: req.method,
    path: pathname,
    host: String(req.headers.host || ''),
    ua: String(req.headers['user-agent'] || ''),
    accept: String(req.headers.accept || ''),
    ae: String(req.headers['accept-encoding'] || ''),
    ip: String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || ''),
  };

  const match = /^\/textures\/([a-f0-9]{64})\.(png|gif)$/.exec(pathname);
  if (!match) {
    recordTexture({ ...meta, status: 404, reason: 'bad-path' });
    return false;
  }

  const texture = await getTexture(match[1]);
  if (!texture) {
    recordTexture({ ...meta, status: 404, reason: 'not-in-db', hash: match[1] });
    return false;
  }

  recordTexture({
    ...meta,
    status: 200,
    hash: match[1],
    ext: texture.ext,
    bytes: texture.bytes.length,
    head: texture.bytes.subarray(0, 8).toString('hex'),
  });

  res.writeHead(200, {
    'Content-Type': texture.ext === 'gif' ? 'image/gif' : 'image/png',
    'Content-Length': texture.bytes.length,
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Access-Control-Allow-Origin': '*',
  });

  if (req.method === 'HEAD') {
    res.end();
    return true;
  }

  res.end(texture.bytes);
  return true;
}

async function handleRequest(req, res) {
  applySecurityHeaders(res);
  res.setHeader('X-Authlib-Injector-API-Location', apiLocation(req));

  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  } catch {
    sendText(res, 400, 'Некорректный запрос');
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    sendText(res, 400, 'Некорректный путь запроса');
    return;
  }
  url.pathname = pathname;

  // Единый вид URL без завершающего слэша.
  if (pathname.length > 1 && pathname.endsWith('/')) {
    res.writeHead(301, { Location: pathname.replace(/\/+$/, '') + url.search });
    res.end();
    return;
  }

  if (
    req.method !== 'GET' &&
    req.method !== 'HEAD' &&
    req.method !== 'POST' &&
    req.method !== 'DELETE' &&
    req.method !== 'OPTIONS'
  ) {
    sendText(res, 405, 'Метод не поддерживается');
    return;
  }

  if (pathname.startsWith('/textures/')) {
    if (await serveTexture(req, res, pathname)) return;
    throw new HttpError(404, 'Текстура не найдена');
  }

  if (pathname === '/api/debug/textures') {
    sendJson(res, 200, textureLog, { 'Cache-Control': 'no-store' });
    return;
  }

  if (isYggdrasilPath(pathname)) {
    const prefix = YGGDRASIL_PREFIXES.find(
      (item) => pathname === item || pathname.startsWith(`${item}/`),
    );
    if (await handleYggdrasil(req, res, url, prefix || '')) return;
    throw new HttpError(404, 'Метод Yggdrasil API не найден');
  }

  if (pathname.startsWith('/api/')) {
    await handleWebApi(req, res, url);
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    throw new HttpError(404, 'Страница не найдена');
  }

  if (pathname === '/') {
    const accept = String(req.headers.accept || '');
    if (accept.includes('application/json') && !accept.includes('text/html')) {
      const metadataUrl = new URL(url);
      metadataUrl.pathname = '/api/yggdrasil';
      await handleYggdrasil(req, res, metadataUrl, '/api/yggdrasil');
      return;
    }
  }

  if (await servePage(req, res, pathname)) return;
  if (await serveAsset(req, res, pathname)) return;

  if (pathname === '/favicon.ico') {
    res.writeHead(204).end();
    return;
  }

  res.statusCode = 404;
  const notFound = path.join(config.publicDir, '404.html');
  if (fs.existsSync(notFound)) {
    const body = await fs.promises.readFile(notFound);
    res.writeHead(404, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-cache',
    });
    res.end(body);
    return;
  }

  sendText(res, 404, 'Страница не найдена');
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((error) => {
    if (res.headersSent) {
      res.destroy();
      return;
    }

    if (error?.yggdrasil) {
      const body = JSON.stringify(error.yggdrasil);
      res.writeHead(error.status || 400, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(body);
      return;
    }

    if (error instanceof HttpError && error.status < 500) {
      const wantsJson =
        req.url?.startsWith('/api/') ||
        req.url?.startsWith('/authserver/') ||
        req.url?.startsWith('/sessionserver/') ||
        req.headers.accept?.includes('application/json');
      if (wantsJson) {
        sendError(res, error);
      } else {
        sendText(res, error.status, error.message);
      }
      return;
    }

    console.error('[kosmos] Необработанная ошибка:', error);
    if (req.url?.startsWith('/api/')) {
      sendError(res, error);
    } else {
      sendText(res, 500, 'Внутренняя ошибка сервера');
    }
  });
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`Порт ${config.port} уже занят. Укажите другой через PORT.`);
    process.exit(1);
  }
  console.error(error);
  process.exit(1);
});

async function start() {
  await initDb();
  await initTextures();

  try {
    await syncOwnerRoles();
  } catch (error) {
    console.error('[kosmos] Не удалось обновить роли владельцев:', error);
  }

  server.listen(config.port, config.host, () => {
    console.log('');
    console.log(`  KOSMOS ACCOUNTS · ${config.serverName}`);
    console.log(`  Сайт:  http://localhost:${config.port}`);
    console.log(`  API:   http://localhost:${config.port}/api/yggdrasil`);
    console.log(`  Данные: ${usingTursoLabel()}`);
    console.log('');
  });
}

function usingTursoLabel() {
  return config.tursoUrl ? 'Turso (удалённая база)' : config.dataDir;
}

start().catch((error) => {
  console.error('[kosmos] Не удалось запустить сервер:', error);
  process.exit(1);
});

const cleanupTimer = setInterval(async () => {
  try {
    await cleanupExpiredSessions();
    await cleanupGameTokens();
    await gcTextures();
  } catch (error) {
    console.error('[kosmos] Ошибка очистки:', error);
  }
}, 60 * 60 * 1000);
cleanupTimer.unref?.();

function shutdown() {
  console.log('\n[kosmos] Завершение работы...');
  server.close(() => {
    try {
      db.close();
    } catch {
      // ignore
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
