import { api } from './api.js';
import { initShell, qs, setBusy, showToast } from './ui.js';

const me = await initShell();

if (me.account) {
  window.location.replace('/profile');
}

const form = qs('#registerForm');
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

function validate({ username, email, password, confirmPassword }) {
  if (!/^[A-Za-z0-9_]{3,16}$/.test(username)) {
    return 'Никнейм: 3–16 символов, латинские буквы, цифры и «_»';
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return 'Укажите корректный адрес электронной почты';
  }
  if (password.length < 8) {
    return 'Пароль должен содержать минимум 8 символов';
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return 'Пароль должен содержать хотя бы одну букву и одну цифру';
  }
  if (password !== confirmPassword) {
    return 'Пароли не совпадают';
  }
  return null;
}

form?.addEventListener('submit', async (event) => {
  event.preventDefault();
  hideAlert();

  const username = qs('#username')?.value.trim() || '';
  const email = qs('#email')?.value.trim() || '';
  const password = qs('#password')?.value || '';
  const confirmPassword = qs('#confirmPassword')?.value || '';

  const error = validate({ username, email, password, confirmPassword });
  if (error) {
    showAlert(error);
    return;
  }

  setBusy(submitButton, true, 'Создаём аккаунт…');

  try {
    await api('/api/register', {
      method: 'POST',
      body: { username, email, password },
    });
    showToast('Аккаунт создан! Добро пожаловать', 'success');
    window.setTimeout(() => {
      window.location.href = '/profile';
    }, 300);
  } catch (errorObject) {
    showAlert(errorObject.message);
    setBusy(submitButton, false);
  }
});

form?.addEventListener('input', hideAlert);
