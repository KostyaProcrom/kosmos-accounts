import { randomUUID } from 'node:crypto';
import { HttpError, readJson, sendJson } from '../http.js';
import * as auth from '../auth.js';
import * as store from '../store.js';
import { verifyPassword } from '../passwords.js';
import { createTexturesProperty, metadata } from '../textures.js';

const authLimiter = auth.createRateLimiter({ windowMs: 5 * 60_000, max: 30 });

function yggError(status, error, errorMessage) {
  const err = new HttpError(status, errorMessage);
  err.yggdrasil = { error, errorMessage };
  return err;
}

async function readYggJson(req) {
  try {
    return await readJson(req, 16 * 1024);
  } catch (error) {
    if (error instanceof HttpError) {
      throw yggError(400, 'IllegalArgumentException', error.message);
    }
    throw error;
  }
}

function profileOf(account) {
  return { id: store.compactUuid(account.uuid), name: account.username };
}

async function profileResponse(account, req, { unsigned = false } = {}) {
  const property = await createTexturesProperty(account, req);
  if (unsigned) delete property.signature;
  return {
    id: store.compactUuid(account.uuid),
    name: account.username,
    properties: [property],
    profileActions: [],
  };
}

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

async function authenticate(req, res) {
  if (!authLimiter(auth.clientIp(req))) {
    throw yggError(
      429,
      'ForbiddenOperationException',
      'Too many authentication attempts. Try again later.',
    );
  }

  const body = await readYggJson(req);
  const username = String(body.username ?? '').trim();
  const password = String(body.password ?? '');

  if (!username || !password) {
    throw yggError(
      400,
      'IllegalArgumentException',
      'username and password are required',
    );
  }

  let clientToken = body.clientToken;
  if (clientToken == null) {
    clientToken = randomUUID();
  } else if (typeof clientToken !== 'string' || clientToken.length > 64) {
    throw yggError(400, 'IllegalArgumentException', 'Invalid clientToken');
  }

  const account = await store.findAccountByLogin(username);
  const valid = account
    ? await verifyPassword(password, account.password_hash)
    : false;

  if (!account || !valid) {
    throw yggError(
      403,
      'ForbiddenOperationException',
      'Invalid credentials. Invalid username or password.',
    );
  }

  await store.touchLogin(account.id);
  const accessToken = await store.issueGameToken(account.id, clientToken);
  const profile = profileOf(account);

  const response = {
    accessToken,
    clientToken,
    availableProfiles: [profile],
    selectedProfile: profile,
  };

  if (body.requestUser === true) {
    response.user = {
      id: profile.id,
      username: account.username,
      properties: [],
    };
  }

  sendJson(res, 200, response);
}

async function refresh(req, res) {
  const body = await readYggJson(req);
  const token = await store.findGameToken(body.accessToken);
  if (!token) {
    throw yggError(403, 'ForbiddenOperationException', 'Invalid token.');
  }

  if (body.clientToken && body.clientToken !== token.client_token) {
    throw yggError(403, 'ForbiddenOperationException', 'Invalid client token.');
  }

  const account = await store.findAccountById(token.account_id);
  if (!account) {
    throw yggError(403, 'ForbiddenOperationException', 'Invalid token.');
  }

  const profile = profileOf(account);
  if (
    body.selectedProfile &&
    String(body.selectedProfile).replace(/-/g, '').toLowerCase() !== profile.id
  ) {
    throw yggError(403, 'ForbiddenOperationException', 'Invalid profile.');
  }

  sendJson(res, 200, {
    accessToken: token.access_token,
    clientToken: token.client_token,
    selectedProfile: profile,
    user: {
      id: profile.id,
      username: account.username,
      properties: [],
    },
  });
}

async function validate(req, res) {
  const body = await readYggJson(req);
  const token = await store.findGameToken(body.accessToken);
  if (!token) {
    throw yggError(403, 'ForbiddenOperationException', 'Invalid token.');
  }
  if (body.clientToken && body.clientToken !== token.client_token) {
    throw yggError(403, 'ForbiddenOperationException', 'Invalid client token.');
  }
  res.writeHead(204, { 'Cache-Control': 'no-store' });
  res.end();
}

async function invalidate(req, res) {
  const body = await readYggJson(req);
  if (body.accessToken) {
    await store.revokeGameToken(String(body.accessToken));
  }
  res.writeHead(204, { 'Cache-Control': 'no-store' });
  res.end();
}

async function signout(req, res) {
  const body = await readYggJson(req);
  const username = String(body.username ?? '').trim();
  const password = String(body.password ?? '');
  const account = await store.findAccountByLogin(username);

  const valid = account
    ? await verifyPassword(password, account.password_hash)
    : false;
  if (!account || !valid) {
    throw yggError(
      403,
      'ForbiddenOperationException',
      'Invalid credentials. Invalid username or password.',
    );
  }

  await store.revokeAccountGameTokens(account.id);
  res.writeHead(204, { 'Cache-Control': 'no-store' });
  res.end();
}

async function profile(req, res, uuidParam, url) {
  const compact = String(uuidParam).replace(/-/g, '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(compact)) {
    throw yggError(400, 'IllegalArgumentException', 'Invalid uuid');
  }

  const account = await store.findAccountByUuid(compact);
  if (!account) {
    res.writeHead(204, { 'Cache-Control': 'no-store' });
    res.end();
    return;
  }

  sendJson(
    res,
    200,
    await profileResponse(account, req, { unsigned: url.searchParams.get('unsigned') === 'true' }),
    { 'Cache-Control': 'no-store' },
  );
}

async function join(req, res) {
  const body = await readYggJson(req);
  const token = await store.findGameToken(body.accessToken);
  if (!token) {
    throw yggError(403, 'ForbiddenOperationException', 'Invalid token.');
  }

  const account = await store.findAccountById(token.account_id);
  const profileId = String(body.selectedProfile || '')
    .replace(/-/g, '')
    .toLowerCase();
  const serverId = String(body.serverId || '');

  if (!account || !profileId || profileId !== store.compactUuid(account.uuid)) {
    throw yggError(403, 'ForbiddenOperationException', 'Invalid profile.');
  }
  if (!serverId) {
    throw yggError(400, 'IllegalArgumentException', 'serverId is required');
  }

  await store.recordServerJoin(serverId, account.id);
  res.writeHead(204, { 'Cache-Control': 'no-store' });
  res.end();
}

async function hasJoined(req, res, url) {
  const username = url.searchParams.get('username');
  const serverId = url.searchParams.get('serverId');

  if (!username || !serverId) {
    throw yggError(400, 'IllegalArgumentException', 'username and serverId are required');
  }

  const account = await store.findAccountByUsername(username);
  if (!account || !(await store.hasRecentJoin(serverId, account.id))) {
    res.writeHead(204, { 'Cache-Control': 'no-store' });
    res.end();
    return;
  }

  sendJson(res, 200, await profileResponse(account, req), { 'Cache-Control': 'no-store' });
}

async function profilesByName(req, res, name) {
  const account = await store.findAccountByUsername(decodeURIComponent(name));
  sendJson(res, 200, account ? [profileOf(account)] : [], {
    'Cache-Control': 'no-store',
  });
}

const yggdrasilRoutes = [
  ['POST', /^\/authserver\/authenticate$/, authenticate],
  ['POST', /^\/authserver\/refresh$/, refresh],
  ['POST', /^\/authserver\/validate$/, validate],
  ['POST', /^\/authserver\/invalidate$/, invalidate],
  ['POST', /^\/authserver\/signout$/, signout],
  ['GET', /^\/sessionserver\/session\/minecraft\/profile\/([^/]+)$/, profile],
  ['POST', /^\/sessionserver\/session\/minecraft\/join$/, join],
  ['GET', /^\/sessionserver\/session\/minecraft\/hasJoined$/, hasJoined],
  ['GET', /^\/api\/profiles\/minecraft\/([^/]+)$/, profilesByName],
];

/**
 * Обслуживает Yggdrasil API. prefix — '' для корневых путей
 * или '/api/yggdrasil' для вложенного монтирования.
 */
export async function handleYggdrasil(req, res, url, prefix = '') {
  setCors(res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Max-Age': '86400' });
    res.end();
    return true;
  }

  const pathname = url.pathname.slice(prefix.length) || '/';

  if (pathname === '/' || pathname === '') {
    if (req.method === 'GET' || req.method === 'HEAD') {
      sendJson(res, 200, metadata(req));
      return true;
    }
    return false;
  }

  const method = req.method === 'HEAD' ? 'GET' : req.method;

  for (const [routeMethod, pattern, handler] of yggdrasilRoutes) {
    if (routeMethod !== method) continue;
    const match = pattern.exec(pathname);
    if (!match) continue;

    if (handler === profile) {
      await profile(req, res, match[1], url);
    } else if (handler === hasJoined) {
      await hasJoined(req, res, url);
    } else if (handler === profilesByName) {
      await profilesByName(req, res, match[1]);
    } else {
      await handler(req, res);
    }
    return true;
  }

  return false;
}
