import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { config } from './config.js';
import { db } from './db.js';
import { normalizeRole, permissionsFor } from './roles.js';

const statements = {
  insertAccount: db.prepare(`
    INSERT INTO accounts
      (uuid, username, username_lower, email, email_lower, password_hash, role, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `),
  accountById: db.prepare('SELECT * FROM accounts WHERE id = ?'),
  accountByUsername: db.prepare('SELECT * FROM accounts WHERE username_lower = ?'),
  accountByEmail: db.prepare('SELECT * FROM accounts WHERE email_lower = ?'),
  accountByLogin: db.prepare(
    'SELECT * FROM accounts WHERE username_lower = ? OR email_lower = ? LIMIT 1',
  ),
  accountByUuid: db.prepare(
    "SELECT * FROM accounts WHERE replace(lower(uuid), '-', '') = ?",
  ),
  updateLogin: db.prepare('UPDATE accounts SET last_login_at = ? WHERE id = ?'),
  updatePassword: db.prepare(
    'UPDATE accounts SET password_hash = ?, updated_at = ? WHERE id = ?',
  ),
  updateSkin: db.prepare(
    'UPDATE accounts SET skin_hash = ?, skin_model = ?, updated_at = ? WHERE id = ?',
  ),
  updateCape: db.prepare('UPDATE accounts SET cape_hash = ?, updated_at = ? WHERE id = ?'),
  updateSkinModel: db.prepare('UPDATE accounts SET skin_model = ?, updated_at = ? WHERE id = ?'),
  updateRole: db.prepare('UPDATE accounts SET role = ?, updated_at = ? WHERE id = ?'),
  deleteAccount: db.prepare('DELETE FROM accounts WHERE id = ?'),
  countAccounts: db.prepare('SELECT COUNT(*) AS count FROM accounts'),
  listAccounts: db.prepare('SELECT * FROM accounts ORDER BY created_at DESC, id DESC'),

  insertSession: db.prepare(
    'INSERT INTO sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
  ),
  sessionByHash: db.prepare(`
    SELECT s.token_hash AS session_hash, s.expires_at AS session_expires, a.*
    FROM sessions s
    JOIN accounts a ON a.id = s.account_id
    WHERE s.token_hash = ?
  `),
  deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
  deleteOtherSessions: db.prepare(
    'DELETE FROM sessions WHERE account_id = ? AND token_hash <> ?',
  ),
  deleteExpiredSessions: db.prepare('DELETE FROM sessions WHERE expires_at < ?'),

  insertGameToken: db.prepare(
    'INSERT INTO game_tokens (access_token, client_token, account_id, created_at) VALUES (?, ?, ?, ?)',
  ),
  gameToken: db.prepare('SELECT * FROM game_tokens WHERE access_token = ?'),
  deleteGameToken: db.prepare('DELETE FROM game_tokens WHERE access_token = ?'),
  deleteAccountGameTokens: db.prepare('DELETE FROM game_tokens WHERE account_id = ?'),
  deleteOldGameTokens: db.prepare('DELETE FROM game_tokens WHERE created_at < ?'),

  upsertJoin: db.prepare(`
    INSERT INTO server_joins (server_id, account_id, created_at)
    VALUES (?, ?, ?)
    ON CONFLICT(server_id, account_id) DO UPDATE SET created_at = excluded.created_at
  `),
  findJoin: db.prepare(
    'SELECT created_at FROM server_joins WHERE server_id = ? AND account_id = ?',
  ),
  deleteOldJoins: db.prepare('DELETE FROM server_joins WHERE created_at < ?'),
};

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

export function setRole(accountId, role) {
  statements.updateRole.run(normalizeRole(role), Date.now(), accountId);
}

export function listAccounts() {
  return statements.listAccounts.all();
}

// Присваивает роль owner уже существующим аккаунтам владельцев.
export function syncOwnerRoles() {
  const statement = db.prepare(
    "UPDATE accounts SET role = 'owner' WHERE username_lower = ? AND role <> 'owner'",
  );
  for (const username of config.ownerUsernames) {
    statement.run(username);
  }
}

export function createAccount({ username, email, passwordHash }) {
  const now = Date.now();
  const uuid = randomUUID();
  const role = isOwnerUsername(username) ? 'owner' : 'user';

  try {
    statements.insertAccount.run(
      uuid,
      username,
      username.toLowerCase(),
      email,
      email.toLowerCase(),
      passwordHash,
      role,
      now,
      now,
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

  return statements.accountByUuid.get(compactUuid(uuid));
}

export class DuplicateFieldError extends Error {
  constructor(field, message) {
    super(message);
    this.name = 'DuplicateFieldError';
    this.field = field;
  }
}

export function findAccountById(id) {
  return statements.accountById.get(id) || null;
}

export function findAccountByUsername(username) {
  return statements.accountByUsername.get(String(username).toLowerCase()) || null;
}

export function findAccountByEmail(email) {
  return statements.accountByEmail.get(String(email).toLowerCase()) || null;
}

export function findAccountByLogin(login) {
  const value = String(login).toLowerCase();
  return statements.accountByLogin.get(value, value) || null;
}

export function findAccountByUuid(uuid) {
  return statements.accountByUuid.get(compactUuid(uuid)) || null;
}

export function countAccounts() {
  return Number(statements.countAccounts.get().count);
}

export function touchLogin(accountId) {
  statements.updateLogin.run(Date.now(), accountId);
}

export function updatePassword(accountId, passwordHash) {
  statements.updatePassword.run(passwordHash, Date.now(), accountId);
}

export function setSkin(accountId, hash, model) {
  statements.updateSkin.run(hash, model, Date.now(), accountId);
}

export function clearSkin(accountId) {
  statements.updateSkin.run(null, 'classic', Date.now(), accountId);
}

export function setCape(accountId, hash) {
  statements.updateCape.run(hash, Date.now(), accountId);
}

export function clearCape(accountId) {
  statements.updateCape.run(null, Date.now(), accountId);
}

export function setSkinModel(accountId, model) {
  statements.updateSkinModel.run(model, Date.now(), accountId);
}

export function deleteAccount(accountId) {
  statements.deleteAccount.run(accountId);
}

// --- Web-сессии ---

export function createSession(accountId) {
  const token = randomBytes(32).toString('base64url');
  const tokenHash = sha256(token);
  const now = Date.now();
  const expiresAt = now + config.sessionTtlMs;
  statements.insertSession.run(tokenHash, accountId, now, expiresAt);
  return { token, tokenHash, expiresAt };
}

export function getSession(token) {
  if (!token || typeof token !== 'string') return null;
  const tokenHash = sha256(token);
  const row = statements.sessionByHash.get(tokenHash);
  if (!row) return null;

  if (Number(row.session_expires) < Date.now()) {
    statements.deleteSession.run(tokenHash);
    return null;
  }

  return { sessionHash: tokenHash, account: row };
}

export function deleteSession(tokenHash) {
  statements.deleteSession.run(tokenHash);
}

export function deleteOtherSessions(accountId, keepTokenHash) {
  statements.deleteOtherSessions.run(accountId, keepTokenHash);
}

export function cleanupExpiredSessions() {
  statements.deleteExpiredSessions.run(Date.now());
}

// --- Токены игры (Yggdrasil) ---

export function issueGameToken(accountId, clientToken) {
  const accessToken = randomBytes(16).toString('hex');
  statements.insertGameToken.run(accessToken, clientToken, accountId, Date.now());
  return accessToken;
}

export function findGameToken(accessToken) {
  if (!accessToken || typeof accessToken !== 'string') return null;
  return statements.gameToken.get(accessToken) || null;
}

export function revokeGameToken(accessToken) {
  statements.deleteGameToken.run(accessToken);
}

export function revokeAccountGameTokens(accountId) {
  statements.deleteAccountGameTokens.run(accountId);
}

export function cleanupGameTokens() {
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  statements.deleteOldGameTokens.run(weekAgo);
  statements.deleteOldJoins.run(Date.now() - 5 * 60 * 1000);
}

// --- Присоединение к серверу ---

export function recordServerJoin(serverId, accountId) {
  statements.upsertJoin.run(serverId, accountId, Date.now());
}

export function hasRecentJoin(serverId, accountId, maxAgeMs = 120_000) {
  const row = statements.findJoin.get(serverId, accountId);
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
