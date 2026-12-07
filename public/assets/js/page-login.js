import { api } from './api.js';
import { initShell, qs, setBusy, showToast } from './ui.js';

const me = await initShell();

if (me.account) {
  window.location.replace('/profile');
}

const form = qs('#loginForm');
const alertBox = qs('#formAlert');
const submitButton = qs('#submitBtn');

function showAlert(message) {
  if (!alertBox) return;
  alertBox.textContent = message;
  alertBox.hidden = false;
}

function hideAlert() {
  if (!alertBox) return;
  alertBox.hidden = true;
}

form?.addEventListener('submit', async (event) => {
  event.preventDefault();
  hideAlert();

  const login = qs('#login')?.value.trim() || '';
  const password = qs('#password')?.value || '';

  if (!login || !password) {
    showAlert('Введите никнейм (или почту) и пароль');
    return;
  }

  setBusy(submitButton, true, 'Входим…');

  try {
    await api('/api/login', {
      method: 'POST',
      body: { login, password },
    });
    showToast('Добро пожаловать в Kosmos', 'success');
    window.setTimeout(() => {
      window.location.href = '/profile';
    }, 250);
  } catch (error) {
    showAlert(error.message);
    setBusy(submitButton, false);
    qs('#password')?.focus();
  }
});

form?.addEventListener('input', hideAlert);
