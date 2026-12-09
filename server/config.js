import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

function cleanUrl(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

export const config = {
  rootDir,
  publicDir: path.join(rootDir, 'public'),
  dataDir: process.env.KOSMOS_DATA_DIR
    ? path.resolve(process.env.KOSMOS_DATA_DIR)
    : path.join(rootDir, 'data'),

  host: process.env.HOST || '0.0.0.0',
  port: Number(process.env.PORT || 3000),

  // Публичный адрес сервера. Если не задан — вычисляется из запроса.
  // Для игры по локальной сети задайте, например: http://192.168.1.10:3000.
  // RENDER_EXTERNAL_URL подставляется автоматически на хостинге Render.
  publicUrl: cleanUrl(process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL),

  // Дополнительные домены, с которых клиенту разрешено грузить текстуры.
  extraSkinDomains: String(process.env.SKIN_DOMAINS || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean),

  serverName: process.env.SERVER_NAME || 'Kosmos',

  // Постоянное хранилище Turso (libSQL). Если не задано — локальный файл.
  // TURSO_DATABASE_URL выглядит как libsql://<db>-<user>.turso.io
  tursoUrl: String(process.env.TURSO_DATABASE_URL || '').trim(),
  tursoAuthToken: String(process.env.TURSO_AUTH_TOKEN || '').trim(),

  // Владельцы проекта получают роль owner и галочку рядом с ником.
  // Список можно переопределить через запятую: OWNER_USERNAMES=KostyaKosmos,Friend
  // Роль вычисляется по нику, поэтому не теряется при сбросе базы на Render.
  ownerUsernames: String(process.env.OWNER_USERNAMES || 'KostyaKosmos')
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean),
  sessionCookie: 'kosmos_session',
  sessionTtlMs: 30 * 24 * 60 * 60 * 1000,
  // HD-плащи 512×256 и анимированные GIF бывают крупнее 1 МБ.
  maxUploadBytes: 5 * 1024 * 1024,
};
