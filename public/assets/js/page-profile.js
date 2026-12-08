import { api } from './api.js';
import { SkinViewer, drawAvatar } from './skin3d.js';
import {
  formatDate,
  hasPermission,
  initShell,
  qs,
  qsa,
  renderNav,
  renderRoleBadge,
  renderVerifiedTick,
  setBusy,
  showToast,
} from './ui.js';

const me = await initShell();

if (!me.account) {
  window.location.replace('/login');
} else {
  startProfile(me);
}

function startProfile(me) {
  let account = me.account;

  const viewer = new SkinViewer(qs('#skinViewer'), {
    skinUrl: account.skinUrl,
    capeUrl: account.capeUrl,
    model: account.skinModel,
    interactive: true,
    autoRotate: true,
    maxUnit: 11,
    emptyTitle: 'Скин не загружен',
    emptyText: 'Загрузите PNG 64×64, и персонаж появится здесь.',
  });

  const apiUrl = me.server?.apiLocation || `${window.location.origin}/api/yggdrasil`;
  const apiCode = qs('#apiUrl');
  const commandCode = qs('#commandExample');
  if (apiCode) apiCode.textContent = apiUrl;
  if (commandCode) {
    commandCode.textContent = `java -javaagent:authlib-injector.jar=${apiUrl} -jar client.jar`;
  }

  function render() {
    document.title = `${account.username} — Kosmos`;

    const usernameNode = qs('#profileUsername');
    if (usernameNode) {
      usernameNode.textContent = account.username;
      renderVerifiedTick(usernameNode, account);
    }

    const uuidNode = qs('#uuidCode');
    if (uuidNode) uuidNode.textContent = account.uuid;

    const emailNode = qs('#profileEmail');
    if (emailNode) emailNode.textContent = account.email;

    const createdNode = qs('#createdAt');
    if (createdNode) createdNode.textContent = formatDate(account.createdAt);

    const roleNode = qs('#roleBadge');
    if (roleNode) renderRoleBadge(roleNode, account);

    const adminLink = qs('#adminLink');
    if (adminLink) adminLink.hidden = !hasPermission(account, 'admin.access');

    const modelLabel = qs('#skinModelLabel');
    if (modelLabel) {
      modelLabel.textContent = account.skinModel === 'slim' ? 'Slim' : 'Classic';
    }

    drawAvatar(qs('#profileAvatar'), account.skinUrl, 76);

    const skinThumb = qs('#skinThumb');
    if (skinThumb) {
      if (account.skinUrl) {
        skinThumb.src = account.skinUrl;
        skinThumb.hidden = false;
      } else {
        skinThumb.hidden = true;
        skinThumb.removeAttribute('src');
      }
    }

    const capeThumb = qs('#capeThumb');
    if (capeThumb) {
      if (account.capeUrl) {
        capeThumb.src = account.capeUrl;
        capeThumb.hidden = false;
      } else {
        capeThumb.hidden = true;
        capeThumb.removeAttribute('src');
      }
    }

    const download = qs('#downloadSkin');
    if (download) {
      if (account.skinUrl) {
        download.href = account.skinUrl;
        download.setAttribute('download', `${account.username}-skin.png`);
        download.hidden = false;
      } else {
        download.hidden = true;
        download.removeAttribute('href');
      }
    }

    const deleteSkin = qs('#deleteSkin');
    if (deleteSkin) deleteSkin.hidden = !account.skinUrl;

    const deleteCape = qs('#deleteCape');
    if (deleteCape) deleteCape.hidden = !account.capeUrl;

    const skinEmpty = qs('#skinEmptyLabel');
    if (skinEmpty) skinEmpty.hidden = Boolean(account.skinUrl);

    const capeEmpty = qs('#capeEmptyLabel');
    if (capeEmpty) capeEmpty.hidden = Boolean(account.capeUrl);

    qsa('[data-model]').forEach((button) => {
      const active = button.dataset.model === account.skinModel;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });

    viewer.setSkin(account.skinUrl, account.skinModel);
    viewer.setCape(account.capeUrl);
    renderNav(account);
  }

  function setupUpload({
    inputId,
    dropzoneId,
    width,
    height,
    endpoint,
    successMessage,
    formats = ['png'],
  }) {
    const input = qs(`#${inputId}`);
    const dropzone = qs(`#${dropzoneId}`);
    if (!input || !dropzone) return;

    const formatLabel = formats.includes('gif') ? 'PNG или GIF' : 'PNG';
    const allowedMimes = formats.map((format) => `image/${format}`);

    const upload = async (file) => {
      if (!file) return;

      if (file.size > 1024 * 1024) {
        showToast('Файл больше 1 МБ. Уменьшите размер текстуры', 'error');
        return;
      }
      if (file.type && !allowedMimes.includes(file.type)) {
        showToast(`Нужен файл в формате ${formatLabel}`, 'error');
        return;
      }

      let format = 'png';
      try {
        const meta = await readImageMeta(file);
        if (!formats.includes(meta.format)) {
          throw new Error(`Нужен файл в формате ${formatLabel}`);
        }
        if (meta.width !== width || meta.height !== height) {
          throw new Error(
            `Нужен ${formatLabel} ${width}×${height} пикселей. Выбран файл ${meta.width}×${meta.height}`,
          );
        }
        format = meta.format;
      } catch (error) {
        showToast(error.message, 'error');
        return;
      }

      dropzone.classList.add('is-uploading');
      dropzone.setAttribute('aria-busy', 'true');

      try {
        const data = await api(endpoint(), {
          method: 'POST',
          body: file,
          headers: { 'Content-Type': `image/${format}` },
        });
        account = data.account;
        render();
        showToast(successMessage, 'success');
      } catch (error) {
        showToast(error.message, 'error');
      } finally {
        dropzone.classList.remove('is-uploading');
        dropzone.removeAttribute('aria-busy');
        input.value = '';
      }
    };

    input.addEventListener('change', () => {
      upload(input.files && input.files[0]);
    });

    for (const eventName of ['dragenter', 'dragover']) {
      dropzone.addEventListener(eventName, (event) => {
        event.preventDefault();
        dropzone.classList.add('is-dragover');
      });
    }

    for (const eventName of ['dragleave', 'drop']) {
      dropzone.addEventListener(eventName, (event) => {
        event.preventDefault();
        dropzone.classList.remove('is-dragover');
      });
    }

    dropzone.addEventListener('drop', (event) => {
      const file = event.dataTransfer?.files?.[0];
      upload(file);
    });

    dropzone.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        input.click();
      }
    });
  }

  setupUpload({
    inputId: 'skinFile',
    dropzoneId: 'skinDropzone',
    width: 64,
    height: 64,
    endpoint: () => `/api/skin?model=${encodeURIComponent(account.skinModel)}`,
    successMessage: 'Скин обновлён',
  });

  setupUpload({
    inputId: 'capeFile',
    dropzoneId: 'capeDropzone',
    width: 64,
    height: 32,
    endpoint: () => '/api/cape',
    successMessage: 'Плащ обновлён',
    formats: ['png', 'gif'],
  });

  qsa('[data-model]').forEach((button) => {
    button.addEventListener('click', async () => {
      const model = button.dataset.model;
      if (model === account.skinModel) return;

      button.disabled = true;
      try {
        const data = await api('/api/skin/model', {
          method: 'POST',
          body: { model },
        });
        account = data.account;
        render();
        showToast(
          model === 'slim' ? 'Включена модель Slim' : 'Включена модель Classic',
          'success',
        );
      } catch (error) {
        showToast(error.message, 'error');
      } finally {
        button.disabled = false;
      }
    });
  });

  qs('#deleteSkin')?.addEventListener('click', async (event) => {
    if (!window.confirm('Удалить скин? Персонаж станет пустым.')) return;

    const button = event.currentTarget;
    button.disabled = true;
    try {
      const data = await api('/api/skin', { method: 'DELETE' });
      account = data.account;
      render();
      showToast('Скин удалён', 'success');
    } catch (error) {
      showToast(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  });

  qs('#deleteCape')?.addEventListener('click', async (event) => {
    if (!window.confirm('Удалить плащ?')) return;

    const button = event.currentTarget;
    button.disabled = true;
    try {
      const data = await api('/api/cape', { method: 'DELETE' });
      account = data.account;
      render();
      showToast('Плащ удалён', 'success');
    } catch (error) {
      showToast(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  });

  const passwordForm = qs('#passwordForm');
  passwordForm?.addEventListener('submit', async (event) => {
    event.preventDefault();

    const currentPassword = qs('#currentPassword')?.value || '';
    const newPassword = qs('#newPassword')?.value || '';
    const confirmPassword = qs('#confirmNewPassword')?.value || '';

    if (!currentPassword) {
      showToast('Введите текущий пароль', 'error');
      return;
    }
    if (newPassword.length < 8) {
      showToast('Новый пароль должен содержать минимум 8 символов', 'error');
      return;
    }
    if (!/[A-Za-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      showToast('Пароль должен содержать букву и цифру', 'error');
      return;
    }
    if (newPassword !== confirmPassword) {
      showToast('Новые пароли не совпадают', 'error');
      return;
    }

    const submit = qs('#passwordSubmit');
    setBusy(submit, true, 'Сохраняем…');

    try {
      await api('/api/password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      passwordForm.reset();
      showToast('Пароль изменён. Остальные сессии завершены', 'success');
    } catch (error) {
      showToast(error.message, 'error');
    } finally {
      setBusy(submit, false);
    }
  });

  const deleteForm = qs('#deleteForm');
  deleteForm?.addEventListener('submit', async (event) => {
    event.preventDefault();

    const password = qs('#deletePassword')?.value || '';
    if (!password) {
      showToast('Введите пароль для подтверждения', 'error');
      return;
    }

    const confirmed = window.confirm(
      `Удалить аккаунт «${account.username}»? Скины, плащи и игровые токены будут удалены безвозвратно.`,
    );
    if (!confirmed) return;

    const submit = qs('#deleteSubmit');
    setBusy(submit, true, 'Удаляем…');

    try {
      await api('/api/account', {
        method: 'DELETE',
        body: { password },
      });
      showToast('Аккаунт удалён', 'success');
      window.setTimeout(() => window.location.replace('/'), 400);
    } catch (error) {
      showToast(error.message, 'error');
      setBusy(submit, false);
    }
  });

  render();
}

async function readImageMeta(file) {
  const buffer = await file.arrayBuffer();
  if (buffer.byteLength < 24) {
    throw new Error('Файл повреждён или не является изображением');
  }
  const view = new DataView(buffer);

  if (view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a) {
    const width = view.getUint32(16);
    const height = view.getUint32(20);
    if (!width || !height) {
      throw new Error('Не удалось определить размер изображения');
    }
    return { width, height, format: 'png' };
  }

  const signature = String.fromCharCode(
    view.getUint8(0),
    view.getUint8(1),
    view.getUint8(2),
    view.getUint8(3),
    view.getUint8(4),
    view.getUint8(5),
  );
  if (signature === 'GIF87a' || signature === 'GIF89a') {
    const width = view.getUint16(6, true);
    const height = view.getUint16(8, true);
    if (!width || !height) {
      throw new Error('Не удалось определить размер изображения');
    }
    return { width, height, format: 'gif' };
  }

  throw new Error('Файл должен быть в формате PNG или GIF');
}
