// ============================================
// 认证模块: JWT + 密码验证
// ============================================

const ALG = 'HS256';
const AUTH_COOKIE = 'dispatch_token';

// ---------- Base64 utils (URL-safe) ----------

function b64url(input) {
  return btoa(input).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function b64urlDecode(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  return atob(str);
}

// ---------- JWT ----------

async function hmacSign(payload, secret) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return b64url(new Uint8Array(sig));
}

export async function createToken(user, secret) {
  const header = b64url(JSON.stringify({ alg: ALG, typ: 'JWT' }));
  const payload = b64url(JSON.stringify({
    sub: user.id,
    name: user.full_name || user.username,
    username: user.username,
    role: user.role,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 86400 * 7, // 7 days
  }));
  const signature = await hmacSign(`${header}.${payload}`, secret);
  return `${header}.${payload}.${signature}`;
}

export async function verifyToken(token, secret) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const sig = await hmacSign(`${parts[0]}.${parts[1]}`, secret);
    if (sig !== parts[2]) return null;
    const payload = JSON.parse(b64urlDecode(parts[1]));
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

// ---------- Cookie helpers ----------

export function setAuthCookie(token) {
  return `${AUTH_COOKIE}=${token}; HttpOnly; Path=/; Max-Age=604800; SameSite=Lax`;
}

export function clearAuthCookie() {
  return `${AUTH_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax`;
}

export function getTokenFromRequest(request) {
  // Authorization header first
  const auth = request.headers.get('Authorization');
  if (auth?.startsWith('Bearer ')) return auth.slice(7);
  // Cookie fallback
  const cookie = request.headers.get('Cookie');
  if (!cookie) return null;
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${AUTH_COOKIE}=([^;]+)`));
  return match ? match[1] : null;
}

// ---------- Django PBKDF2 密码验证 ----------

export async function verifyDjangoPassword(password, djangoHash) {
  // Format: pbkdf2_sha256$iterations$salt$hash
  const parts = djangoHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') {
    // Fallback: try direct comparison (for migrated bcrypt hashes)
    return password === djangoHash;
  }

  const iterations = parseInt(parts[1], 10);
  const salt = Uint8Array.from(atob(parts[2]), c => c.charCodeAt(0));
  const keyBytes = Uint8Array.from(atob(parts[3]), c => c.charCodeAt(0));

  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    keyMaterial, keyBytes.length * 8
  );
  const derivedBytes = new Uint8Array(derived);

  if (derivedBytes.length !== keyBytes.length) return false;
  return derivedBytes.every((b, i) => b === keyBytes[i]);
}

// ---------- 密码哈希（用于新用户/改密）----------

export async function hashPassword(password) {
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  const salt = btoa(String.fromCharCode(...saltBytes));

  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations: 600000, hash: 'SHA-256' },
    keyMaterial, 256
  );
  const hash = btoa(String.fromCharCode(...new Uint8Array(derived)));

  return `pbkdf2_sha256$600000$${salt}$${hash}`;
}

// ---------- 权限检查 ----------

export function isAdmin(role) {
  return role === '专管' || role === '厂长';
}

export function isManager(role) {
  return role === '厂长';
}

// ---------- 鉴权中间件 ----------

export async function authenticate(request, env) {
  const token = getTokenFromRequest(request);
  if (!token) return { user: null, error: '未登录' };
  const payload = await verifyToken(token, env.JWT_SECRET);
  if (!payload) return { user: null, error: '登录已过期，请重新登录' };
  return { user: payload, error: null };
}

export function requireAdmin(user) {
  if (!user) return '请先登录';
  if (!isAdmin(user.role)) return '无权执行此操作';
  return null;
}

export function requireManager(user) {
  if (!user) return '请先登录';
  if (!isManager(user.role)) return '只有厂长可以执行此操作';
  return null;
}
