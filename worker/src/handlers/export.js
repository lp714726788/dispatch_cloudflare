// ============================================
// 数据导出处理器
// ============================================
import { query, get, getOrderFull } from '../db.js';
import { isAdmin } from '../auth.js';

// GET /api/export/csv
export async function exportCsv(request, env, { user }) {
  const url = new URL(request.url);
  const status = url.searchParams.get('status') || '';
  const urgency = url.searchParams.get('urgency') || '';
  const keyword = url.searchParams.get('keyword') || '';

  let sql = 'SELECT * FROM dispatch_orders';
  const conditions = [];
  const params = [];

  if (!isAdmin(user.role)) {
    conditions.push('(created_by_id = ? OR assigned_to_id = ?)');
    params.push(user.sub, user.sub);
  }
  if (status) conditions.push('status = ?'), params.push(status);
  if (urgency) conditions.push('urgency_level = ?'), params.push(urgency);
  if (keyword) {
    const kw = `%${keyword}%`;
    conditions.push('(order_number LIKE ? OR report_unit LIKE ? OR reason LIKE ?)');
    params.push(kw, kw, kw);
  }
  if (conditions.length) sql += ' WHERE ' + conditions.join(' AND ');
  sql += ' ORDER BY created_at DESC';

  const orders = await query(env.DB, sql, params);

  const statusMap = { pending: '待分配', assigned: '已分配', accepted: '已接单', rejected: '已拒接', processing: '计划中', completed: '已完成' };

  let csv = '﻿'; // BOM for Excel Chinese support
  csv += '编号,报修单位,报修位置,联系人,紧急程度,状态,接单人,创建人,创建时间,原因说明\n';

  for (const o of orders) {
    const assigneeName = o.assigned_to_id ? (await getUserInfo(env.DB, o.assigned_to_id)) : '-';
    const creatorName = await getUserInfo(env.DB, o.created_by_id);
    const reason = (o.reason || '').replace(/"/g, '""');
    csv += [
      o.order_number, o.report_unit, o.report_location, o.contact_person,
      o.urgency_level, statusMap[o.status] || o.status,
      assigneeName, creatorName, o.created_at || '',
      `"${reason}"`
    ].join(',') + '\n';
  }

  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="dispatch_export_${Date.now()}.csv"`,
    },
  });
}

// GET /api/export/json
export async function exportJson(request, env, { user }) {
  let sql = 'SELECT * FROM dispatch_orders';
  if (!isAdmin(user.role)) {
    sql += ' WHERE created_by_id = ? OR assigned_to_id = ?';
  }
  sql += ' ORDER BY created_at DESC';
  const params = isAdmin(user.role) ? [] : [user.sub, user.sub];
  const orders = await query(env.DB, sql, params);

  const data = {
    export_info: {
      export_time: new Date().toISOString(),
      exported_by: user.name,
      total_count: orders.length,
      version: '1.0',
    },
    dispatch_orders: [],
  };

  for (const o of orders) {
    const full = await getOrderFull(env.DB, o.id);
    data.dispatch_orders.push({
      order_number: full.order_number,
      report_unit: full.report_unit,
      report_location: full.report_location,
      contact_person: full.contact_person,
      contact_phone: full.contact_phone,
      reason: full.reason,
      urgency_level: full.urgency_level,
      status: full.status,
      created_by: full.creator?.username || null,
      assigned_to: full.assignee?.username || null,
      created_at: full.created_at,
      updated_at: full.updated_at,
      process_description: full.process_description,
      images: full.images?.map(img => ({
        image_key: img.image_key,
        uploaded_by: img.uploaded_by,
        uploaded_at: img.uploaded_at,
      })) || [],
    });
  }

  return Response.json(data, {
    headers: {
      'Content-Disposition': `attachment; filename="dispatch_backup_${Date.now()}.json"`,
    },
  });
}

// GET /api/export/csv-filtered (增强版导出，支持日期范围)
export async function exportCsvFiltered(request, env, { user }) {
  const url = new URL(request.url);
  const rangeType = url.searchParams.get('date_range_type') || 'all';
  const yearMonth = url.searchParams.get('year_month') || '';
  const yearOnly = url.searchParams.get('year_only') || '';
  const dateFrom = url.searchParams.get('date_from') || '';
  const dateTo = url.searchParams.get('date_to') || '';

  let sql = 'SELECT * FROM dispatch_orders';
  const conditions = [];
  const params = [];

  if (!isAdmin(user.role)) {
    conditions.push('(created_by_id = ? OR assigned_to_id = ?)');
    params.push(user.sub, user.sub);
  }

  if (rangeType === 'month' && yearMonth) {
    conditions.push("strftime('%Y-%m', created_at) = ?");
    params.push(yearMonth);
  } else if (rangeType === 'year' && yearOnly) {
    conditions.push("strftime('%Y', created_at) = ?");
    params.push(yearOnly);
  } else if (rangeType === 'custom') {
    if (dateFrom) conditions.push('created_at >= ?'), params.push(dateFrom);
    if (dateTo) conditions.push('created_at <= ?'), params.push(dateTo + 'T23:59:59');
  }

  if (conditions.length) sql += ' WHERE ' + conditions.join(' AND ');
  sql += ' ORDER BY created_at DESC';

  const orders = await query(env.DB, sql, params);

  // Generate CSV with more columns
  const statusMap = { pending: '待分配', assigned: '已分配', accepted: '已接单', rejected: '已拒接', processing: '计划中', completed: '已完成' };

  let csv = '﻿';
  csv += '编号,报修单位,报修位置,联系人,联系电话,紧急程度,状态,接单人,创建人,创建时间,分配时间,希望完工日期,原因说明\n';

  for (const o of orders) {
    const assignee = o.assigned_to_id ? await getUserInfo(env.DB, o.assigned_to_id) : '-';
    const creator = await getUserInfo(env.DB, o.created_by_id);
    const reason = (o.reason || '').replace(/"/g, '""');
    csv += [
      o.order_number, o.report_unit, o.report_location, o.contact_person, o.contact_phone,
      o.urgency_level, statusMap[o.status] || o.status,
      assignee, creator, o.created_at || '', o.assign_time || '',
      o.expected_complete_date || '', `"${reason}"`
    ].join(',') + '\n';
  }

  const filename = rangeType !== 'all' ? `dispatch_${yearMonth || yearOnly || 'custom'}.csv` : `dispatch_all.csv`;

  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
}

// GET /api/users/export  (获取用户列表，用于分配下拉框)
export async function getUsersForAssign(request, env, { user }) {
  if (!isAdmin(user.role)) return Response.json({ error: '无权访问' }, { status: 403 });
  const users = await query(env.DB,
    "SELECT username, full_name as name FROM users WHERE is_active = 1 ORDER BY id"
  );
  return Response.json(users);
}

async function getUserInfo(db, id) {
  const u = await get(db, 'SELECT full_name, username FROM users WHERE id = ?', [id]);
  return u ? (u.full_name || u.username) : '-';
}
