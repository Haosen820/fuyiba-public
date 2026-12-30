// 羽一把 账号系统共享库（Cloudflare Pages Functions）
// 绑定：D1 = env.DB（users 表），KV = env.SESSIONS（会话 + 登录限速）

const PBKDF2_ITERATIONS = 100000;
const SESSION_TTL = 604800;      // 7 天（秒）
const RATE_LIMIT_MAX = 5;        // 15 分钟内最多 5 次失败尝试
const RATE_LIMIT_TTL = 900;      // 15 分钟（秒）

// ---------- 响应 ----------
export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' }
  });
}
export function fail(error, status = 400) {
  return json({ ok: false, error }, status);
}

// ---------- 编码 ----------
function toB64(buf) {
  return btoa(String.fromCharCode(...new Uint8Array(buf)));
}
function fromB64(s) {
  return Uint8Array.from(atob(s), c => c.charCodeAt(0));
}

export function randomSalt() {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return toB64(b.buffer);
}
export function generateToken() {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return toB64(b.buffer).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ---------- 密码：PBKDF2-SHA256 ----------
export async function hashPassword(password, saltB64) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: fromB64(saltB64), iterations: PBKDF2_ITERATIONS },
    key, 256
  );
  return toB64(bits);
}

// ---------- 校验 ----------
export function validateUsername(u) {
  if (typeof u !== 'string' || !u.trim()) return '用户名不能为空';
  const name = u.trim();
  const len = [...name].length;
  if (len < 2 || len > 16) return '用户名需 2-16 个字符';
  if (!/^[\u4e00-\u9fa5A-Za-z0-9_]+$/.test(name)) return '用户名只能包含中文、字母、数字或下划线';
  return null;
}
export function validatePassword(p) {
  if (typeof p !== 'string' || p.length < 6 || p.length > 64) return '密码需 6-64 位';
  return null;
}

// ---------- 会话（KV：session:<token> -> "<userId>:<密码版本>"） ----------
// 密码版本（KV：pwv:<userId>）用于改密码后让其他设备的旧会话立即失效
function epochKey(userId) { return 'pwv:' + userId; }
export async function sessionEpoch(env, userId) {
  return (await env.SESSIONS.get(epochKey(userId))) || '0';
}
export async function createSession(env, userId) {
  const token = generateToken();
  const epoch = await sessionEpoch(env, userId);
  await env.SESSIONS.put('session:' + token, userId + ':' + epoch, { expirationTtl: SESSION_TTL });
  return token;
}
export async function bumpSessionEpoch(env, userId) {
  const next = (parseInt(await sessionEpoch(env, userId), 10) || 0) + 1;
  await env.SESSIONS.put(epochKey(userId), String(next));
  return next;
}
export function getBearerToken(request) {
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7).trim();
  return token || null;
}
export async function revokeCurrentSession(env, request) {
  const token = getBearerToken(request);
  if (token) await env.SESSIONS.delete('session:' + token);
}
export async function getUserFromRequest(env, request) {
  const token = getBearerToken(request);
  if (!token) return null;
  const raw = await env.SESSIONS.get('session:' + token);
  if (!raw) return null;
  const sep = raw.lastIndexOf(':');
  const userId = sep < 0 ? raw : raw.slice(0, sep); // 兼容无版本号的旧会话
  if (sep >= 0 && raw.slice(sep + 1) !== await sessionEpoch(env, userId)) return null; // 改过密码 → 旧会话失效
  const row = await env.DB
    .prepare('SELECT id, username, created_at FROM users WHERE id = ?')
    .bind(userId)
    .first();
  return row || null;
}
// 校验当前登录用户的密码（改密码 / 改用户名 / 注销前都要过这一关）
export async function verifyUserPassword(env, userId, password) {
  if (typeof password !== 'string' || !password) return false;
  const row = await env.DB.prepare('SELECT salt, pass_hash FROM users WHERE id = ?').bind(userId).first();
  if (!row) return false;
  return (await hashPassword(password, row.salt)) === row.pass_hash;
}

// ---------- 登录限速（KV：rl:<ip>:<username> -> 失败次数） ----------
export function clientIp(request) {
  return request.headers.get('CF-Connecting-IP') || 'unknown';
}
export async function hitRateLimit(env, ip, username) {
  const key = 'rl:' + ip + ':' + username;
  const cur = parseInt((await env.SESSIONS.get(key)) || '0', 10);
  if (cur >= RATE_LIMIT_MAX) return false;
  await env.SESSIONS.put(key, String(cur + 1), { expirationTtl: RATE_LIMIT_TTL });
  return true;
}
export async function clearRateLimit(env, ip, username) {
  await env.SESSIONS.delete('rl:' + ip + ':' + username);
}
