// ============================================
// 派遣单 CRUD 处理
// ============================================
import { query, get, execute, getOrderFull, getOrdersForUser, generateOrderNumber, logOperation } from '../db.js';
import { isAdmin, isManager } from '../auth.js';

// GET /api/orders
export async function listOrders(request, env, { user }) {
  const url = new URL(request.url);
  const status = url.searchParams.get('status') || '';
  const orders = await getOrdersForUser(env.DB, user.sub, user.role, status);
  return Response.json(orders.map(o => orderToListDict(o)));
}

// GET /api/orders/:id
export async function getOrder(request, env, { user, id }) {
  const order = await getOrderFull(env.DB, id);
  if (!order) return Response.json({ error: '派遣单不存在' }, { status: 404 });

  const adminRole = isAdmin(user.role);
  if (!adminRole && order.created_by_id !== user.sub && order.assigned_to_id !== user.sub) {
    return Response.json({ error: '无权查看此派遣单' }, { status: 403 });
  }

  const data = orderToDetailDict(order);
  data.can_edit = adminRole || (order.created_by_id === user.sub && order.status === 'pending');
  data.can_assign = adminRole && order.status === 'pending';
  data.can_delete = (order.created_by_id === user.sub && order.status === 'pending') || adminRole;
  data.can_accept = order.assigned_to_id === user.sub && order.status === 'assigned';
  data.can_reject = order.assigned_to_id === user.sub && order.status === 'assigned';
  data.can_process = order.assigned_to_id === user.sub && (order.status === 'accepted' || order.status === 'processing');
  data.can_finish = order.assigned_to_id === user.sub && order.status === 'processing';
  data.can_acceptance = order.status === 'completed' && order.created_by_id === user.sub && !order.creator_accepted;

  return Response.json(data);
}

// POST /api/orders
export async function createOrder(request, env, { user }) {
  try {
    const body = await request.json();
    const orderNumber = await generateOrderNumber(env.DB);

    const now = new Date().toISOString().replace('T', ' ').split('.')[0];
    const result = await execute(env.DB,
      `INSERT INTO dispatch_orders (order_number, report_unit, report_location, contact_person, contact_phone,
        reason, urgency_level, expected_complete_date, receiver, created_by_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        orderNumber,
        body.report_unit || '',
        body.report_location || '',
        body.contact_person || user.name,
        body.contact_phone || '',
        body.reason || '',
        body.urgency_level || '一般设备',
        body.expected_complete_date || '',
        body.receiver || '设备员',
        user.sub,
        now, now,
      ]
    );

    await logOperation(env.DB, {
      userId: user.sub, username: user.username, action: 'create',
      orderId: result.meta?.last_row_id, description: `创建派遣单 ${orderNumber}`,
      ipAddress: request.headers.get('CF-Connecting-IP') || ''
    });

    const order = await getOrderFull(env.DB, result.meta?.last_row_id);
    return Response.json({ success: true, message: '创建成功', order: orderToDetailDict(order) }, { status: 201 });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 400 });
  }
}

// POST /api/orders/:id/edit
export async function editOrder(request, env, { user, id }) {
  const order = await get(env.DB, 'SELECT * FROM dispatch_orders WHERE id = ?', [id]);
  if (!order) return Response.json({ error: '派遣单不存在' }, { status: 404 });

  const adminRole = isAdmin(user.role);
  const canEdit = adminRole || (order.created_by_id === user.sub && order.status === 'pending');
  const canEditProcess = order.assigned_to_id === user.sub && ['accepted', 'processing'].includes(order.status);

  if (!canEdit && !canEditProcess) {
    return Response.json({ error: '无权编辑此派遣单' }, { status: 403 });
  }

  const body = await request.json();
  const now = new Date().toISOString().replace('T', ' ').split('.')[0];

  if (canEditProcess) {
    await execute(env.DB,
      "UPDATE dispatch_orders SET process_description = ?, processing_status = ?, updated_at = ? WHERE id = ?",
      [body.process_description || '', body.processing_status || '', now, id]
    );
    await logOperation(env.DB, {
      userId: user.sub, username: user.username, action: 'process',
      orderId: id, description: `更新处理信息 ${order.order_number}`,
      ipAddress: request.headers.get('CF-Connecting-IP') || ''
    });
  } else if (canEdit) {
    await execute(env.DB,
      `UPDATE dispatch_orders SET report_unit=?, report_location=?, contact_person=?, contact_phone=?,
        reason=?, urgency_level=?, expected_complete_date=?, receiver=?, updated_at=? WHERE id=?`,
      [
        body.report_unit || order.report_unit,
        body.report_location || order.report_location,
        body.contact_person || order.contact_person,
        body.contact_phone || order.contact_phone,
        body.reason || order.reason,
        body.urgency_level || order.urgency_level,
        body.expected_complete_date || order.expected_complete_date,
        body.receiver || order.receiver,
        now, id,
      ]
    );
    await logOperation(env.DB, {
      userId: user.sub, username: user.username, action: 'edit',
      orderId: id, description: `编辑派遣单 ${order.order_number}`,
      ipAddress: request.headers.get('CF-Connecting-IP') || ''
    });
  }

  const updated = await getOrderFull(env.DB, id);
  return Response.json({ success: true, message: '更新成功', order: orderToDetailDict(updated) });
}

// POST /api/orders/:id/assign
export async function assignOrder(request, env, { user, id }) {
  if (!isAdmin(user.role)) return Response.json({ error: '无权执行此操作' }, { status: 403 });

  const order = await get(env.DB, 'SELECT * FROM dispatch_orders WHERE id = ?', [id]);
  if (!order) return Response.json({ error: '派遣单不存在' }, { status: 404 });
  if (order.status !== 'pending') return Response.json({ error: '此派遣单已分配' }, { status: 400 });

  const body = await request.json();
  if (!body.assigned_to) return Response.json({ error: '请选择接单人' }, { status: 400 });

  const assignee = await get(env.DB, 'SELECT * FROM users WHERE username = ?', [body.assigned_to]);
  if (!assignee) return Response.json({ error: '用户不存在' }, { status: 404 });

  const now = new Date().toISOString().replace('T', ' ').split('.')[0];
  await execute(env.DB,
    "UPDATE dispatch_orders SET assigned_to_id=?, assign_time=?, status='assigned', is_editable=0, updated_at=? WHERE id=?",
    [assignee.id, now, now, id]
  );

  await logOperation(env.DB, {
    userId: user.sub, username: user.username, action: 'assign',
    orderId: id, description: `分配给 ${assignee.full_name || assignee.username}`,
    ipAddress: request.headers.get('CF-Connecting-IP') || ''
  });

  const updated = await getOrderFull(env.DB, id);
  return Response.json({ success: true, message: `已分配给 ${assignee.full_name || assignee.username}`, order: orderToDetailDict(updated) });
}

// POST /api/orders/:id/accept
export async function acceptOrder(request, env, { user, id }) {
  const order = await get(env.DB, 'SELECT * FROM dispatch_orders WHERE id = ?', [id]);
  if (!order) return Response.json({ error: '派遣单不存在' }, { status: 404 });
  if (order.assigned_to_id !== user.sub || order.status !== 'assigned') {
    return Response.json({ error: '无权执行此操作' }, { status: 403 });
  }

  await execute(env.DB, "UPDATE dispatch_orders SET status='accepted', updated_at=datetime('now','localtime') WHERE id=?", [id]);
  await logOperation(env.DB, {
    userId: user.sub, username: user.username, action: 'accept',
    orderId: id, description: `接单 ${order.order_number}`,
    ipAddress: request.headers.get('CF-Connecting-IP') || ''
  });
  return Response.json({ success: true, message: '接单成功' });
}

// POST /api/orders/:id/reject
export async function rejectOrder(request, env, { user, id }) {
  const order = await get(env.DB, 'SELECT * FROM dispatch_orders WHERE id = ?', [id]);
  if (!order) return Response.json({ error: '派遣单不存在' }, { status: 404 });
  if (order.assigned_to_id !== user.sub || order.status !== 'assigned') {
    return Response.json({ error: '无权执行此操作' }, { status: 403 });
  }

  const now = new Date().toISOString().replace('T', ' ').split('.')[0];
  await execute(env.DB,
    "UPDATE dispatch_orders SET status='rejected', assigned_to_id=NULL, is_editable=1, updated_at=? WHERE id=?",
    [now, id]
  );
  await logOperation(env.DB, {
    userId: user.sub, username: user.username, action: 'reject',
    orderId: id, description: `拒接 ${order.order_number}`,
    ipAddress: request.headers.get('CF-Connecting-IP') || ''
  });
  return Response.json({ success: true, message: '已拒接，派遣单返回待分配状态' });
}

// POST /api/orders/:id/complete (接单人保存处理信息 → processing)
export async function completeOrder(request, env, { user, id }) {
  const order = await get(env.DB, 'SELECT * FROM dispatch_orders WHERE id = ?', [id]);
  if (!order) return Response.json({ error: '派遣单不存在' }, { status: 404 });
  if (order.assigned_to_id !== user.sub || order.status !== 'accepted') {
    return Response.json({ error: '无权执行此操作' }, { status: 403 });
  }

  const body = await request.json();
  const now = new Date().toISOString().replace('T', ' ').split('.')[0];
  await execute(env.DB,
    "UPDATE dispatch_orders SET process_description=?, processing_status=?, status='processing', updated_at=? WHERE id=?",
    [body.process_description || '', body.processing_status || '', now, id]
  );
  await logOperation(env.DB, {
    userId: user.sub, username: user.username, action: 'complete',
    orderId: id, description: `保存处理信息，进入计划中 ${order.order_number}`,
    ipAddress: request.headers.get('CF-Connecting-IP') || ''
  });
  return Response.json({ success: true, message: '处理信息已保存，派遣单进入计划中' });
}

// POST /api/orders/:id/finish (接单人完成 → completed)
export async function finishOrder(request, env, { user, id }) {
  const order = await get(env.DB, 'SELECT * FROM dispatch_orders WHERE id = ?', [id]);
  if (!order) return Response.json({ error: '派遣单不存在' }, { status: 404 });
  if (order.assigned_to_id !== user.sub || order.status !== 'processing') {
    return Response.json({ error: '无权执行此操作' }, { status: 403 });
  }

  const now = new Date().toISOString().replace('T', ' ').split('.')[0];
  await execute(env.DB,
    "UPDATE dispatch_orders SET status='completed', creator_accepted=0, is_editable=0, updated_at=? WHERE id=?",
    [now, id]
  );
  await logOperation(env.DB, {
    userId: user.sub, username: user.username, action: 'finish',
    orderId: id, description: `完成派遣单，提交验收 ${order.order_number}`,
    ipAddress: request.headers.get('CF-Connecting-IP') || ''
  });
  return Response.json({ success: true, message: '派遣单已完成，已返回发起人验收' });
}

// POST /api/orders/:id/acceptance (发起人验收)
export async function creatorAcceptance(request, env, { user, id }) {
  const order = await get(env.DB, 'SELECT * FROM dispatch_orders WHERE id = ?', [id]);
  if (!order) return Response.json({ error: '派遣单不存在' }, { status: 404 });
  if (order.created_by_id !== user.sub || order.status !== 'completed' || order.creator_accepted) {
    return Response.json({ error: '无权执行此操作' }, { status: 403 });
  }

  await execute(env.DB, "UPDATE dispatch_orders SET creator_accepted=1 WHERE id=?", [id]);
  await logOperation(env.DB, {
    userId: user.sub, username: user.username, action: 'acceptance',
    orderId: id, description: `验收派遣单 ${order.order_number}`,
    ipAddress: request.headers.get('CF-Connecting-IP') || ''
  });
  return Response.json({ success: true, message: '派遣单验收成功！' });
}

// DELETE /api/orders/:id
export async function deleteOrder(request, env, { user, id }) {
  const order = await get(env.DB, 'SELECT * FROM dispatch_orders WHERE id = ?', [id]);
  if (!order) return Response.json({ error: '派遣单不存在' }, { status: 404 });

  const adminRole = isAdmin(user.role);
  const canDelete = (order.created_by_id === user.sub && order.status === 'pending') || adminRole;
  if (!canDelete) return Response.json({ error: '无权执行此操作' }, { status: 403 });

  await execute(env.DB, 'DELETE FROM dispatch_orders WHERE id = ?', [id]);
  await logOperation(env.DB, {
    userId: user.sub, username: user.username, action: 'delete',
    orderId: null, description: `删除派遣单 ${order.order_number}`,
    ipAddress: request.headers.get('CF-Connecting-IP') || ''
  });
  return Response.json({ success: true, message: '派遣单已删除' });
}

// GET /api/orders/search
export async function searchOrders(request, env, { user }) {
  const url = new URL(request.url);
  const keyword = url.searchParams.get('keyword') || '';
  const status = url.searchParams.get('status') || '';
  const urgency = url.searchParams.get('urgency') || '';
  const dateFrom = url.searchParams.get('date_from') || '';
  const dateTo = url.searchParams.get('date_to') || '';
  const assignedTo = url.searchParams.get('assigned_to') || '';
  const createdBy = url.searchParams.get('created_by') || '';

  const adminRole = isAdmin(user.role);
  let sql = 'SELECT * FROM dispatch_orders';
  const conditions = [];
  const params = [];

  if (!adminRole) {
    conditions.push('(created_by_id = ? OR assigned_to_id = ?)');
    params.push(user.sub, user.sub);
  }

  if (keyword) {
    conditions.push('(order_number LIKE ? OR report_unit LIKE ? OR report_location LIKE ? OR contact_person LIKE ? OR reason LIKE ?)');
    const kw = `%${keyword}%`;
    params.push(kw, kw, kw, kw, kw);
  }
  if (status) conditions.push('status = ?'), params.push(status);
  if (urgency) conditions.push('urgency_level = ?'), params.push(urgency);
  if (dateFrom) conditions.push('created_at >= ?'), params.push(dateFrom);
  if (dateTo) conditions.push('created_at <= ?'), params.push(dateTo + 'T23:59:59');
  if (assignedTo) {
    const u = await get(env.DB, 'SELECT id FROM users WHERE username = ?', [assignedTo]);
    if (u) conditions.push('assigned_to_id = ?'), params.push(u.id);
  }
  if (createdBy) {
    const u = await get(env.DB, 'SELECT id FROM users WHERE username = ?', [createdBy]);
    if (u) conditions.push('created_by_id = ?'), params.push(u.id);
  }

  if (conditions.length) sql += ' WHERE ' + conditions.join(' AND ');
  sql += ' ORDER BY created_at DESC';

  const orders = await query(env.DB, sql, params);
  return Response.json({ orders: orders.map(o => orderToListDict(o)), total: orders.length });
}

// ---------- Helpers ----------

function orderToListDict(o) {
  return {
    id: o.id,
    order_number: o.order_number,
    report_unit: o.report_unit,
    report_location: o.report_location,
    urgency_level: o.urgency_level,
    status: o.status,
    created_at: o.created_at,
    updated_at: o.updated_at,
  };
}

function orderToDetailDict(o) {
  return {
    id: o.id,
    order_number: o.order_number,
    report_unit: o.report_unit,
    report_location: o.report_location,
    contact_person: o.contact_person,
    contact_phone: o.contact_phone,
    reason: o.reason,
    urgency_level: o.urgency_level,
    expected_complete_date: o.expected_complete_date,
    receiver: o.receiver,
    receive_time: o.receive_time,
    assign_time: o.assign_time,
    site_condition_met: !!o.site_condition_met,
    handling_opinion: o.handling_opinion,
    materials_needed: o.materials_needed,
    processing_status: o.processing_status,
    process_description: o.process_description,
    completion_acceptance: o.completion_acceptance,
    status: o.status,
    creator_accepted: !!o.creator_accepted,
    is_editable: !!o.is_editable,
    created_at: o.created_at,
    updated_at: o.updated_at,
    created_by: o.creator ? { id: o.creator.id, name: o.creator.full_name || o.creator.username, username: o.creator.username } : null,
    assigned_to: o.assignee ? { id: o.assignee.id, name: o.assignee.full_name || o.assignee.username, username: o.assignee.username } : null,
    images: (o.images || []).map(img => ({
      id: img.id,
      url: `/api/images/${img.image_key}`,
      uploaded_by: img.uploaded_by,
      uploaded_at: img.uploaded_at,
      timestamp_text: img.timestamp_text,
    })),
  };
}
