import { config } from './config.js';

export function baseUrl(req) {
  if (config.publicUrl) return config.publicUrl;

  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim();
  const proto = forwardedProto || (req.socket.encrypted ? 'https' : 'http');

  const forwardedHost = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    .trim();
  const host = forwardedHost || req.headers.host || `localhost:${config.port}`;

  return `${proto}://${host}`;
}

export function apiLocation(req) {
  return `${baseUrl(req)}/api/yggdrasil`;
}

export function skinDomains(req) {
  let hostname = 'localhost';
  try {
    hostname = new URL(baseUrl(req)).hostname;
  } catch {
    // ignore malformed host
  }

  return [...new Set([hostname, ...config.extraSkinDomains, 'localhost', '127.0.0.1'])];
}
