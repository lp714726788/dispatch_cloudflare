// ============================================
// 数据库操作封装
// ============================================

/**
 * 执行 SQL 查询，返回结果数组
 */
export async function query(db, sql, params = []) {
  const result = await db.prepare(sql).bind(...params).all();
  return result.results || [];
}

/**
 * 执行 SQL 查询，返回单条结果
 */
export async function get(db, sql, params = []) {
  const result = await db.prepare(sql).bind(...params).first();
  return result || null;
}

/**
 * 执行 SQL (INSERT/UPDATE/DELETE)，返回改变的行数
 */
export async function execute(db, sql, params = []) {
  const result = await db.prepare(sql).bind(...params).run();
  return result;
}

/**
 * 获取用户 by ID
 */
export function getUserById(db, id) {
  return get(db, 'SELECT * FROM users WHERE id = ?', [id]);
}

/**
 * 获取用户 by Username
 */
export function getUserByUsername(db, username) {
  return get(db, 'SELECT * FROM users WHERE username = ?', [username]);
}

/**
 * 获取所有活跃用户
 */
export function getUsers(db) {
  return query(db, "SELECT id, username, full_name, team, phone, role FROM users WHERE is_active = 1 ORDER BY id");
}

/**
 * 检查用户是否为管理员
 */
export function userIsAdmin(role) {
  return role === '专管' || role === '厂长';
}

/**
 * 检查用户是否为厂长
 */
export function userIsManager(role) {
  return role === '厂长';
}

/**
 * 获取派遣单详情（含创建人和接单人信息）
 */
export async function getOrderFull(db, id) {
  const order = await get(db, 'SELECT * FROM dispatch_orders WHERE id = ?', [id]);
  if (!order) return null;

  order.creator = await getUserById(db, order.created_by_id);
  if (order.assigned_to_id) {
    order.assignee = await getUserById(db, order.assigned_to_id);
  }

  order.images = await query(
    db, 'SELECT * FROM dispatch_images WHERE dispatch_order_id = ? ORDER BY uploaded_at DESC', [id]
  );

  return order;
}

/**
 * 获取用户可见的订单列表
 */
export async function getOrdersForUser(db, userId, role, statusFilter = '') {
  const isAdmin = userIsAdmin(role);
  let sql, params;

  if (isAdmin) {
    sql = 'SELECT * FROM dispatch_orders';
    params = [];
  } else {
    sql = 'SELECT * FROM dispatch_orders WHERE created_by_id = ? OR assigned_to_id = ?';
    params = [userId, userId];
  }

  if (statusFilter) {
    if (statusFilter === 'creator_acceptance') {
      sql += (isAdmin ? ' WHERE' : ' AND');
      sql += " status = 'completed' AND creator_accepted = 0";
    } else {
      sql += (isAdmin ? ' WHERE' : ' AND');
      sql += ' status = ?';
      params.push(statusFilter);
    }
  }

  sql += ' ORDER BY created_at DESC';
  return query(db, sql, params);
}

/**
 * 生成订单编号
 */
export async function generateOrderNumber(db) {
  const now = new Date();
  const dateStr = `${now.getFullYear()}.${now.getMonth() + 1}.${now.getDate()}`;
  const prefix = `MYZY-${dateStr}-`;

  const existing = await query(
    db,
    "SELECT order_number FROM dispatch_orders WHERE order_number LIKE ?",
    [prefix + '%']
  );

  let maxNum = 0;
  for (const row of existing) {
    const num = parseInt(row.order_number.split('-').pop(), 10);
    if (num > maxNum) maxNum = num;
  }
  return `${prefix}${(maxNum + 1).toString().padStart(2, '0')}`;
}

/**
 * 记录操作日志
 */
export async function logOperation(db, { userId, username, action, orderId, description, ipAddress }) {
  try {
    await execute(
      db,
      'INSERT INTO operation_logs (user_id, username, action, order_id, description, ip_address) VALUES (?, ?, ?, ?, ?, ?)',
      [userId || null, username || '匿名', action, orderId || null, description || '', ipAddress || '']
    );
  } catch (e) {
    console.error('日志记录失败:', e);
  }
}

/**
 * 获取统计数据
 */
export async function getStatistics(db, userId, role, startDate) {
  const isAdmin = userIsAdmin(role);

  // 基础条件
  let baseWhere = '';
  let params = [];
  if (!isAdmin) {
    baseWhere = 'WHERE (created_by_id = ? OR assigned_to_id = ?)';
    params = [userId, userId];
  }

  if (startDate) {
    const dateCond = 'created_at >= ?';
    params.push(startDate);
    baseWhere = baseWhere ? `${baseWhere} AND ${dateCond}` : `WHERE ${dateCond}`;
  }

  // 总数
  const total = await get(db, `SELECT COUNT(*) as count FROM dispatch_orders ${baseWhere}`, params);

  // 各状态数量
  const statuses = ['pending', 'assigned', 'accepted', 'processing', 'rejected', 'completed'];
  const statusStats = {};
  for (const s of statuses) {
    const row = await get(db, `SELECT COUNT(*) as count FROM dispatch_orders ${baseWhere ? baseWhere + ' AND' : 'WHERE'} status = ?`, [...params, s]);
    statusStats[s] = row?.count || 0;
  }

  // 紧急程度统计
  const urgencyLevels = ['一般设备', '一般安全', '重大风险源'];
  const urgencyStats = {};
  for (const u of urgencyLevels) {
    const row = await get(db, `SELECT COUNT(*) as count FROM dispatch_orders ${baseWhere ? baseWhere + ' AND' : 'WHERE'} urgency_level = ?`, [...params, u]);
    urgencyStats[u] = row?.count || 0;
  }

  // 每日趋势 (30天)
  const dailyStats = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const dateStr = `${(d.getMonth() + 1).toString().padStart(2, '0')}-${d.getDate().toString().padStart(2, '0')}`;
    const dayStart = `${d.getFullYear()}-${(d.getMonth() + 1).toString().padStart(2, '0')}-${d.getDate().toString().padStart(2, '0')}`;
    const dayEnd = `${dayStart}T23:59:59`;
    let whereClause = baseWhere ? `${baseWhere} AND` : 'WHERE';
    const row = await get(db, `SELECT COUNT(*) as count FROM dispatch_orders ${whereClause} created_at >= ? AND created_at <= ?`, [...params, dayStart, dayEnd]);
    dailyStats.push({ date: dateStr, count: row?.count || 0 });
  }

  return {
    total: total?.count || 0,
    statusStats,
    urgencyStats,
    dailyStats,
  };
}

/**
 * 逐用户统计（仅管理员）
 */
export async function getUserStats(db) {
  const users = await getUsers(db);
  const stats = [];
  for (const u of users) {
    const assigned = await get(db, 'SELECT COUNT(*) as count FROM dispatch_orders WHERE assigned_to_id = ?', [u.id]);
    const completed = await get(db, "SELECT COUNT(*) as count FROM dispatch_orders WHERE assigned_to_id = ? AND status = 'completed'", [u.id]);
    const accepted = await get(db, "SELECT COUNT(*) as count FROM dispatch_orders WHERE assigned_to_id = ? AND status = 'accepted'", [u.id]);
    const assignedCount = assigned?.count || 0;
    stats.push({
      username: u.username,
      name: u.full_name || u.username,
      assigned: assignedCount,
      completed: completed?.count || 0,
      accepted: accepted?.count || 0,
      rate: assignedCount > 0 ? Math.round(completed?.count / assignedCount * 100 * 10) / 10 : 0,
    });
  }
  return stats;
}
