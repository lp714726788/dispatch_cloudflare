// ============================================
// 用户管理处理器
// ============================================
import { query, get, execute, getUserByUsername, logOperation } from '../db.js';
import { hashPassword, isAdmin, isManager } from '../auth.js';

// GET /api/users
export async function listUsers(request, env, { user }) {
  if (!isAdmin(user.role)) return Response.json({ error: '无权执行此操作' }, { status: 403 });
  const users = await query(env.DB,
    "SELECT id, username, full_name, team, phone, role, is_active FROM users WHERE is_active = 1 ORDER BY id"
  );
  return Response.json(users);
}

// POST /api/users (创建用户)
export async function addUser(request, env, { user }) {
  if (!isManager(user.role)) return Response.json({ error: '无权执行此操作' }, { status: 403 });

  const body = await request.json();
  const { username, full_name, password, team, phone, role } = body;

  if (!username || !password) return Response.json({ error: '账号和密码不能为空' }, { status: 400 });

  const existing = await getUserByUsername(env.DB, username);
  if (existing) return Response.json({ error: '该账号已存在' }, { status: 400 });

  const passwordHash = await hashPassword(password);
  await execute(env.DB,
    'INSERT INTO users (username, password_hash, full_name, team, phone, role) VALUES (?, ?, ?, ?, ?, ?)',
    [username, passwordHash, full_name || '', team || '', phone || '', role || '班长']
  );

  await logOperation(env.DB, {
    userId: user.sub, username: user.username, action: 'user_manage',
    description: `添加用户 ${username} (${full_name || ''})，等级：${role || '班长'}`,
    ipAddress: request.headers.get('CF-Connecting-IP') || ''
  });

  return Response.json({ success: true, message: `用户 ${username} 添加成功` }, { status: 201 });
}

// DELETE /api/users/:id
export async function deleteUser(request, env, { user, id }) {
  if (!isManager(user.role)) return Response.json({ error: '无权执行此操作' }, { status: 403 });
  if (parseInt(id) === user.sub) return Response.json({ error: '不能删除当前登录账号' }, { status: 400 });

  const target = await get(env.DB, 'SELECT * FROM users WHERE id = ?', [id]);
  if (!target) return Response.json({ error: '用户不存在' }, { status: 404 });

  await execute(env.DB, 'DELETE FROM users WHERE id = ?', [id]);

  await logOperation(env.DB, {
    userId: user.sub, username: user.username, action: 'user_manage',
    description: `删除用户 ${target.username}`,
    ipAddress: request.headers.get('CF-Connecting-IP') || ''
  });

  return Response.json({ success: true, message: `用户 ${target.username} 已删除` });
}

// GET /api/operation-logs
export async function listLogs(request, env, { user }) {
  if (!isAdmin(user.role)) return Response.json({ error: '无权访问' }, { status: 403 });
  const logs = await query(env.DB,
    'SELECT * FROM operation_logs ORDER BY created_at DESC LIMIT 500'
  );
  return Response.json(logs);
}
