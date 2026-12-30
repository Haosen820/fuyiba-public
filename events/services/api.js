// 羽一把 · 赛事中心前端 API 服务
// 复用主站登录态：localStorage('fuyiba_token_v1') / localStorage('fuyiba_user_v1')，与主站共享账号会话。
export const TOKEN_KEY = 'fuyiba_token_v1';
export const USER_KEY = 'fuyiba_user_v1';

export class ApiError extends Error {
  constructor(code, message, status = 0, data = null) {
    super(message || '请求失败');
    this.name = 'ApiError';
    this.code = code || 'UNKNOWN';
    this.status = status;
    this.data = data;
  }
}

export function getToken() {
  try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; }
}

export function getCachedUser() {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) { return null; }
}

export function setSession(token, user) {
  try {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user || {}));
  } catch (e) {}
}

export function clearSession() {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  } catch (e) {}
}

export async function api(path, { method = 'GET', body, auth = true } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const token = getToken();
  if (auth && token) headers.Authorization = 'Bearer ' + token;
  let res;
  try {
    res = await fetch(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch (e) {
    throw new ApiError('NETWORK_ERROR', '网络连接失败，请确认本地服务已启动后重试', 0);
  }
  let data = null;
  try { data = await res.json(); } catch (e) {}
  if (!res.ok || !data || data.ok === false) {
    const code = (data && data.code) || (res.status === 401 ? 'UNAUTHENTICATED' : 'HTTP_' + res.status);
    const message = (data && data.error) || ('请求失败（' + res.status + '）');
    throw new ApiError(code, message, res.status, data);
  }
  return data;
}

export async function login(username, password) {
  const data = await api('/api/login', { method: 'POST', auth: false, body: { username, password } });
  setSession(data.token, data.user);
  return data;
}

export async function signup(username, password) {
  const data = await api('/api/signup', { method: 'POST', auth: false, body: { username, password } });
  setSession(data.token, data.user);
  return data;
}

export async function logout() {
  try { await api('/api/logout', { method: 'POST' }); } catch (e) {}
  clearSession();
}

export async function fetchMe() {
  if (!getToken()) return null;
  try {
    const data = await api('/api/me');
    if (data && data.user) {
      try { localStorage.setItem(USER_KEY, JSON.stringify(data.user)); } catch (e) {}
      return data.user;
    }
    return null;
  } catch (e) {
    if (e.status === 401) clearSession();
    return null;
  }
}

export async function fetchAdminRole() {
  if (!getToken()) return null;
  try {
    const data = await api('/api/admin/events/whoami');
    return data.role || null;
  } catch (e) {
    return null;
  }
}

export function newRequestId(prefix = 'req') {
  try {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return prefix + '-' + window.crypto.randomUUID();
  } catch (e) {}
  return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}
