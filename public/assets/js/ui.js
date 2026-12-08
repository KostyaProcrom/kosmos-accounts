import { api } from './api.js';
import { drawAvatar } from './skin3d.js';

export function qs(selector, root = document) {
  return root.querySelector(selector);
}

export function qsa(selector, root = document) {
  return [...root.querySelectorAll(selector)];
}

const VERIFIED_TICK_SVG = `
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <circle cx="12" cy="12" r="9" fill="currentColor" fill-opacity="0.18"/>
    <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.6"/>
    <path d="m8 12.3 2.6 2.6L16.5 9" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;

export function hasPermission(account, permission) {
  if (!account || !permission) return false;
  if (account.role === 'owner') return true;
  const list = Array.isArray(account.permissions) ? account.permissions : [];
  return list.includes('*') || list.includes(permission);
}

export function isPrivilegedAccount(account) {
  if (!account) return false;
  return account.role === 'owner' || account.role === 'admin' || hasPermission(account, 'admin.access');
}

export function createVerifiedTick(account) {
  const owner = account?.role === 'owner';
  const title = owner ? 'Владелец Kosmos — все права' : 'Администратор Kosmos';
  const tick = document.createElement('span');
  tick.className = `verified-tick verified-${owner ? 'owner' : 'admin'}`;
  tick.setAttribute('role', 'img');
  tick.setAttribute('aria-label', title);
  tick.title = title;
  tick.innerHTML = VERIFIED_TICK_SVG;
  return tick;
}

export function renderVerifiedTick(host, account) {
  if (!host) return;
  host.querySelectorAll(':scope > .verified-tick').forEach((node) => node.remove());
  if (isPrivilegedAccount(account)) host.appendChild(createVerifiedTick(account));
}

export function renderRoleBadge(node, account) {
  if (!node) return;

  node.replaceChildren();
  node.classList.remove('badge-owner', 'badge-admin');

  if (account?.role === 'owner') {
    node.classList.add('badge-owner');
    node.title = 'Владелец Kosmos — все права';
    node.append(createVerifiedTick(account), document.createTextNode('owner'));
  } else if (account?.role === 'admin') {
    node.classList.add('badge-admin');
    node.title = 'Администратор Kosmos';
    node.append(createVerifiedTick(account), document.createTextNode('admin'));
  } else {
    node.title = 'Игрок Kosmos';
    node.append('Игрок');
  }
}

let toastStack = null;

export function showToast(message, type = 'info') {
  if (!toastStack) {
    toastStack = document.createElement('div');
    toastStack.className = 'toast-stack';
    toastStack.setAttribute('role', 'status');
    toastStack.setAttribute('aria-live', 'polite');
    document.body.appendChild(toastStack);
  }

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  toastStack.appendChild(toast);

  window.setTimeout(() => {
    toast.classList.add('is-leaving');
    window.setTimeout(() => toast.remove(), 240);
  }, 4300);
}

export async function copyText(text) {
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

export function initCopyButtons() {
  document.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-copy-target], [data-copy-value]');
    if (!button) return;

    let text = button.dataset.copyValue || '';
    if (!text && button.dataset.copyTarget) {
      const target = document.getElementById(button.dataset.copyTarget);
      text = target ? target.textContent.trim() : '';
    }
    if (!text) return;

    const ok = await copyText(text);
    showToast(ok ? 'Скопировано в буфер обмена' : 'Не удалось скопировать', ok ? 'success' : 'error');
  });
}

export function initPasswordToggles() {
  qsa('[data-toggle-password]').forEach((button) => {
    button.addEventListener('click', () => {
      const input = document.getElementById(button.dataset.togglePassword);
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      button.setAttribute('aria-label', show ? 'Скрыть пароль' : 'Показать пароль');
      button.setAttribute('aria-pressed', String(show));
    });
  });
}

export function initHeaderScroll() {
  const header = qs('.site-header');
  if (!header) return;

  const update = () => header.classList.toggle('is-scrolled', window.scrollY > 10);
  update();
  window.addEventListener('scroll', update, { passive: true });
}

export function setBusy(button, busy, busyText = 'Подождите…') {
  if (!button) return;
  if (busy) {
    if (!button.dataset.originalHtml) button.dataset.originalHtml = button.innerHTML;
    button.disabled = true;
    button.textContent = busyText;
  } else {
    button.disabled = false;
    if (button.dataset.originalHtml) {
      button.innerHTML = button.dataset.originalHtml;
      delete button.dataset.originalHtml;
    }
  }
}

export function formatDate(timestamp) {
  if (!timestamp) return '—';
  try {
    return new Intl.DateTimeFormat('ru-RU', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date(timestamp));
  } catch {
    return '—';
  }
}

export function renderNav(account) {
  qsa('[data-auth="guest"]').forEach((node) => {
    node.hidden = Boolean(account);
  });
  qsa('[data-auth="user"]').forEach((node) => {
    node.hidden = !account;
  });

  if (!account) return;

  qsa('[data-nav-username]').forEach((node) => {
    node.textContent = account.username;
    renderVerifiedTick(node, account);
  });
  qsa('[data-nav-avatar]').forEach((canvas) => {
    drawAvatar(canvas, account.skinUrl, 30);
  });
}

export function initLogout() {
  document.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-logout]');
    if (!button) return;
    event.preventDefault();

    button.disabled = true;
    try {
      await api('/api/logout', { method: 'POST' });
      showToast('Вы вышли из аккаунта', 'success');
      window.setTimeout(() => {
        window.location.href = '/';
      }, 300);
    } catch (error) {
      showToast(error.message, 'error');
      button.disabled = false;
    }
  });
}

export function initStars() {
  const canvas = document.getElementById('stars');
  if (!canvas) return;
  const context = canvas.getContext('2d');
  if (!context) return;

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  let stars = [];
  let frameId = 0;

  const resize = () => {
    canvas.width = Math.floor(window.innerWidth * dpr);
    canvas.height = Math.floor(window.innerHeight * dpr);
    canvas.style.width = `${window.innerWidth}px`;
    canvas.style.height = `${window.innerHeight}px`;

    const count = Math.max(70, Math.min(210, Math.round((window.innerWidth * window.innerHeight) / 11000)));
    const palette = ['255,255,255', '196,181,253', '167,243,208', '103,232,249', '251,207,232'];

    stars = Array.from({ length: count }, () => ({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      radius: (Math.random() * 1.25 + 0.25) * dpr,
      alpha: Math.random() * 0.55 + 0.18,
      phase: Math.random() * Math.PI * 2,
      speed: (Math.random() * 0.18 + 0.04) * dpr,
      color: palette[Math.floor(Math.random() * palette.length)],
    }));
  };

  const draw = (time = 0) => {
    context.clearRect(0, 0, canvas.width, canvas.height);

    for (const star of stars) {
      const twinkle = reduceMotion ? 1 : 0.72 + Math.sin(time / 1500 + star.phase) * 0.28;
      context.beginPath();
      context.fillStyle = `rgba(${star.color},${Math.max(0, star.alpha * twinkle)})`;
      context.arc(star.x, star.y, star.radius, 0, Math.PI * 2);
      context.fill();

      if (!reduceMotion) {
        star.y -= star.speed;
        if (star.y < -4) {
          star.y = canvas.height + 4;
          star.x = Math.random() * canvas.width;
        }
      }
    }
  };

  let lastDraw = 0;
  const loop = (time) => {
    if (time - lastDraw > 33) {
      draw(time);
      lastDraw = time;
    }
    frameId = requestAnimationFrame(loop);
  };

  resize();
  draw();
  if (!reduceMotion) frameId = requestAnimationFrame(loop);

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      resize();
      draw();
    }, 160);
  });

  window.addEventListener('pagehide', () => {
    if (frameId) cancelAnimationFrame(frameId);
  });
}

export async function initShell() {
  initStars();
  initCopyButtons();
  initPasswordToggles();
  initHeaderScroll();
  initLogout();

  let me = { account: null, server: null };
  try {
    me = await api('/api/me');
  } catch {
    // Сервер может быть недоступен — интерфейс продолжит работать.
  }
  renderNav(me.account);
  return me;
}
