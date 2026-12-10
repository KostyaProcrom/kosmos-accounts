import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseGIF, decompressFrames } from 'gifuct-js';
import { PNG } from 'pngjs';
import { config } from './config.js';
import { db, getSetting, keysDir, setSetting } from './db.js';
import { HttpError } from './http.js';
import { baseUrl, skinDomains } from './url.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const GIF_SIGNATURES = ['GIF87a', 'GIF89a'];
const PRIVATE_KEY_PATH = path.join(keysDir, 'textures-private.pem');
const PUBLIC_KEY_PATH = path.join(keysDir, 'textures-public.pem');

const PRIVATE_KEY_SETTING = 'textures_private_key';
const PUBLIC_KEY_SETTING = 'textures_public_key';

// Клиент Minecraft рендерит плащи только из PNG 64×32 и кэширует их в
// assets/capes. Для игры готовим производную текстуру именно в этом формате:
// у GIF берём первый кадр, большие PNG (HD) уменьшаем. На сайте при этом
// остаётся оригинал — анимация или HD-версия.
const GAME_CAPE_WIDTH = 64;
const GAME_CAPE_HEIGHT = 32;

// sourceHash -> hash текстуры, которую получает игра.
const gameCapeCache = new Map();

export function gameCapeHash(sourceHash) {
  return crypto.createHash('sha256').update(`kosmos-cape-game:${sourceHash}`).digest('hex');
}

let keys = null;

function ensureKeys() {
  if (!keys) {
    throw new Error('Текстуры не инициализированы: вызовите initTextures()');
  }
  return keys;
}

// Ключи подписи живут в базе, а не на диске: на Render Free файловая
// система временная, и после перезапуска подпись перестала бы совпадать
// с опубликованным публичным ключом.
export async function initTextures() {
  const privatePem = await getSetting(PRIVATE_KEY_SETTING);
  const publicPem = await getSetting(PUBLIC_KEY_SETTING);

  if (privatePem && publicPem) {
    keys = { privateKey: privatePem, publicKey: publicPem };
    return;
  }

  let pair;
  if (fs.existsSync(PRIVATE_KEY_PATH) && fs.existsSync(PUBLIC_KEY_PATH)) {
    // Переносим ключи, созданные старой версией на локальном диске.
    pair = {
      privateKey: fs.readFileSync(PRIVATE_KEY_PATH, 'utf8'),
      publicKey: fs.readFileSync(PUBLIC_KEY_PATH, 'utf8'),
    };
  } else {
    const generated = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    pair = { privateKey: generated.privateKey, publicKey: generated.publicKey };
  }

  await setSetting(PRIVATE_KEY_SETTING, pair.privateKey);
  await setSetting(PUBLIC_KEY_SETTING, pair.publicKey);
  keys = pair;
}

export function publicKeyPem() {
  return ensureKeys().publicKey;
}

const CAPE_MIN_WIDTH = 64;
const CAPE_MAX_WIDTH = 512;

// Плащ — это атлас 2:1. Стандарт 64×32, максимум 512×256.
// Пропорция сохраняет расположение областей при любом масштабе.
function validateCapeDimensions(width, height) {
  const proportional = width === height * 2;
  const inRange =
    width >= CAPE_MIN_WIDTH &&
    width <= CAPE_MAX_WIDTH &&
    height >= CAPE_MIN_WIDTH / 2 &&
    height <= CAPE_MAX_WIDTH / 2;

  if (!proportional || !inRange) {
    throw new HttpError(
      400,
      `Плащ должен быть пропорции 2:1, от 64×32 до 512×256. Загружен: ${width}×${height}`,
    );
  }
}

export function detectImageFormat(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 6) return null;
  if (buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return 'png';
  const signature = buffer.toString('ascii', 0, 6);
  if (GIF_SIGNATURES.includes(signature)) return 'gif';
  return null;
}

export function validateGif(buffer, kind) {
  if (detectImageFormat(buffer) !== 'gif') {
    throw new HttpError(400, 'Файл должен быть в формате GIF');
  }
  if (buffer.length < 13) {
    throw new HttpError(400, 'Файл повреждён или не является GIF-изображением');
  }

  const width = buffer.readUInt16LE(6);
  const height = buffer.readUInt16LE(8);

  if (kind === 'cape') {
    validateCapeDimensions(width, height);
  } else {
    throw new Error(`GIF поддерживается только для плаща, не для ${kind}`);
  }

  return { width, height };
}

export function validatePng(buffer, kind) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 33) {
    throw new HttpError(400, 'Файл повреждён или не является PNG-изображением');
  }
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new HttpError(400, 'Файл должен быть в формате PNG');
  }

  const chunkLength = buffer.readUInt32BE(8);
  const chunkType = buffer.toString('ascii', 12, 16);
  if (chunkLength !== 13 || chunkType !== 'IHDR') {
    throw new HttpError(400, 'Некорректный PNG-файл');
  }

  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);

  if (kind === 'skin') {
    if (width !== 64 || height !== 64) {
      throw new HttpError(
        400,
        `Скин должен быть 64×64 пикселей. Загружен: ${width}×${height}`,
      );
    }
  } else if (kind === 'cape') {
    validateCapeDimensions(width, height);
  } else {
    throw new Error(`Unknown texture kind: ${kind}`);
  }

  return { width, height };
}

function normalizeExtension(extension) {
  return extension === 'gif' ? 'gif' : 'png';
}

export async function saveTexture(buffer, extension = 'png') {
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');
  await saveTextureAs(hash, buffer, extension);
  return hash;
}

async function saveTextureAs(hash, buffer, extension = 'png') {
  const ext = normalizeExtension(extension);
  await db.execute({
    sql: `INSERT INTO textures (hash, ext, bytes, created_at)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(hash) DO UPDATE SET ext = excluded.ext, bytes = excluded.bytes`,
    args: [hash, ext, buffer, Date.now()],
  });
  return hash;
}

function toBuffer(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (value instanceof ArrayBuffer) return Buffer.from(new Uint8Array(value));
  if (Array.isArray(value)) return Buffer.from(value);
  if (value == null) return Buffer.alloc(0);
  return Buffer.from(String(value), 'binary');
}

export async function getTexture(hash) {
  if (!hash || !/^[a-f0-9]{64}$/.test(hash)) return null;
  const result = await db.execute({
    sql: 'SELECT ext, bytes FROM textures WHERE hash = ?',
    args: [hash],
  });
  const row = result.rows[0];
  if (!row) return null;
  return { ext: row.ext === 'gif' ? 'gif' : 'png', bytes: toBuffer(row.bytes) };
}

export function textureUrl(req, hash, extension = 'png') {
  return `${baseUrl(req)}/textures/${hash}.${normalizeExtension(extension)}`;
}

function gifFirstFrameToPng(buffer) {
  const arrayBuffer = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  const gif = parseGIF(arrayBuffer);
  const frames = decompressFrames(gif, true);
  if (!frames.length) throw new Error('GIF не содержит кадров');

  const width = gif.lsd.width;
  const height = gif.lsd.height;
  const canvas = new Uint8ClampedArray(width * height * 4);
  const frame = frames[0];
  const { top, left, width: frameWidth, height: frameHeight } = frame.dims;

  for (let y = 0; y < frameHeight; y += 1) {
    for (let x = 0; x < frameWidth; x += 1) {
      const dx = left + x;
      const dy = top + y;
      if (dx < 0 || dy < 0 || dx >= width || dy >= height) continue;
      const src = (y * frameWidth + x) * 4;
      const dst = (dy * width + dx) * 4;
      canvas[dst] = frame.patch[src];
      canvas[dst + 1] = frame.patch[src + 1];
      canvas[dst + 2] = frame.patch[src + 2];
      canvas[dst + 3] = frame.patch[src + 3];
    }
  }

  const png = new PNG({ width, height });
  png.data = Buffer.from(canvas.buffer);
  return PNG.sync.write(png);
}

function downscaleToGameCape(image) {
  const { width, height, data } = image;
  const out = Buffer.alloc(GAME_CAPE_WIDTH * GAME_CAPE_HEIGHT * 4);

  for (let y = 0; y < GAME_CAPE_HEIGHT; y += 1) {
    const sy = Math.min(height - 1, Math.floor((y * height) / GAME_CAPE_HEIGHT));
    for (let x = 0; x < GAME_CAPE_WIDTH; x += 1) {
      const sx = Math.min(width - 1, Math.floor((x * width) / GAME_CAPE_WIDTH));
      const src = (sy * width + sx) * 4;
      const dst = (y * GAME_CAPE_WIDTH + x) * 4;
      out[dst] = data[src];
      out[dst + 1] = data[src + 1];
      out[dst + 2] = data[src + 2];
      out[dst + 3] = data[src + 3];
    }
  }

  const png = new PNG({ width: GAME_CAPE_WIDTH, height: GAME_CAPE_HEIGHT });
  png.data = out;
  return PNG.sync.write(png);
}

/**
 * Возвращает hash PNG-текстуры плаща, которую поймёт игра (64×32).
 * Для обычного PNG 64×32 это исходный hash, для GIF и HD-PNG — производный.
 */
export async function ensureGameCape(account) {
  if (!account?.cape_hash) return null;

  const sourceHash = account.cape_hash;
  const sourceExt = account.cape_ext || 'png';
  const cached = gameCapeCache.get(sourceHash);
  if (cached) return cached;

  const derived = gameCapeHash(sourceHash);
  if (await getTexture(derived)) {
    gameCapeCache.set(sourceHash, derived);
    return derived;
  }

  const source = await getTexture(sourceHash);
  if (!source) return null;

  let image;
  try {
    const pngBytes = source.ext === 'gif' ? gifFirstFrameToPng(source.bytes) : source.bytes;
    image = PNG.sync.read(pngBytes);
  } catch (error) {
    console.error('[kosmos] Не удалось прочитать текстуру плаща:', error);
    return null;
  }

  if (
    source.ext === 'png' &&
    image.width === GAME_CAPE_WIDTH &&
    image.height === GAME_CAPE_HEIGHT
  ) {
    gameCapeCache.set(sourceHash, sourceHash);
    return sourceHash;
  }

  try {
    const png = downscaleToGameCape({
      width: image.width,
      height: image.height,
      data: image.data,
    });
    await saveTextureAs(derived, png, 'png');
    gameCapeCache.set(sourceHash, derived);
    return derived;
  } catch (error) {
    console.error('[kosmos] Не удалось подготовить плащ для игры:', error);
    return null;
  }
}

/**
 * При старте готовит игровые версии для всех загруженных плащей.
 */
export async function initGameCapes() {
  try {
    const result = await db.execute(
      'SELECT id, username, cape_hash, cape_ext FROM accounts WHERE cape_hash IS NOT NULL',
    );
    for (const account of result.rows) {
      await ensureGameCape(account);
    }
  } catch (error) {
    console.error('[kosmos] Не удалось подготовить плащи для игры:', error);
  }
}

export function skinUrl(req, account) {
  return account.skin_hash
    ? textureUrl(req, account.skin_hash, account.skin_ext || 'png')
    : null;
}

export function capeUrl(req, account) {
  return account.cape_hash
    ? textureUrl(req, account.cape_hash, account.cape_ext || 'png')
    : null;
}

export async function createTexturesProperty(account, req) {
  const textures = {};

  if (account.skin_hash) {
    textures.SKIN = {
      url: textureUrl(req, account.skin_hash, account.skin_ext || 'png'),
      metadata: { model: account.skin_model === 'slim' ? 'slim' : 'classic' },
    };
  }

  const capeHash = await ensureGameCape(account);
  if (capeHash) {
    textures.CAPE = {
      url: textureUrl(req, capeHash, 'png'),
    };
  }

  const payload = {
    timestamp: Date.now(),
    profileId: account.uuid.replace(/-/g, ''),
    profileName: account.username,
    textures,
  };

  const value = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
  const signature = crypto
    .sign('sha1', Buffer.from(value, 'utf8'), ensureKeys().privateKey)
    .toString('base64');

  return { name: 'textures', value, signature };
}

/**
 * Удаляет текстуры, на которые больше не ссылается ни один аккаунт.
 */
export async function gcTextures() {
  try {
    const result = await db.execute('SELECT skin_hash, cape_hash, cape_ext FROM accounts');
    const keep = new Set();

    for (const row of result.rows) {
      if (row.skin_hash) keep.add(row.skin_hash);
      if (row.cape_hash) {
        keep.add(row.cape_hash);
        keep.add(gameCapeHash(row.cape_hash));
      }
    }

    if (keep.size === 0) {
      await db.execute('DELETE FROM textures');
      return;
    }

    const hashes = [...keep];
    const placeholders = hashes.map(() => '?').join(',');
    await db.execute({
      sql: `DELETE FROM textures WHERE hash NOT IN (${placeholders})`,
      args: hashes,
    });
  } catch (error) {
    console.error('[kosmos] Ошибка очистки текстур:', error);
  }
}

export function metadata(req) {
  return {
    meta: {
      serverName: config.serverName,
      implementationName: 'Kosmos Accounts',
      implementationVersion: '1.0.0',
      links: {
        homepage: baseUrl(req),
        register: `${baseUrl(req)}/register`,
      },
      'feature.non_email_login': true,
    },
    skinDomains: skinDomains(req),
    signaturePublickey: ensureKeys().publicKey,
  };
}
