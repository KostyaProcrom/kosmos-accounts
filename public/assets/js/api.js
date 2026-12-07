export class ApiError extends Error {
  constructor(message, status, data = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

export async function api(path, options = {}) {
  const { method = 'GET', body, headers = {}, signal } = options;
  const requestHeaders = { Accept: 'application/json', ...headers };
  const init = {
    method,
    credentials: 'same-origin',
    headers: requestHeaders,
    signal,
  };

  if (body !== undefined && body !== null) {
    if (
      body instanceof Blob ||
      body instanceof ArrayBuffer ||
      body instanceof FormData ||
      body instanceof URLSearchParams
    ) {
      init.body = body;
    } else if (typeof body === 'string') {
      init.body = body;
    } else {
      requestHeaders['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
  }

  const response = await fetch(path, init);
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const message =
      (data && (data.error || data.errorMessage || data.message)) ||
      `Ошибка ${response.status}`;
    throw new ApiError(message, response.status, data);
  }

  return data;
}

export function getMe() {
  return api('/api/me');
}

export function getConfig() {
  return api('/api/config');
}
