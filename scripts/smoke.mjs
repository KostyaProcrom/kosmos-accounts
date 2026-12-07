import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const base = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const username = `Test${Date.now().toString().slice(-7)}`;
const email = `${username.toLowerCase()}@example.com`;
const password = 'Kosmos12345';

let cookie = '';

function assert(condition, message) {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`ok — ${message}`);
}

async function request(pathname, options = {}) {
  const headers = { Accept: 'application/json', ...(options.headers || {}) };
  if (cookie) headers.Cookie = cookie;
  if (options.json !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(`${base}${pathname}`, {
    method: options.method || 'GET',
    headers,
    body: options.json !== undefined ? JSON.stringify(options.json) : options.body,
  });

  const setCookie = response.headers.getSetCookie?.() || [];
  if (setCookie.length > 0) {
    const sessionCookie = setCookie.find((item) => item.startsWith('kosmos_session='));
    if (sessionCookie) cookie = sessionCookie.split(';')[0];
  }

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return { status: response.status, data, headers: response.headers };
}

console.log(`Kosmos smoke test: ${base}\n`);

// 1. Регистрация
const register = await request('/api/register', {
  method: 'POST',
  json: { username, email, password },
});
assert(register.status === 201, `регистрация (${register.status})`);
assert(register.data.account?.username === username, 'в ответе верный никнейм');
assert(Boolean(cookie), 'выдана HttpOnly-сессия');

const account = register.data.account;

// 2. Профиль
const me = await request('/api/me');
assert(me.status === 200 && me.data.account?.uuid === account.uuid, 'GET /api/me');

// 3. Загрузка скина
const skinBuffer = fs.readFileSync(path.join(rootDir, 'public', 'assets', 'img', 'demo-skin.png'));
const skinUpload = await request('/api/skin?model=slim', {
  method: 'POST',
  headers: { 'Content-Type': 'image/png' },
  body: skinBuffer,
});
assert(skinUpload.status === 200, 'загрузка скина');
assert(skinUpload.data.account?.hasSkin === true, 'скин отмечен в профиле');
assert(skinUpload.data.account?.skinModel === 'slim', 'модель скина slim сохранена');

const skinUrl = skinUpload.data.account.skinUrl;
const skinResponse = await fetch(skinUrl);
assert(skinResponse.status === 200, 'скин доступен по URL');
assert(skinResponse.headers.get('content-type') === 'image/png', 'скин отдаётся как image/png');
const skinBytes = Buffer.from(await skinResponse.arrayBuffer());
assert(skinBytes.equals(skinBuffer), 'байты скина совпадают');

// 4. Загрузка плаща
const capeBuffer = fs.readFileSync(path.join(rootDir, 'public', 'assets', 'img', 'demo-cape.png'));
const capeUpload = await request('/api/cape', {
  method: 'POST',
  headers: { 'Content-Type': 'image/png' },
  body: capeBuffer,
});
assert(capeUpload.status === 200 && capeUpload.data.account?.hasCape, 'загрузка плаща');

// 5. Неверный формат
const invalidSkin = await request('/api/skin', {
  method: 'POST',
  headers: { 'Content-Type': 'image/png' },
  body: Buffer.from('not a png'),
});
assert(invalidSkin.status === 400, 'некорректный PNG отклонён');

// 6. Смена модели
const modelUpdate = await request('/api/skin/model', {
  method: 'POST',
  json: { model: 'classic' },
});
assert(
  modelUpdate.status === 200 && modelUpdate.data.account?.skinModel === 'classic',
  'переключение модели скина',
);

// 7. Метаданные Yggdrasil
const metadata = await request('/api/yggdrasil');
assert(metadata.status === 200, 'metadata authlib-injector');
assert(metadata.data.meta?.serverName === 'Kosmos', 'metadata: serverName');
assert(Array.isArray(metadata.data.skinDomains), 'metadata: skinDomains');
assert(metadata.data.signaturePublickey?.includes('BEGIN PUBLIC KEY'), 'metadata: публичный ключ');

// 8. Профиль Minecraft + подпись текстур
const compactUuid = account.uuid.replace(/-/g, '');
const profile = await request(`/sessionserver/session/minecraft/profile/${compactUuid}?unsigned=false`);
assert(profile.status === 200, 'sessionserver profile');
assert(profile.data.name === username, 'профиль: никнейм');
assert(profile.data.properties?.[0]?.name === 'textures', 'профиль: свойство textures');

const property = profile.data.properties[0];
const verified = crypto.verify(
  'sha1',
  Buffer.from(property.value, 'utf8'),
  metadata.data.signaturePublickey,
  Buffer.from(property.signature, 'base64'),
);
assert(verified, 'подпись textures валидна');

const texturesPayload = JSON.parse(Buffer.from(property.value, 'base64').toString('utf8'));
assert(texturesPayload.profileId === compactUuid, 'textures: profileId');
assert(texturesPayload.textures.SKIN?.metadata?.model === 'classic', 'textures: модель скина');
assert(Boolean(texturesPayload.textures.CAPE?.url), 'textures: URL плаща');

const unsignedProfile = await request(
  `/sessionserver/session/minecraft/profile/${compactUuid}?unsigned=true`,
);
assert(!unsignedProfile.data.properties[0].signature, 'unsigned=true убирает подпись');

// 9. Аутентификация Yggdrasil
const auth = await request('/authserver/authenticate', {
  method: 'POST',
  json: { username, password, clientToken: 'smoke-client', requestUser: true },
});
assert(auth.status === 200, 'authserver/authenticate');
assert(auth.data.accessToken && auth.data.clientToken === 'smoke-client', 'выдан accessToken');
assert(auth.data.selectedProfile?.id === compactUuid, 'selectedProfile совпадает');
assert(auth.data.user?.username === username, 'requestUser вернул пользователя');

const accessToken = auth.data.accessToken;

const validate = await request('/authserver/validate', {
  method: 'POST',
  json: { accessToken, clientToken: 'smoke-client' },
});
assert(validate.status === 204, 'authserver/validate');

const refresh = await request('/authserver/refresh', {
  method: 'POST',
  json: { accessToken, clientToken: 'smoke-client' },
});
assert(
  refresh.status === 200 && refresh.data.accessToken === accessToken,
  'authserver/refresh',
);

const invalidAuth = await request('/authserver/authenticate', {
  method: 'POST',
  json: { username, password: 'WrongPassword1' },
});
assert(invalidAuth.status === 403, 'неверный пароль отклонён');

// 10. join + hasJoined
const join = await request('/sessionserver/session/minecraft/join', {
  method: 'POST',
  json: { accessToken, selectedProfile: compactUuid, serverId: 'smoke-server' },
});
assert(join.status === 204, 'sessionserver join');

const hasJoined = await request(
  `/sessionserver/session/minecraft/hasJoined?username=${username}&serverId=smoke-server`,
);
assert(hasJoined.status === 200, 'sessionserver hasJoined');
assert(hasJoined.data.name === username, 'hasJoined вернул профиль');

const byName = await request(`/api/profiles/minecraft/${username}`);
assert(byName.status === 200 && byName.data[0]?.name === username, 'profiles/minecraft');

// 11. Смена пароля
const newPassword = 'Kosmos54321';
const passwordChange = await request('/api/password', {
  method: 'POST',
  json: { currentPassword: password, newPassword },
});
assert(passwordChange.status === 200, 'смена пароля');

const oldLogin = await request('/api/login', {
  method: 'POST',
  json: { login: username, password },
});
assert(oldLogin.status === 401, 'старый пароль больше не работает');

// 12. Удаление аккаунта
const remove = await request('/api/account', {
  method: 'DELETE',
  json: { password: newPassword },
});
assert(remove.status === 200, 'удаление аккаунта');

const profileAfterDelete = await request(
  `/sessionserver/session/minecraft/profile/${compactUuid}`,
);
assert(profileAfterDelete.status === 204, 'профиль удалён из API');

const skinAfterDelete = await fetch(skinUrl);
assert(skinAfterDelete.status === 404, 'файл скина удалён сборщиком мусора');

console.log('\nВсе проверки пройдены ✔');
