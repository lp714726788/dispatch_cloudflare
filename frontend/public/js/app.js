/**
 * 制氧厂派遣单管理系统 - 前端 JS 客户端
 * API 通信 + UI 工具函数
 */

const API_BASE = '/api';
let currentUser = null;

// ==================== API 客户端 ====================

async function apiRequest(path, options = {}) {
  const token = localStorage.getItem('dispatch_token');
  const headers = { ...options.headers };

  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (!options.isFormData) {
    headers['Content-Type'] = 'application/json';
    headers['X-Requested-With'] = 'XMLHttpRequest';
  }

  try {
    const resp = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
      credentials: 'include',
    });

    // 401 → redirect login
    if (resp.status === 401 && !window.location.pathname.includes('login.html')) {
      localStorage.removeItem('dispatch_token');
      window.location.href = '/login.html';
      return null;
    }

    const isJson = resp.headers.get('content-type')?.includes('application/json');
    const data = isJson ? await resp.json() : await resp.text();

    if (!resp.ok) {
      throw new Error(data.error || `请求失败 (${resp.status})`);
    }

    return data;
  } catch (err) {
    if (err.name !== 'Error' || !err.message.includes('401')) {
      showError(err.message);
    }
    throw err;
  }
}

// ==================== 认证 ====================

async function login(username, password) {
  const data = await apiRequest('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
  if (data.token) localStorage.setItem('dispatch_token', data.token);
  currentUser = data.user;
  return data;
}

async function logout() {
  localStorage.removeItem('dispatch_token');
  currentUser = null;
  await apiRequest('/auth/logout', { method: 'POST' }).catch(() => {});
  window.location.href = '/login.html';
}

async function fetchCurrentUser() {
  try {
    const data = await apiRequest('/auth/user');
    currentUser = data;
    return data;
  } catch {
    return null;
  }
}

// ==================== 工具函数 ====================

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str || '';
  return div.innerHTML;
}

function urgencyBadge(level) {
  const map = { '重大风险源': 'danger', '一般安全': 'warning', '一般设备': 'info' };
  const cls = map[level] || 'secondary';
  return `<span class="badge bg-${cls}">${escapeHtml(level)}</span>`;
}

function statusBadge(status, creatorAccepted) {
  const map = {
    'pending': { text: '待分配', cls: 'warning' },
    'assigned': { text: '已分配', cls: 'info' },
    'accepted': { text: '已接单', cls: 'success' },
    'processing': { text: '计划中', cls: 'secondary' },
    'rejected': { text: '已拒接', cls: 'secondary' },
    'completed': creatorAccepted
      ? { text: '已验收', cls: 'dark' }
      : { text: '待验收', cls: 'primary' },
  };
  const s = map[status] || { text: status, cls: 'secondary' };
  return `<span class="badge bg-${s.cls} fs-6">${s.text}</span>`;
}

function statusBgClass(status) {
  const map = { pending: 'warning', assigned: 'info', accepted: 'success', processing: 'secondary', rejected: 'dark', completed: 'primary' };
  return map[status] || 'secondary';
}

function formatDate(dateStr) {
  if (!dateStr) return '-';
  return dateStr.replace('T', ' ').split('.')[0].slice(0, 16);
}

function showLoading() {
  const div = document.createElement('div');
  div.id = 'loading-overlay';
  div.className = 'd-flex justify-content-center align-items-center';
  div.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(255,255,255,0.8);z-index:9999;';
  div.innerHTML = '<div class="spinner-border text-primary"><span class="visually-hidden">加载中...</span></div>';
  document.body.appendChild(div);
}

function hideLoading() {
  document.getElementById('loading-overlay')?.remove();
}

function showSuccess(msg) {
  const div = document.createElement('div');
  div.className = 'alert alert-success alert-dismissible fade show';
  div.innerHTML = `<i class="fas fa-check-circle"></i> ${escapeHtml(msg)}<button type="button" class="btn-close" data-bs-dismiss="alert"></button>`;
  document.querySelector('main .container')?.prepend(div);
  setTimeout(() => div.remove(), 3000);
}

function showError(msg) {
  const div = document.createElement('div');
  div.className = 'alert alert-danger alert-dismissible fade show';
  div.innerHTML = `<i class="fas fa-exclamation-circle"></i> ${escapeHtml(msg)}<button type="button" class="btn-close" data-bs-dismiss="alert"></button>`;
  document.querySelector('main .container')?.prepend(div);
}

function getQueryParam(name) {
  const params = new URLSearchParams(window.location.search);
  return params.get(name) || '';
}

// ==================== 初始化 ====================

document.addEventListener('DOMContentLoaded', async () => {
  // Bootstrap 警告框自动关闭
  setTimeout(() => {
    document.querySelectorAll('.alert').forEach(el => el.remove());
  }, 5000);

  // 检查登录状态
  const user = await fetchCurrentUser();
  if (user) {
    currentUser = user;
    // 更新导航栏用户信息
    const avatarEl = document.querySelector('.user-avatar');
    const nameEl = document.querySelector('.user-name');
    if (avatarEl) avatarEl.textContent = (user.name || user.username)[0].toUpperCase();
    if (nameEl) nameEl.textContent = user.name || user.username;
  }
});
