// Роли и права Kosmos.
//
// Иерархия: user < admin < owner.
// owner — все права без ограничений (wildcard '*'), включая выдачу ролей
// и удаление других владельцев.
// admin — доступ к админ-панели и управлению обычными игроками.
// user — только собственный аккаунт.

export const ROLES = ['user', 'admin', 'owner'];

export const ADMIN_PERMISSIONS = [
  'admin.access',
  'stats.view',
  'accounts.view',
  'accounts.role',
  'accounts.delete',
];

// Полный набор прав, который видит клиент.
export const ALL_PERMISSIONS = [...ADMIN_PERMISSIONS];

const ROLE_PERMISSIONS = {
  user: [],
  admin: ADMIN_PERMISSIONS,
  owner: ['*'],
};

export function normalizeRole(role) {
  return ROLES.includes(role) ? role : 'user';
}

export function permissionsFor(role) {
  const normalized = normalizeRole(role);
  if (normalized === 'owner') return ['*', ...ALL_PERMISSIONS];
  return [...(ROLE_PERMISSIONS[normalized] || [])];
}

export function hasPermission(role, permission) {
  const normalized = normalizeRole(role);
  if (normalized === 'owner') return true;
  if (!permission) return false;
  const list = ROLE_PERMISSIONS[normalized] || [];
  return list.includes('*') || list.includes(permission);
}

// Может ли актор менять роль цели на nextRole.
// - owner может всё;
// - admin не может трогать владельцев и выдавать owner;
// - нельзя менять собственную роль через админку (защита от блокировки).
export function canChangeRole({ actorRole, actorUuid, targetUuid, targetRole, nextRole }) {
  if (actorUuid && targetUuid && actorUuid === targetUuid) return false;
  if (actorRole === 'owner') return true;
  if (actorRole !== 'admin') return false;
  return targetRole !== 'owner' && nextRole !== 'owner';
}

export function canDeleteAccount({ actorRole, actorUuid, targetUuid, targetRole }) {
  if (actorUuid && targetUuid && actorUuid === targetUuid) return false;
  if (actorRole === 'owner') return true;
  if (actorRole !== 'admin') return false;
  return targetRole !== 'owner';
}
