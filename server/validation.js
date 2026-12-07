import { HttpError } from './http.js';

export function validateUsername(value) {
  const username = String(value ?? '').trim();
  if (!/^[A-Za-z0-9_]{3,16}$/.test(username)) {
    throw new HttpError(
      400,
      'Никнейм: 3–16 символов, только латинские буквы, цифры и подчёркивание',
    );
  }
  return username;
}

export function validateEmail(value) {
  const email = String(value ?? '').trim();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    throw new HttpError(400, 'Укажите корректный адрес электронной почты');
  }
  return email;
}

export function validatePassword(value) {
  const password = String(value ?? '');
  if (password.length < 8 || password.length > 128) {
    throw new HttpError(400, 'Пароль должен содержать от 8 до 128 символов');
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    throw new HttpError(400, 'Пароль должен содержать хотя бы одну букву и одну цифру');
  }
  return password;
}
