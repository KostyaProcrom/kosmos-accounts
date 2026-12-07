import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { db, keysDir, texturesDir } from './db.js';
import { HttpError } from './http.js';
import { baseUrl, skinDomains } from './url.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PRIVATE_KEY_PATH = path.join(keysDir, 'textures-private.pem');
const PUBLIC_KEY_PATH = path.join(keysDir, 'textures-public.pem');

function loadOrCreateKeys() {
  if (!fs.existsSync(PRIVATE_KEY_PATH) || !fs.existsSync(PUBLIC_KEY_PATH)) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    fs.writeFileSync(PRIVATE_KEY_PATH, privateKey, { mode: 0o600 });
    fs.writeFileSync(PUBLIC_KEY_PATH, publicKey);
  }

  return {
    privateKey: fs.readFileSync(PRIVATE_KEY_PATH, 'utf8'),
    publicKey: fs.readFileSync(PUBLIC_KEY_PATH, 'utf8'),
  };
}

const keys = loadOrCreateKeys();

export function publicKeyPem() {
  return keys.publicKey;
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
    if (width !== 64 || height !== 32) {
      throw new HttpError(
        400,
        `Плащ должен быть 64×32 пикселя. Загружен: ${width}×${height}`,
      );
    }
  } else {
    throw new Error(`Unknown texture kind: ${kind}`);
  }

  return { width, height };
}

export function saveTexture(buffer) {
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');
  const filePath = path.join(texturesDir, `${hash}.png`);
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, buffer);
  }
  return hash;
}

export function textureUrl(req, hash) {
  return `${baseUrl(req)}/textures/${hash}.png`;
}

export function skinUrl(req, account) {
  return account.skin_hash ? textureUrl(req, account.skin_hash) : null;
}

export function capeUrl(req, account) {
  return account.cape_hash ? textureUrl(req, account.cape_hash) : null;
}

export function createTexturesProperty(account, req) {
  const textures = {};

  if (account.skin_hash) {
    textures.SKIN = {
      url: textureUrl(req, account.skin_hash),
      metadata: { model: account.skin_model === 'slim' ? 'slim' : 'classic' },
    };
  }

  if (account.cape_hash) {
    textures.CAPE = {
      url: textureUrl(req, account.cape_hash),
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
    .sign('sha1', Buffer.from(value, 'utf8'), keys.privateKey)
    .toString('base64');

  return { name: 'textures', value, signature };
}

/**
 * Удаляет файлы текстур, на которые больше не ссылается ни один аккаунт.
 */
export function gcTextures() {
  try {
    const rows = db
      .prepare(
        `SELECT skin_hash AS hash FROM accounts WHERE skin_hash IS NOT NULL
         UNION
         SELECT cape_hash AS hash FROM accounts WHERE cape_hash IS NOT NULL`,
      )
      .all();
    const referenced = new Set(rows.map((row) => row.hash));

    for (const file of fs.readdirSync(texturesDir)) {
      if (!file.endsWith('.png')) continue;
      const hash = file.slice(0, -4);
      if (!referenced.has(hash)) {
        fs.rmSync(path.join(texturesDir, file), { force: true });
      }
    }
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
    signaturePublickey: keys.publicKey,
  };
}
