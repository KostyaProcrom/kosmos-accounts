import { randomUUID } from 'node:crypto';
import { apiLocation, baseUrl, skinDomains } from '../url.js';
import { config } from '../config.js';
import { usingTurso } from '../db.js';
import {
  HttpError,
  readBody,
  readJson,
  sendEmpty,
  sendJson,
} from '../http.js';
import * as auth from '../auth.js';
import * as store from '../store.js';
import {
  ALL_PERMISSIONS,
  ROLES,
  canChangeRole,
  canDeleteAccount,
  hasPermission,
} from '../roles.js';
import { hashPassword, verifyPassword } from '../passwords.js';
import {
  capeUrl,
  detectImageFormat,
  ensureCapePng,
  gcTextures,
  saveTexture,
  skinUrl,
  validateGif,
  validatePng,
} from '../textures.js';
import {
  validateEmail,
  validatePassword,
  validateUsername,
} from '../validation.js';

const loginLimiter = auth.createRateLimiter({ windowMs: 10 * 60_000, max: 12 });
const registerLimiter = auth.createRateLimiter({ windowMs: 60 * 60_000, max: 20 });

const dummyHashPromise = hashPassword(`kosmos-dummy-${randomUUID()}`);

function accountPayload(account, req) {
  return {
    ...store.publicAccount(account),
    skinUrl: skinUrl(req, account),
    capeUrl: capeUrl(req, account),
  };
}

function adminAccountPayload(account, req) {
  return {
    ...store.adminAccount(account),
    skinUrl: skinUrl(req, account),
    capeUrl: capeUrl(req, account),
  };
}

async function requireSession(req) {
  const session = await auth.authenticateRequest(req);
  if (!session) throw new HttpError(401, 'Требуется вход в аккаунт');
  return session;
}

async function requirePermission(req, permission) {
  const session = await requireSession(req);
  const role = store.resolveRole(session.account);
  if (!hasPermission(role, permission)) {
    throw new HttpError(403, 'Недостаточно прав');
  }
  return { ...session, role };
}

function checkOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return;
  try {
    const actual = new URL(origin);
    const expected = new URL(baseUrl(req));
    if (actual.protocol !== expected.protocol || actual.host !== expected.host) {
      throw new Error('origin mismatch');
    }
  } catch {
    throw new HttpError(403, 'Запрос отклонён: недопустимый источник');
  }
}

async function register(req, res) {
  const body = await readJson(req, 8 * 1024);
  const username = validateUsername(body.username);
  const email = validateEmail(body.email);
  const password = validatePassword(body.password);

  if (!registerLimiter(auth.clientIp(req))) {
    throw new HttpError(429, 'Слишком много попыток регистрации. Попробуйте позже');
  }

  if (await store.findAccountByUsername(username)) {
    throw new HttpError(409, 'Этот никнейм уже занят');
  }
  if (await store.findAccountByEmail(email)) {
    throw new HttpError(409, 'Аккаунт с такой почтой уже существует');
  }

  const passwordHash = await hashPassword(password);
  const account = await store.createAccount({ username, email, passwordHash });

  const session = await store.createSession(account.id);
  auth.setSessionCookie(req, res, session.token, session.expiresAt);

  sendJson(res, 201, { account: accountPayload(account, req) });
}

async function login(req, res) {
  const body = await readJson(req, 8 * 1024);
  const loginName = String(body.login ?? body.username ?? '').trim();
  const password = String(body.password ?? '');

  if (!loginName || !password) {
    throw new HttpError(400, 'Укажите никнейм (или почту) и пароль');
  }
  if (!loginLimiter(auth.clientIp(req))) {
    throw new HttpError(429, 'Слишком много попыток входа. Попробуйте через 10 минут');
  }

  const account = await store.findAccountByLogin(loginName);
  const valid = account
    ? await verifyPassword(password, account.password_hash)
    : (await verifyPassword(password, await dummyHashPromise), false);

  if (!account || !valid) {
    throw new HttpError(401, 'Неверный никнейм или пароль');
  }

  await store.touchLogin(account.id);
  const session = await store.createSession(account.id);
  auth.setSessionCookie(req, res, session.token, session.expiresAt);

  sendJson(res, 200, { account: accountPayload(account, req) });
}

async function logout(req, res) {
  const token = auth.getSessionToken(req);
  if (token) {
    await store.deleteSession(auth.hashToken(token));
  }
  auth.clearSessionCookie(req, res);
  sendJson(res, 200, { ok: true });
}

async function me(req, res) {
  const session = await auth.authenticateRequest(req);
  sendJson(res, 200, {
    account: session ? accountPayload(session.account, req) : null,
    server: {
      name: config.serverName,
      apiLocation: apiLocation(req),
      publicUrl: baseUrl(req),
      skinDomains: skinDomains(req),
    },
  });
}

async function publicConfig(req, res) {
  sendJson(res, 200, {
    serverName: config.serverName,
    apiLocation: apiLocation(req),
    publicUrl: baseUrl(req),
    skinDomains: skinDomains(req),
    storage: usingTurso ? 'turso' : 'file',
    stats: {
      accounts: await store.countAccounts(),
    },
  });
}

async function uploadSkin(req, res, url) {
  const { account } = await requireSession(req);
  const model = url.searchParams.get('model') === 'slim' ? 'slim' : 'classic';

  const contentType = String(req.headers['content-type'] || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (contentType !== 'image/png') {
    throw new HttpError(415, 'Ожидается PNG-файл (Content-Type: image/png)');
  }

  const buffer = await readBody(req, config.maxUploadBytes);
  validatePng(buffer, 'skin');

  const hash = await saveTexture(buffer, 'png');
  await store.setSkin(account.id, hash, model, 'png');
  await gcTextures();

  const updated = await store.findAccountById(account.id);
  sendJson(res, 200, { ok: true, account: accountPayload(updated, req) });
}

async function deleteSkin(req, res) {
  const { account } = await requireSession(req);
  await store.clearSkin(account.id);
  await gcTextures();
  const updated = await store.findAccountById(account.id);
  sendJson(res, 200, { ok: true, account: accountPayload(updated, req) });
}

async function updateSkinModel(req, res) {
  const { account } = await requireSession(req);
  const body = await readJson(req, 4 * 1024);
  const model = body.model;

  if (model !== 'classic' && model !== 'slim') {
    throw new HttpError(400, 'Модель скина должна быть classic или slim');
  }

  await store.setSkinModel(account.id, model);
  const updated = await store.findAccountById(account.id);
  sendJson(res, 200, { ok: true, account: accountPayload(updated, req) });
}

async function uploadCape(req, res) {
  const { account } = await requireSession(req);

  const contentType = String(req.headers['content-type'] || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (contentType !== 'image/png' && contentType !== 'image/gif') {
    throw new HttpError(415, 'Ожидается PNG или GIF (Content-Type: image/png или image/gif)');
  }

  const buffer = await readBody(req, config.maxUploadBytes);
  const format = detectImageFormat(buffer);

  if (format === 'png') {
    validatePng(buffer, 'cape');
  } else if (format === 'gif') {
    validateGif(buffer, 'cape');
  } else {
    throw new HttpError(400, 'Плащ должен быть PNG или GIF-изображением');
  }

  const hash = await saveTexture(buffer, format);
  await store.setCape(account.id, hash, format);

  let updated = await store.findAccountById(account.id);
  if (format === 'gif') {
    // Клиент игры читает только PNG: сразу готовим статичный первый кадр.
    await ensureCapePng(updated);
    updated = await store.findAccountById(account.id);
  }

  await gcTextures();

  sendJson(res, 200, { ok: true, account: accountPayload(updated, req) });
}

async function deleteCape(req, res) {
  const { account } = await requireSession(req);
  await store.clearCape(account.id);
  await gcTextures();
  const updated = await store.findAccountById(account.id);
  sendJson(res, 200, { ok: true, account: accountPayload(updated, req) });
}

async function changePassword(req, res) {
  const { account, sessionHash } = await requireSession(req);
  const body = await readJson(req, 8 * 1024);
  const currentPassword = String(body.currentPassword ?? '');
  const newPassword = validatePassword(body.newPassword);

  const valid = await verifyPassword(currentPassword, account.password_hash);
  if (!valid) {
    throw new HttpError(403, 'Текущий пароль указан неверно');
  }

  const passwordHash = await hashPassword(newPassword);
  await store.updatePassword(account.id, passwordHash);
  await store.deleteOtherSessions(account.id, sessionHash);

  sendJson(res, 200, { ok: true });
}

async function removeAccount(req, res) {
  const { account } = await requireSession(req);
  const body = await readJson(req, 8 * 1024);
  const password = String(body.password ?? '');

  const valid = await verifyPassword(password, account.password_hash);
  if (!valid) {
    throw new HttpError(403, 'Пароль указан неверно');
  }

  await store.deleteAccount(account.id);
  await gcTextures();
  auth.clearSessionCookie(req, res);
  sendJson(res, 200, { ok: true });
}

async function adminOverview(req, res) {
  await requirePermission(req, 'admin.access');
  const accounts = (await store.listAccounts()).map((account) =>
    adminAccountPayload(account, req),
  );

  sendJson(res, 200, {
    accounts,
    roles: ROLES,
    permissions: ALL_PERMISSIONS,
    stats: {
      accounts: accounts.length,
      owners: accounts.filter((account) => account.role === 'owner').length,
      admins: accounts.filter((account) => account.role === 'admin').length,
      players: accounts.filter((account) => account.role === 'user').length,
    },
  });
}

async function adminSetRole(req, res) {
  const { account: actor } = await requirePermission(req, 'accounts.role');
  const body = await readJson(req, 8 * 1024);
  const uuid = String(body.uuid ?? '').trim();
  const role = String(body.role ?? '');

  if (!ROLES.includes(role)) {
    throw new HttpError(400, 'Неизвестная роль');
  }

  const target = await store.findAccountByUuid(uuid);
  if (!target) throw new HttpError(404, 'Аккаунт не найден');

  const allowed = canChangeRole({
    actorRole: store.resolveRole(actor),
    actorUuid: actor.uuid,
    targetUuid: target.uuid,
    targetRole: store.resolveRole(target),
    nextRole: role,
  });
  if (!allowed) {
    throw new HttpError(403, 'Недостаточно прав для смены этой роли');
  }

  await store.setRole(target.id, role);
  const updated = await store.findAccountById(target.id);
  sendJson(res, 200, { ok: true, account: adminAccountPayload(updated, req) });
}

async function adminDeleteAccount(req, res, url) {
  const { account: actor } = await requirePermission(req, 'accounts.delete');
  const uuid = url.pathname.split('/').pop();
  const target = await store.findAccountByUuid(uuid);
  if (!target) throw new HttpError(404, 'Аккаунт не найден');

  const allowed = canDeleteAccount({
    actorRole: store.resolveRole(actor),
    actorUuid: actor.uuid,
    targetUuid: target.uuid,
    targetRole: store.resolveRole(target),
  });
  if (!allowed) {
    throw new HttpError(403, 'Недостаточно прав для удаления этого аккаунта');
  }

  await store.deleteAccount(target.id);
  await gcTextures();
  sendJson(res, 200, { ok: true });
}

const routes = [
  ['POST', /^\/api\/register$/, register],
  ['POST', /^\/api\/login$/, login],
  ['POST', /^\/api\/logout$/, logout],
  ['GET', /^\/api\/me$/, me],
  ['GET', /^\/api\/config$/, publicConfig],
  ['GET', /^\/api\/stats$/, publicConfig],
  ['POST', /^\/api\/skin\/model$/, updateSkinModel],
  ['POST', /^\/api\/skin$/, uploadSkin],
  ['DELETE', /^\/api\/skin$/, deleteSkin],
  ['POST', /^\/api\/cape$/, uploadCape],
  ['DELETE', /^\/api\/cape$/, deleteCape],
  ['POST', /^\/api\/password$/, changePassword],
  ['DELETE', /^\/api\/account$/, removeAccount],
  ['GET', /^\/api\/admin\/overview$/, adminOverview],
  ['POST', /^\/api\/admin\/role$/, adminSetRole],
  ['DELETE', /^\/api\/admin\/accounts\/[a-f0-9-]{32,36}$/i, adminDeleteAccount],
];

export async function handleWebApi(req, res, url) {
  if (req.method === 'OPTIONS') {
    sendEmpty(res, 204);
    return true;
  }

  const method = req.method === 'HEAD' ? 'GET' : req.method;
  const mutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
  if (mutating) checkOrigin(req);

  for (const [routeMethod, pattern, handler] of routes) {
    if (routeMethod !== method) continue;
    const match = pattern.exec(url.pathname);
    if (!match) continue;
    await handler(req, res, url);
    return true;
  }

  sendJson(res, 404, { error: 'Метод API не найден' });
  return true;
}
