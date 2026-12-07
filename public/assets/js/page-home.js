import { getConfig } from './api.js';
import { initShell, qs, qsa } from './ui.js';
import { SkinViewer } from './skin3d.js';

const me = await initShell();

const viewerHost = qs('#heroViewer');
if (viewerHost) {
  new SkinViewer(viewerHost, {
    skinUrl: '/assets/img/demo-skin.png',
    capeUrl: '/assets/img/demo-cape.png',
    model: 'classic',
    interactive: true,
    autoRotate: true,
    maxUnit: 11,
    emptyTitle: 'Демо-персонаж',
    emptyText: 'Загрузите скин в профиле — и здесь появится ваш герой.',
  });
}

if (me.account) {
  const primary = qs('[data-hero-primary]');
  if (primary) {
    primary.textContent = 'Открыть профиль';
    primary.href = '/profile';
  }

  const secondary = qs('[data-hero-secondary]');
  if (secondary) {
    secondary.textContent = 'Мой персонаж';
    secondary.href = '/profile';
  }

  qsa('[data-cta-primary]').forEach((node) => {
    node.textContent = 'Открыть профиль';
    node.href = '/profile';
  });
}

try {
  const config = await getConfig();

  qsa('[data-api-url]').forEach((node) => {
    node.textContent = config.apiLocation;
  });

  const apiCode = qs('#apiUrl');
  if (apiCode) apiCode.textContent = config.apiLocation;

  const accountsStat = qs('[data-stat-accounts]');
  if (accountsStat) {
    accountsStat.textContent = new Intl.NumberFormat('ru-RU').format(
      config.stats?.accounts || 0,
    );
  }
} catch {
  // Оставляем локальный адрес по умолчанию.
}
