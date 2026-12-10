# Kosmos — аккаунты Minecraft со скинами и плащами

Самодостаточная система аккаунтов для Minecraft: регистрация и вход на сайте,
управление профилем, загрузка скинов и плащей, а также Yggdrasil API,
совместимый с [authlib-injector](https://github.com/yushijinhun/authlib-injector)
и лаунчерами, которые его поддерживают.

Проект работает без npm-зависимостей: только встроенные модули Node.js
(`node:http`, `node:sqlite`, `node:crypto`, ESM).

Репозиторий: <https://github.com/KostyaProcrom/kosmos-accounts>

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/KostyaProcrom/kosmos-accounts)

## Возможности

- Регистрация и вход по никнейму или почте, пароли хранятся как scrypt-хэши.
- Профиль: UUID, дата регистрации, роль, вход и выход, смена пароля,
  удаление аккаунта вместе с текстурами и токенами.
- Загрузка скина (PNG 64×64) и плаща (PNG или GIF от 64×32 до 512×256) с проверкой формата и размера.
- Анимированные GIF-плащи: анимация работает в браузере (3D-просмотр и превью).
- Модели скина `classic` и `slim`, удаление текстур.
- Роли `user`, `admin`, `owner`, зелёные галочки и админ-панель `/admin`.
- Интерактивный 3D-просмотр персонажа прямо в браузере (CSS 3D, без Three.js).
- Yggdrasil API: `authenticate`, `refresh`, `validate`, `invalidate`, `signout`,
  профиль с подписанным свойством `textures`, `join`, `hasJoined`,
  поиск профилей по нику.
- Текстуры подписываются RSA-SHA1; публичный ключ отдаётся в метаданных.
- Тёмный «космический» интерфейс на русском, адаптивная вёрстка.
- Ограничение частоты попыток входа/регистрации, проверка `Origin`,
  security-заголовки и CSP без внешних ресурсов.

## Требования

- Node.js **22.5+** (используется встроенный `node:sqlite`).
- Свободный порт `3000` (по умолчанию).

## Быстрый старт

```powershell
node server/index.js
```

или:

```powershell
npm start
```

Откройте <http://localhost:3000>, создайте аккаунт и загрузите текстуры
в профиле.

> Если PowerShell блокирует `npm.ps1` политикой выполнения, используйте
> `node server/index.js` напрямую или `npm.cmd start`.

Для разработки с автоперезапуском:

```powershell
npm run dev
```

Проверка API целиком (создаёт и удаляет тестовый аккаунт):

```powershell
npm run smoke
```

## Публикация на Render

В репозитории есть готовый Blueprint `render.yaml` для бесплатного
веб-сервиса Node.js с health-check `/api/config`.

1. Откройте [Deploy to Render](https://render.com/deploy?repo=https://github.com/KostyaProcrom/kosmos-accounts)
   или в [Render](https://dashboard.render.com/) выберите **New → Blueprint**.
2. Подключите репозиторий `KostyaProcrom/kosmos-accounts` — Render прочитает
   `render.yaml`.
3. Нажмите **Apply**. После сборки сайт будет доступен по адресу
   `https://kosmos-accounts.onrender.com` (имя может отличаться).

Если создаёте сервис вручную: **Web Services → New Web Service**, runtime
Node, build `npm install --omit=dev`, start `node server/index.js`,
instance type **Free**.

Важно: на бесплатном плане Render нет постоянного диска, а сервис засыпает
после простоя. Поэтому аккаунты, сессии и текстуры хранятся во внешней базе
Turso (libSQL) — она бесплатна и переживает перезапуски Render.

1. Создайте базу на [turso.tech](https://turso.tech) или через CLI:
   `turso db create kosmos`.
2. Получите адрес и токен: `turso db show kosmos --url` и
   `turso db tokens create kosmos`.
3. В Render откройте **Environment** и добавьте переменные
   `TURSO_DATABASE_URL` и `TURSO_AUTH_TOKEN`, затем перезапустите сервис.

Без этих переменных сервер использует локальный файл `data/kosmos.db` —
это удобно для разработки, но на Render Free данные будут теряться.

`PUBLIC_URL` на Render можно не задавать: сервер автоматически использует
`RENDER_EXTERNAL_URL`. Если подключили свой домен, задайте `PUBLIC_URL`
вручную, чтобы ссылки на текстуры и метаданные были правильными.

GitHub Pages для этого проекта не подходит: он умеет отдавать только статику,
а Kosmos требует Node.js-сервер для Yggdrasil API, сессий и базы данных.

## Настройка

Параметры задаются переменными окружения:

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `PORT` | `3000` | Порт HTTP-сервера. |
| `HOST` | `0.0.0.0` | Интерфейс, на котором слушает сервер. |
| `PUBLIC_URL` | вычисляется из запроса | Публичный адрес сайта, например `https://kosmos.example.com`. Важен для ссылок на текстуры и метаданных при игре по сети. |
| `KOSMOS_DATA_DIR` | `./data` | Каталог для локальной базы и временных файлов (когда Turso не настроен). |
| `TURSO_DATABASE_URL` | пусто | URL базы Turso/libSQL (`libsql://...`). Если задан, данные хранятся в облаке. |
| `TURSO_AUTH_TOKEN` | пусто | Токен доступа к Turso. |
| `SKIN_DOMAINS` | пусто | Дополнительные домены через запятую, с которых клиенту разрешено загружать текстуры. |
| `SERVER_NAME` | `Kosmos` | Имя сервера в метаданных authlib-injector. |
| `OWNER_USERNAMES` | `KostyaKosmos` | Ники владельцев через запятую. Получают роль `owner` и галочку в интерфейсе. Роль привязана к нику, поэтому не теряется при сбросе базы. |

Пример для запуска в локальной сети:

```powershell
$env:PUBLIC_URL = "http://192.168.1.10:3000"
$env:HOST = "0.0.0.0"
node server/index.js
```

Если сервер стоит за reverse proxy, `PUBLIC_URL` лучше задать явно.
Без него адрес вычисляется из заголовков `X-Forwarded-Proto` и
`X-Forwarded-Host` (или `Host`).

## Роли и права

Иерархия: `user < admin < owner`. Подтверждённые роли получают зелёную
галочку рядом с ником.

| Роль | Права |
| --- | --- |
| `user` | Только собственный аккаунт: скин, плащ, пароль. |
| `admin` | `admin.access`, `stats.view`, `accounts.view`, `accounts.role`, `accounts.delete`. Управляет игроками и другими админами, но не владельцами. |
| `owner` | Все права без ограничений: выдаёт любые роли, удаляет любые аккаунты. |

Админ-панель доступна по адресу `/admin` (ссылка появляется в профиле).
Владелец определяется по `OWNER_USERNAMES`, поэтому после сброса базы
роль `owner` восстанавливается автоматически при повторной регистрации.
Роль `admin` выдаётся в админ-панели.

## Подключение Minecraft

1. Зарегистрируйтесь на сайте и загрузите скин/плащ.
2. Укажите в authlib-injector или лаунчере адрес API:

   ```text
   http://localhost:3000/api/yggdrasil
   ```

3. Запустите клиент с агентом:

   ```text
   java -javaagent:authlib-injector.jar=http://localhost:3000/api/yggdrasil -jar client.jar
   ```

4. Входите в игру по **никнейму** и паролю Kosmos (почта в игре не используется).

Метаданные доступны по `/api/yggdrasil`, а также по корню `/`, если запросить
его с `Accept: application/json` без `text/html`. Сервер также отвечает
на корневые Yggdrasil-пути `/authserver/...` и `/sessionserver/...` — это удобно,
если клиент ожидает API в корне домена.

## API

### Веб-API

Все изменяющие запросы требуют совпадения `Origin` с адресом сайта.
Сессия передаётся в HttpOnly-cookie `kosmos_session`.

| Метод | Путь | Описание |
| --- | --- | --- |
| `POST` | `/api/register` | Регистрация: `username`, `email`, `password`. |
| `POST` | `/api/login` | Вход: `login` (ник или почта), `password`. |
| `POST` | `/api/logout` | Выход, удаление сессии. |
| `GET` | `/api/me` | Текущий аккаунт и настройки сервера. |
| `GET` | `/api/config` | Публичная конфигурация и статистика. |
| `GET` | `/api/stats` | Алиас `/api/config`. |
| `POST` | `/api/skin?model=classic\|slim` | Загрузка скина: тело запроса — PNG. |
| `DELETE` | `/api/skin` | Удалить скин. |
| `POST` | `/api/skin/model` | Сменить модель: `{ "model": "slim" }`. |
| `POST` | `/api/cape` | Загрузка плаща: тело запроса — PNG или GIF (пропорция 2:1, от 64×32 до 512×256). |
| `DELETE` | `/api/cape` | Удалить плащ. |
| `POST` | `/api/password` | Смена пароля: `currentPassword`, `newPassword`. Завершает другие сессии. |
| `DELETE` | `/api/account` | Удаление аккаунта: `{ "password": "..." }`. |
| `GET` | `/api/admin/overview` | Список аккаунтов и статистика. Требует `admin.access`. |
| `POST` | `/api/admin/role` | Смена роли: `{ "uuid": "...", "role": "admin" }`. |
| `DELETE` | `/api/admin/accounts/:uuid` | Удаление аккаунта администратором или владельцем. |

### Yggdrasil API

Доступен с префиксом `/api/yggdrasil` и по корневым путям.

| Метод | Путь | Описание |
| --- | --- | --- |
| `GET` | `/` | Метаданные: `serverName`, `signaturePublickey`, `skinDomains`. |
| `POST` | `/authserver/authenticate` | Вход по нику и паролю, выдача `accessToken`. |
| `POST` | `/authserver/refresh` | Обновление токена. |
| `POST` | `/authserver/validate` | Проверка токена. |
| `POST` | `/authserver/invalidate` | Аннулирование токена. |
| `POST` | `/authserver/signout` | Выход из игровых сессий. |
| `GET` | `/sessionserver/session/minecraft/profile/:uuid` | Профиль и подписанные текстуры (`?unsigned=true` — без подписи). |
| `POST` | `/sessionserver/session/minecraft/join` | Привязка игрока к серверу. |
| `GET` | `/sessionserver/session/minecraft/hasJoined` | Проверка входа игрока на сервер. |
| `GET` | `/api/profiles/minecraft/:name` | Поиск профиля по нику. |

Ответы содержат заголовок `X-Authlib-Injector-API-Location`, указывающий на
`/api/yggdrasil`.

## Структура проекта

```text
.
├─ server/
│  ├─ index.js            HTTP-сервер, маршрутизация, статика, очистка
│  ├─ config.js           переменные окружения
│  ├─ db.js               SQLite-схема и каталоги данных
│  ├─ store.js            запросы к базе
│  ├─ auth.js             сессии, игровые токены, rate limit
│  ├─ passwords.js        scrypt-хэширование
│  ├─ textures.js         проверка PNG/GIF, подпись, хранение, GC
│  ├─ http.js             JSON/тело запроса, ошибки, security-заголовки
│  ├─ validation.js       ник, почта, пароль
│  ├─ url.js              публичный адрес и skinDomains
│  └─ routes/
│     ├─ web.js           веб-API и профиль
│     └─ yggdrasil.js     Yggdrasil / authlib-injector
├─ public/
│  ├─ index.html          лендинг
│  ├─ login.html          вход
│  ├─ register.html       регистрация
│  ├─ profile.html        профиль
│  ├─ 404.html            страница ошибки
│  └─ assets/
│     ├─ css/style.css    тема и адаптивная вёрстка
│     ├─ js/              api, ui, 3D-просмотр, скрипты страниц
│     └─ img/             демо-скин и демо-плащ
├─ scripts/
│  ├─ smoke.mjs           сквозная проверка API
│  └─ generate-assets.mjs генератор демо-текстур (`npm run assets`)
└─ data/                  создаётся при запуске (в .gitignore)
   └─ kosmos.db           локальная SQLite (если Turso не настроен)
```

## Данные и резервное копирование

При первом запуске создаются таблицы в Turso (или в локальном
`data/kosmos.db`, если `TURSO_DATABASE_URL` не задан). RSA-ключ подписи и
текстуры хранятся в базе, поэтому переживают перезапуски Render.

Для резервной копии Turso используйте `turso db shell kosmos .dump > backup.sql`.
При локальном запуске достаточно сохранить `data/kosmos.db`. Ключ подписи
лежит в таблице `settings`; после его потери старые подписи текстур перестанут
проверяться клиентами, пока профили не будут обновлены.

Текстуры хранятся по SHA-256 и переиспользуются; неиспользуемые записи
удаляются сборщиком мусора при удалении скина/плаща или аккаунта.

## Безопасность

- Пароли: scrypt со случайной солью, сравнение через `timingSafeEqual`.
- Веб-сессии: случайный токен, в базе хранится только его хэш; cookie
  `HttpOnly`, `SameSite=Lax`, срок жизни 30 дней.
- Игровые токены Yggdrasil хранятся отдельно от веб-сессий.
- Ограничение частоты: вход, регистрация и Yggdrasil-аутентификация.
- Проверка `Origin` для изменяющих запросов веб-API.
- Загрузки: PNG для скина, PNG или GIF для плаща; проверка сигнатуры и размеров,
  лимит 5 МБ.
- CSP и security-заголовки; внешних CDN и скриптов нет.
- Для публичного размещения используйте HTTPS через reverse proxy и задайте
  `PUBLIC_URL` с `https://`.

## Ограничения

- Поддерживаются только современные скины 64×64 и плащи с пропорцией 2:1
  от 64×32 до 512×256; старый формат 64×32 для скинов не принимается.
- Нет подтверждения почты и восстановления пароля — это осознанный минимум;
  для продакшена их стоит добавить.
- Анимированный GIF-плащ анимирован только на сайте. Для игры сервер всегда
  отдаёт статичный PNG 64×32: у GIF — первый кадр, у HD-PNG — уменьшенная копия.
- База рассчитана на один экземпляр сервера; для нескольких экземпляров
  понадобятся общие сессии и лимиты запросов.

## Лицензия

Проект создан как учебная/стартовая система аккаунтов. Лицензия не задана —
добавьте её перед публикацией.
