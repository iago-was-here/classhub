/**
 * Página de administração de usuários: lista com busca, filtro por papel e
 * paginação (GET /api/auth/users) e alteração de papel
 * (PATCH /api/auth/users/:username/role). O Auth Service valida que o JWT é
 * de um admin; aqui só redirecionamos quem claramente não é.
 */
document.addEventListener('DOMContentLoaded', () => {
  const PAGE_SIZE = 20;
  const ROLE_LABELS = { aluno: 'Aluno', professor: 'Professor', admin: 'Admin' };

  const token = ClassHubAuth.getToken();
  const currentUser = ClassHubAuth.getUser();
  if (!token) {
    window.location.replace('login.html');
    return;
  }
  if (currentUser?.role !== 'admin') {
    window.location.replace('index.html');
    return;
  }

  const filtersForm = document.getElementById('admin-filters');
  const searchInput = document.getElementById('admin-search');
  const roleFilter = document.getElementById('admin-role-filter');
  const tableBody = document.getElementById('admin-users-body');
  const feedbackEl = document.getElementById('admin-feedback');
  const prevBtn = document.getElementById('admin-prev');
  const nextBtn = document.getElementById('admin-next');
  const pageInfoEl = document.getElementById('admin-page-info');

  let offset = 0;
  let total = 0;

  async function apiRequest(path, options = {}) {
    const response = await fetch(`${CONFIG.GATEWAY_URL}${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(options.headers || {})
      }
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) {
      ClassHubAuth.clearAuth();
      window.location.replace('login.html');
    }
    if (!response.ok) throw new Error(data.error || 'Não foi possível concluir a operação.');
    return data;
  }

  function showFeedback(message, type = 'success') {
    feedbackEl.textContent = message;
    feedbackEl.className = `admin-feedback ${type}`;
    feedbackEl.hidden = false;
  }

  function formatDate(value) {
    return value ? new Date(value).toLocaleDateString('pt-BR') : '-';
  }

  function cell(text) {
    const td = document.createElement('td');
    td.textContent = text;
    return td;
  }

  function renderUsers(users) {
    tableBody.replaceChildren();
    if (users.length === 0) {
      const row = document.createElement('tr');
      const empty = cell('Nenhum usuário encontrado.');
      empty.colSpan = 6;
      empty.className = 'admin-empty';
      row.appendChild(empty);
      tableBody.appendChild(row);
      return;
    }

    users.forEach(user => {
      const row = document.createElement('tr');
      row.append(cell(user.name), cell(`@${user.username}`), cell(user.email), cell(formatDate(user.createdAt)));

      const roleCell = document.createElement('td');
      const select = document.createElement('select');
      select.className = 'admin-role-select';
      select.setAttribute('aria-label', `Papel de ${user.username}`);
      Object.entries(ROLE_LABELS).forEach(([value, label]) => {
        const option = new Option(label, value, false, value === user.role);
        select.appendChild(option);
      });
      // O próprio admin não pode remover o seu papel (o Auth Service também bloqueia).
      const isSelf = user.username === currentUser.username;
      select.disabled = isSelf;
      if (isSelf) select.title = 'Você não pode alterar o seu próprio papel';
      roleCell.appendChild(select);

      const actionCell = document.createElement('td');
      const saveBtn = document.createElement('button');
      saveBtn.className = 'admin-btn-primary admin-btn-small';
      saveBtn.textContent = 'Salvar';
      saveBtn.disabled = true;
      select.addEventListener('change', () => { saveBtn.disabled = select.value === user.role; });
      saveBtn.addEventListener('click', async () => {
        saveBtn.disabled = true;
        try {
          const data = await apiRequest(`/api/auth/users/${encodeURIComponent(user.username)}/role`, {
            method: 'PATCH',
            body: JSON.stringify({ role: select.value })
          });
          user.role = data.user.role;
          showFeedback(`@${user.username} agora é ${ROLE_LABELS[user.role]}. A mudança vale a partir do próximo login.`);
        } catch (error) {
          select.value = user.role;
          showFeedback(error.message, 'error');
        }
      });
      actionCell.appendChild(saveBtn);

      row.append(roleCell, actionCell);
      tableBody.appendChild(row);
    });
  }

  function renderPagination(count) {
    const first = total === 0 ? 0 : offset + 1;
    pageInfoEl.textContent = `${first}-${offset + count} de ${total}`;
    prevBtn.disabled = offset === 0;
    nextBtn.disabled = offset + count >= total;
  }

  async function loadUsers() {
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
    if (searchInput.value.trim()) params.set('search', searchInput.value.trim());
    if (roleFilter.value) params.set('role', roleFilter.value);
    try {
      const data = await apiRequest(`/api/auth/users?${params}`);
      total = data.total;
      renderUsers(data.users);
      renderPagination(data.users.length);
    } catch (error) {
      showFeedback(error.message, 'error');
    }
  }

  filtersForm.addEventListener('submit', (event) => {
    event.preventDefault();
    offset = 0;
    loadUsers();
  });
  roleFilter.addEventListener('change', () => {
    offset = 0;
    loadUsers();
  });
  prevBtn.addEventListener('click', () => {
    offset = Math.max(offset - PAGE_SIZE, 0);
    loadUsers();
  });
  nextBtn.addEventListener('click', () => {
    offset += PAGE_SIZE;
    loadUsers();
  });

  loadUsers();
});
