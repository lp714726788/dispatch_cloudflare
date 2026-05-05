// ============================================
// 派遣单管理系统 — Cloudflare Worker 入口
// ============================================
import { Router } from 'itty-router';
import { authenticate, createToken, verifyDjangoPassword, setAuthCookie, clearAuthCookie, isAdmin } from './auth.js';
import { getUsers, logOperation } from './db.js';
import * as orders from './handlers/orders.js';
import * as users from './handlers/users.js';
import * as stats from './handlers/stats.js';
import * as images from './handlers/images.js';
import * as exp from './handlers/export.js';

const router = Router();

// ==================== 中间件 ====================

async function withAuth(request, env) {
  const { user, error } = await authenticate(request, env);
  if (!user) {
    if (request.headers.get('Accept')?.includes('application/json') ||
        request.headers.get('X-Requested-With') === 'XMLHttpRequest') {
      return Response.json({ error: error || '未登录' }, { status: 401 });
    }
    return Response.redirect('/login.html', 302);
  }
  request.user = user;
}

// ==================== 健康检查 ====================

router.get('/health', async (request, env) => {
  try {
    await env.DB.prepare('SELECT 1').run();
    return Response.json({ status: 'ok', database: 'connected' });
  } catch {
    return Response.json({ status: 'error', database: 'disconnected' }, { status: 503 });
  }
});

// ==================== 认证 ====================

router.post('/api/auth/login', async (request, env) => {
  try {
    const body = await request.json();
    const { username, password } = body;
    if (!username || !password) {
      return Response.json({ error: '用户名和密码不能为空' }, { status: 400 });
    }

    const user = await env.DB.prepare('SELECT * FROM users WHERE username = ?').bind(username).first();
    if (!user) {
      return Response.json({ error: '用户名或密码错误' }, { status: 401 });
    }

    const valid = await verifyDjangoPassword(password, user.password_hash);
    if (!valid) {
      return Response.json({ error: '用户名或密码错误' }, { status: 401 });
    }

    const token = await createToken(user, env.JWT_SECRET);

    await logOperation(env.DB, {
      userId: user.id, username: user.username, action: 'login',
      description: `用户 ${user.username} 登录系统`,
      ipAddress: request.headers.get('CF-Connecting-IP') || ''
    });

    return new Response(JSON.stringify({
      success: true, message: '登录成功',
      user: { id: user.id, username: user.username, name: user.full_name || user.username, role: user.role },
      token,
    }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Set-Cookie': setAuthCookie(token),
      },
    });
  } catch (e) {
    return Response.json({ error: '登录失败: ' + e.message }, { status: 500 });
  }
});

router.get('/api/auth/user', async (request, env) => {
  const { user, error } = await authenticate(request, env);
  if (!user) return Response.json({ error: error || '未登录' }, { status: 401 });
  return Response.json({
    id: user.sub,
    username: user.username,
    name: user.name,
    role: user.role,
    is_admin: isAdmin(user.role),
  });
});

router.post('/api/auth/logout', async (request, env) => {
  return new Response(JSON.stringify({ success: true, message: '已退出登录' }), {
    headers: { 'Content-Type': 'application/json', 'Set-Cookie': clearAuthCookie() },
  });
});

// ==================== 用户管理 ====================

router.get('/api/users', withAuth, (r, env) => users.listUsers(r, env, { user: r.user }));
router.post('/api/users', withAuth, (r, env) => users.addUser(r, env, { user: r.user }));
router.delete('/api/users/:id', withAuth, (r, env) => users.deleteUser(r, env, { user: r.user, id: r.params.id }));
router.get('/api/operation-logs', withAuth, (r, env) => users.listLogs(r, env, { user: r.user }));

// ==================== 派遣单 ====================

router.get('/api/orders', withAuth, (r, env) => orders.listOrders(r, env, { user: r.user }));
router.post('/api/orders', withAuth, (r, env) => orders.createOrder(r, env, { user: r.user }));
router.get('/api/orders/search', withAuth, (r, env) => orders.searchOrders(r, env, { user: r.user }));
router.get('/api/orders/:id', withAuth, (r, env) => orders.getOrder(r, env, { user: r.user, id: r.params.id }));
router.post('/api/orders/:id/edit', withAuth, (r, env) => orders.editOrder(r, env, { user: r.user, id: r.params.id }));
router.post('/api/orders/:id/assign', withAuth, (r, env) => orders.assignOrder(r, env, { user: r.user, id: r.params.id }));
router.post('/api/orders/:id/accept', withAuth, (r, env) => orders.acceptOrder(r, env, { user: r.user, id: r.params.id }));
router.post('/api/orders/:id/reject', withAuth, (r, env) => orders.rejectOrder(r, env, { user: r.user, id: r.params.id }));
router.post('/api/orders/:id/complete', withAuth, (r, env) => orders.completeOrder(r, env, { user: r.user, id: r.params.id }));
router.post('/api/orders/:id/finish', withAuth, (r, env) => orders.finishOrder(r, env, { user: r.user, id: r.params.id }));
router.post('/api/orders/:id/acceptance', withAuth, (r, env) => orders.creatorAcceptance(r, env, { user: r.user, id: r.params.id }));
router.delete('/api/orders/:id', withAuth, (r, env) => orders.deleteOrder(r, env, { user: r.user, id: r.params.id }));

// ==================== 图片 ====================

router.post('/api/orders/:id/upload-image', withAuth, (r, env) => images.uploadImage(r, env, { user: r.user, id: r.params.id }));
router.get('/api/images/:key', async (r, env) => images.serveImage(r, env, { key: r.params.key }));

// ==================== 统计 ====================

router.get('/api/statistics', withAuth, (r, env) => stats.statistics(r, env, { user: r.user }));

// ==================== 导出 ====================

router.get('/api/export/csv', withAuth, (r, env) => exp.exportCsv(r, env, { user: r.user }));
router.get('/api/export/json', withAuth, (r, env) => exp.exportJson(r, env, { user: r.user }));
router.get('/api/export/csv-filtered', withAuth, (r, env) => exp.exportCsvFiltered(r, env, { user: r.user }));
router.get('/api/users/list', withAuth, (r, env) => exp.getUsersForAssign(r, env, { user: r.user }));

// ==================== 修改密码 ====================

router.post('/api/change-password', withAuth, async (request, env) => {
  const body = await request.json();
  const { old_password, new_password } = body;

  if (!old_password || !new_password) {
    return Response.json({ error: '请填写完整信息' }, { status: 400 });
  }
  if (new_password.length < 3) {
    return Response.json({ error: '密码长度不能少于3位' }, { status: 400 });
  }

  const user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(request.user.sub).first();
  if (!user) return Response.json({ error: '用户不存在' }, { status: 404 });

  const valid = await verifyDjangoPassword(old_password, user.password_hash);
  if (!valid) return Response.json({ error: '原密码错误' }, { status: 400 });

  const { hashPassword } = await import('./auth.js');
  const newHash = await hashPassword(new_password);
  await env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(newHash, user.id).run();

  return Response.json({ success: true, message: '密码修改成功' });
});

// ==================== 帐户管理 ====================

router.post('/api/account/update', withAuth, async (request, env) => {
  const body = await request.json();
  const { full_name, team, phone, username } = body;

  if (username) {
    const existing = await env.DB.prepare('SELECT id FROM users WHERE username = ? AND id != ?')
      .bind(username, request.user.sub).first();
    if (existing) return Response.json({ error: '该账号已被使用' }, { status: 400 });
  }

  await env.DB.prepare(
    'UPDATE users SET full_name = COALESCE(NULLIF(?, ""), full_name), team = COALESCE(NULLIF(?, ""), team), phone = COALESCE(NULLIF(?, ""), phone), username = COALESCE(NULLIF(?, ""), username) WHERE id = ?'
  ).bind(full_name || null, team || null, phone || null, username || null, request.user.sub).run();

  return Response.json({ success: true, message: '个人资料更新成功' });
});

// ==================== 静态文件（Pages 直接托管，走 404 回退） ====================

router.all('*', async (request, env) => {
  // Let Pages handle static files
  return env.ASSETS.fetch(request);
});

// ==================== 错误处理 ====================

function errorHandler(error) {
  console.error('Unhandled error:', error);
  return Response.json({ error: '服务器内部错误' }, { status: 500 });
}

// ==================== 导出 ====================

export default {
  async fetch(request, env) {
    return router.handle(request, env).catch(errorHandler);
  },
};
