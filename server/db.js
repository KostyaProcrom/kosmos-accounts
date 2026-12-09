import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@libsql/client';
import { config } from './config.js';

fs.mkdirSync(config.dataDir, { recursive: true });
export const keysDir = path.join(config.dataDir, 'keys');
fs.mkdirSync(keysDir, { recursive: true });

const localFile = path.join(config.dataDir, 'kosmos.db');

// Если задан TURSO_DATABASE_URL — работаем с удалённой libSQL/Turso базой.
// Иначе используем локальный файл: удобно для разработки и тестов.
export const usingTurso = Boolean(config.tursoUrl);

const rawClient = createClient(
  usingTurso
    ? {
        url: config.tursoUrl,
        authToken: config.tursoAuthToken || undefined,
      }
    : { url: `file:${localFile}` },
);

function isConnectError(error) {
  const codes = new Set([
    'UND_ERR_CONNECT_TIMEOUT',
    'ECONNREFUSED',
    'ENOTFOUND',
    'EAI_AGAIN',
    'EHOSTUNREACH',
    'ENETUNREACH',
  ]);
  let current = error;
  for (let depth = 0; current && depth < 4; depth += 1) {
    if (codes.has(current.code)) return true;
    current = current.cause;
  }
  return false;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Turso может «просыпаться» после простоя: первое подключение иногда
// обрывается по таймауту. Такие ошибки безопасно повторить — запрос
// ещё не был отправлен на сервер.
async function executeWithRetry(args, attempts = 3) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await rawClient.execute(args);
    } catch (error) {
      lastError = error;
      if (!isConnectError(error) || attempt === attempts) throw error;
      await delay(250 * attempt);
    }
  }
  throw lastError;
}

export const db = {
  execute: executeWithRetry,
  batch: (...args) => rawClient.batch(...args),
  close: () => rawClient.close(),
};

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS accounts (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    uuid           TEXT    NOT NULL UNIQUE,
    username       TEXT    NOT NULL,
    username_lower TEXT    NOT NULL UNIQUE,
    email          TEXT    NOT NULL,
    email_lower    TEXT    NOT NULL UNIQUE,
    password_hash  TEXT    NOT NULL,
    role           TEXT    NOT NULL DEFAULT 'user',
    skin_hash      TEXT,
    skin_model     TEXT    NOT NULL DEFAULT 'classic',
    skin_ext       TEXT    NOT NULL DEFAULT 'png',
    cape_hash      TEXT,
    cape_ext       TEXT,
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL,
    last_login_at  INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT    PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS idx_sessions_account ON sessions(account_id)',
  `CREATE TABLE IF NOT EXISTS game_tokens (
    access_token TEXT    PRIMARY KEY,
    client_token TEXT    NOT NULL,
    account_id   INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    created_at   INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS idx_game_tokens_account ON game_tokens(account_id)',
  `CREATE TABLE IF NOT EXISTS server_joins (
    server_id  TEXT    NOT NULL,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (server_id, account_id)
  )`,
  'CREATE INDEX IF NOT EXISTS idx_server_joins_created ON server_joins(created_at)',
  // Текстуры хранятся прямо в базе: на Render Free диск временный,
  // поэтому файлы скинов и плащей иначе терялись бы вместе с ним.
  `CREATE TABLE IF NOT EXISTS textures (
    hash       TEXT    PRIMARY KEY,
    ext        TEXT    NOT NULL,
    bytes      BLOB    NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  // Пара «ключ-значение» для данных, которые должны переживать перезапуск
  // (например, RSA-ключ подписи текстур).
  `CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
];

async function ensureColumn(table, column, definition) {
  const result = await db.execute(`PRAGMA table_info(${table})`);
  const exists = result.rows.some((row) => row.name === column);
  if (!exists) {
    await db.execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export async function initDb() {
  if (!usingTurso) {
    // WAL и busy_timeout имеют смысл только для локального файла.
    await db.execute('PRAGMA journal_mode = WAL');
    await db.execute('PRAGMA busy_timeout = 5000');
  }
  try {
    await db.execute('PRAGMA foreign_keys = ON');
  } catch (error) {
    // Некоторые удалённые окружения запрещают часть PRAGMA.
    console.warn('[kosmos] PRAGMA foreign_keys недоступен:', error.message);
  }

  for (const statement of SCHEMA) {
    await db.execute(statement);
  }

  // Мягкая миграция уже существующих баз (локальных или старых Turso).
  await ensureColumn('accounts', 'skin_ext', "TEXT NOT NULL DEFAULT 'png'");
  await ensureColumn('accounts', 'cape_ext', 'TEXT');
}

export async function getSetting(key) {
  const result = await db.execute({
    sql: 'SELECT value FROM settings WHERE key = ?',
    args: [key],
  });
  return result.rows[0]?.value ?? null;
}

export async function setSetting(key, value) {
  await db.execute({
    sql: `INSERT INTO settings (key, value) VALUES (?, ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    args: [key, value],
  });
}
