import { api } from './api.js';
import { drawAvatar } from './skin3d.js';
import {
  formatDate,
  hasPermission,
  initShell,
  qs,
  renderRoleBadge,
  renderVerifiedTick,
  showToast,
} from './ui.js';

const me = await initShell();

if (!me.account) {
  window.location.replace('/login');
} else if (!hasPermission(me.account, 'admin.access')) {
  window.location.replace('/profile');
} else {
  startAdmin(me);
}

const ROLE_LABELS = {
  user: 'Игрок',
  admin: 'admin',
  owner: 'owner',
};

function startAdmin(me) {
  const viewer = me.account;
  const viewerIsOwner = viewer.role === 'owner';
  const tbody = qs('#accountsBody');
  const empty = qs('#adminEmpty');
  const loading = qs('#adminLoading');
  const count = qs('#accountsCount');

  const canEdit = (account) =>
    account.uuid !== viewer.uuid && (viewerIsOwner || account.role !== 'owner');

  const canDelete = (account) =>
    account.uuid !== viewer.uuid && (viewerIsOwner || account.role !== 'owner');

  async function load() {
    loading.hidden = false;
    empty.hidden = true;

    let data;
    try {
      data = await api('/api/admin/overview');
    } catch (error) {
      showToast(error.message, 'error');
      loading.hidden = true;
      return;
    }

    renderStats(data.stats || {});
    tbody.replaceChildren();

    const accounts = data.accounts || [];
    for (const account of accounts) {
      tbody.appendChild(renderRow(account));
    }

    count.textContent = `${accounts.length} шт.`;
    empty.hidden = accounts.length > 0;
    loading.hidden = true;
  }

  function renderStats(stats) {
    const set = (id, value) => {
      const node = qs(id);
      if (node) node.textContent = String(value ?? 0);
    };
    set('#statAccounts', stats.accounts);
    set('#statOwners', stats.owners);
    set('#statAdmins', stats.admins);
    set('#statPlayers', stats.players);
  }

  function renderRow(account) {
    const row = document.createElement('tr');
    row.dataset.uuid = account.uuid;

    // Аккаунт: аватар + ник с галочкой + UUID
    const accountCell = document.createElement('td');
    const accountBox = document.createElement('div');
    accountBox.className = 'account-cell';

    const avatar = document.createElement('canvas');
    avatar.className = 'account-avatar';
    avatar.width = 64;
    avatar.height = 64;
    drawAvatar(avatar, account.skinUrl, 34);

    const info = document.createElement('div');
    info.className = 'account-info';

    const name = document.createElement('span');
    name.className = 'account-name';
    name.textContent = account.username;
    renderVerifiedTick(name, account);

    if (account.uuid === viewer.uuid) {
      const you = document.createElement('span');
      you.className = 'badge badge-you';
      you.textContent = 'вы';
      name.appendChild(you);
    }

    const uuid = document.createElement('code');
    uuid.className = 'account-uuid';
    uuid.textContent = account.uuid;

    info.append(name, uuid);
    accountBox.append(avatar, info);
    accountCell.appendChild(accountBox);
    row.appendChild(accountCell);

    // Почта
    const emailCell = document.createElement('td');
    emailCell.className = 'account-email';
    emailCell.textContent = account.email;
    row.appendChild(emailCell);

    // Роль
    const roleCell = document.createElement('td');
    roleCell.appendChild(renderRoleControl(account));
    row.appendChild(roleCell);

    // Дата
    const createdCell = document.createElement('td');
    createdCell.className = 'account-created';
    createdCell.textContent = formatDate(account.createdAt);
    row.appendChild(createdCell);

    // Действия
    const actionsCell = document.createElement('td');
    actionsCell.className = 'account-actions';
    if (canDelete(account)) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn btn-danger btn-sm';
      remove.textContent = 'Удалить';
      remove.addEventListener('click', () => removeAccount(account));
      actionsCell.appendChild(remove);
    } else {
      actionsCell.textContent = '—';
    }
    row.appendChild(actionsCell);

    return row;
  }

  function renderRoleControl(account) {
    if (!canEdit(account)) {
      const badge = document.createElement('span');
      badge.className = 'badge';
      renderRoleBadge(badge, account);
      return badge;
    }

    const select = document.createElement('select');
    select.className = 'role-select';
    select.setAttribute('aria-label', `Роль ${account.username}`);

    const roles = viewerIsOwner ? ['user', 'admin', 'owner'] : ['user', 'admin'];
    for (const role of roles) {
      const option = document.createElement('option');
      option.value = role;
      option.textContent = ROLE_LABELS[role];
      option.selected = account.role === role;
      select.appendChild(option);
    }

    select.addEventListener('change', async () => {
      select.disabled = true;
      try {
        await api('/api/admin/role', {
          method: 'POST',
          body: { uuid: account.uuid, role: select.value },
        });
        showToast(`Роль ${account.username}: ${ROLE_LABELS[select.value]}`, 'success');
        await load();
      } catch (error) {
        showToast(error.message, 'error');
        select.disabled = false;
        await load();
      }
    });

    return select;
  }

  async function removeAccount(account) {
    const confirmed = window.confirm(
      `Удалить аккаунт «${account.username}»? Скины, плащи и игровые токены будут удалены безвозвратно.`,
    );
    if (!confirmed) return;

    try {
      await api(`/api/admin/accounts/${account.uuid}`, { method: 'DELETE' });
      showToast(`Аккаунт ${account.username} удалён`, 'success');
      await load();
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  load();
}
