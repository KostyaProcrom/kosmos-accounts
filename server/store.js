import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { config } from './config.js';
import { db } from './db.js';
import { normalizeRole, permissionsFor } from './roles.js';

async function all(sql, args = []) {
  const result = await db.execute({ sql, args });
  return result.rows;
}

async function get(sql, args = []) {
  const rows = await all(sql, args);
  return rows[0] || null;
}

async function run(sql, args = []) {
  return db.execute({ sql, args });
}

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function compactUuid(uuid) {
  return String(uuid).toLowerCase().replace(/-/g, '');
}

export function isOwnerUsername(username) {
  return config.ownerUsernames.includes(String(username).toLowerCase());
}

export function resolveRole(account) {
  if (!account) return 'user';
  if (isOwnerUsername(account.username)) return 'owner';
  return normalizeRole(account.role);
}

export function isOwner(account) {
  return resolveRole(account) === 'owner';
}

export async function setRole(accountId, role) {
  await run('UPDATE accounts SET role = ?, updated_at = ? WHERE id = ?', [
    normalizeRole(role),
    Date.now(),
    accountId,
  ]);
}

export async function listAccounts() {
  return all('SELECT * FROM accounts ORDER BY created_at DESC, id DESC');
}

// Присваивает роль owner уже существующим аккаунтам владельцев.
export async function syncOwnerRoles() {
  for (const username of config.ownerUsernames) {
    await run(
      "UPDATE accounts SET role = 'owner' WHERE username_lower = ? AND role <> 'owner'",
      [username],
    );
  }
}

export class DuplicateFieldError extends Error {
  constructor(field, message) {
    super(message);
    this.name = 'DuplicateFieldError';
    this.field = field;
  }
}

export async function createAccount({ username, email, passwordHash }) {
  const now = Date.now();
  const uuid = randomUUID();
  const role = isOwnerUsername(username) ? 'owner' : 'user';

  try {
    await run(
      `INSERT INTO accounts
        (uuid, username, username_lower, email, email_lower, password_hash, role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        uuid,
        username,
        username.toLowerCase(),
        email,
        email.toLowerCase(),
        passwordHash,
        role,
        now,
        now,
      ],
    );
  } catch (error) {
    if (String(error.message).includes('username_lower')) {
      throw new DuplicateFieldError('username', 'Этот никнейм уже занят');
    }
    if (String(error.message).includes('email_lower')) {
      throw new DuplicateFieldError('email', 'Аккаунт с такой почтой уже существует');
    }
    throw error;
  }

  return await findAccountByUuid(uuid);
}

export async function findAccountById(id) {
  return get('SELECT * FROM accounts WHERE id = ?', [id]);
}

export async function findAccountByUsername(username) {
  return get('SELECT * FROM accounts WHERE username_lower = ?', [
    String(username).toLowerCase(),
  ]);
}

export async function findAccountByEmail(email) {
  return get('SELECT * FROM accounts WHERE email_lower = ?', [
    String(email).toLowerCase(),
  ]);
}

export async function findAccountByLogin(login) {
  const value = String(login).toLowerCase();
  return get(
    'SELECT * FROM accounts WHERE username_lower = ? OR email_lower = ? LIMIT 1',
    [value, value],
  );
}

export async function findAccountByUuid(uuid) {
  return get("SELECT * FROM accounts WHERE replace(lower(uuid), '-', '') = ?", [
    compactUuid(uuid),
  ]);
}

export async function countAccounts() {
  const row = await get('SELECT COUNT(*) AS count FROM accounts');
  return Number(row?.count ?? 0);
}

export async function touchLogin(accountId) {
  await run('UPDATE accounts SET last_login_at = ? WHERE id = ?', [
    Date.now(),
    accountId,
  ]);
}

export async function updatePassword(accountId, passwordHash) {
  await run('UPDATE accounts SET password_hash = ?, updated_at = ? WHERE id = ?', [
    passwordHash,
    Date.now(),
    accountId,
  ]);
}

export async function setSkin(accountId, hash, model, extension = 'png') {
  const ext = extension === 'gif' ? 'gif' : 'png';
  await run(
    'UPDATE accounts SET skin_hash = ?, skin_model = ?, skin_ext = ?, updated_at = ? WHERE id = ?',
    [hash, model, ext, Date.now(), accountId],
  );
}

export async function clearSkin(accountId) {
  await run(
    "UPDATE accounts SET skin_hash = NULL, skin_model = 'classic', skin_ext = 'png', updated_at = ? WHERE id = ?",
    [Date.now(), accountId],
  );
}

export async function setCape(accountId, hash, extension = 'png') {
  const ext = extension === 'gif' ? 'gif' : 'png';
  await run('UPDATE accounts SET cape_hash = ?, cape_ext = ?, updated_at = ? WHERE id = ?', [
    hash,
    ext,
    Date.now(),
    accountId,
  ]);
}

export async function clearCape(accountId) {
  await run('UPDATE accounts SET cape_hash = NULL, cape_ext = NULL, updated_at = ? WHERE id = ?', [
    Date.now(),
    accountId,
  ]);
}

export async function setSkinModel(accountId, model) {
  await run('UPDATE accounts SET skin_model = ?, updated_at = ? WHERE id = ?', [
    model,
    Date.now(),
    accountId,
  ]);
}

export async function deleteAccount(accountId) {
  await run('DELETE FROM accounts WHERE id = ?', [accountId]);
}

// --- Web-сессии ---

export async function createSession(accountId) {
  const token = randomBytes(32).toString('base64url');
  const tokenHash = sha256(token);
  const now = Date.now();
  const expiresAt = now + config.sessionTtlMs;
  await run(
    'INSERT INTO sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
    [tokenHash, accountId, now, expiresAt],
  );
  return { token, tokenHash, expiresAt };
}

export async function getSession(token) {
  if (!token || typeof token !== 'string') return null;
  const tokenHash = sha256(token);
  const row = await get(
    `SELECT s.token_hash AS session_hash, s.expires_at AS session_expires, a.*
     FROM sessions s
     JOIN accounts a ON a.id = s.account_id
     WHERE s.token_hash = ?`,
    [tokenHash],
  );
  if (!row) return null;

  if (Number(row.session_expires) < Date.now()) {
    await run('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]);
    return null;
  }

  return { sessionHash: tokenHash, account: row };
}

export async function deleteSession(tokenHash) {
  await run('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]);
}

export async function deleteOtherSessions(accountId, keepTokenHash) {
  await run('DELETE FROM sessions WHERE account_id = ? AND token_hash <> ?', [
    accountId,
    keepTokenHash,
  ]);
}

export async function cleanupExpiredSessions() {
  await run('DELETE FROM sessions WHERE expires_at < ?', [Date.now()]);
}

// --- Токены игры (Yggdrasil) ---

export async function issueGameToken(accountId, clientToken) {
  const accessToken = randomBytes(16).toString('hex');
  await run(
    'INSERT INTO game_tokens (access_token, client_token, account_id, created_at) VALUES (?, ?, ?, ?)',
    [accessToken, clientToken, accountId, Date.now()],
  );
  return accessToken;
}

export async function findGameToken(accessToken) {
  if (!accessToken || typeof accessToken !== 'string') return null;
  return get('SELECT * FROM game_tokens WHERE access_token = ?', [accessToken]);
}

export async function revokeGameToken(accessToken) {
  await run('DELETE FROM game_tokens WHERE access_token = ?', [accessToken]);
}

export async function revokeAccountGameTokens(accountId) {
  await run('DELETE FROM game_tokens WHERE account_id = ?', [accountId]);
}

export async function cleanupGameTokens() {
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  await run('DELETE FROM game_tokens WHERE created_at < ?', [weekAgo]);
  await run('DELETE FROM server_joins WHERE created_at < ?', [
    Date.now() - 5 * 60 * 1000,
  ]);
}

// --- Присоединение к серверу ---

export async function recordServerJoin(serverId, accountId) {
  await run(
    `INSERT INTO server_joins (server_id, account_id, created_at)
     VALUES (?, ?, ?)
     ON CONFLICT(server_id, account_id) DO UPDATE SET created_at = excluded.created_at`,
    [serverId, accountId, Date.now()],
  );
}

export async function hasRecentJoin(serverId, accountId, maxAgeMs = 120_000) {
  const row = await get(
    'SELECT created_at FROM server_joins WHERE server_id = ? AND account_id = ?',
    [serverId, accountId],
  );
  if (!row) return false;
  return Date.now() - Number(row.created_at) <= maxAgeMs;
}

export function publicAccount(account) {
  const role = resolveRole(account);
  return {
    uuid: account.uuid,
    username: account.username,
    email: account.email,
    role,
    permissions: permissionsFor(role),
    isOwner: role === 'owner',
    isAdmin: role === 'admin',
    skinModel: account.skin_model,
    hasSkin: Boolean(account.skin_hash),
    hasCape: Boolean(account.cape_hash),
    createdAt: Number(account.created_at),
  };
}

export function adminAccount(account) {
  return {
    ...publicAccount(account),
    lastLoginAt: account.last_login_at ? Number(account.last_login_at) : null,
    updatedAt: Number(account.updated_at),
  };
}
