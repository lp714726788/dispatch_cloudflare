// ============================================
// 图片上传/查看处理器 (R2 存储)
// ============================================
import { get, execute, logOperation } from '../db.js';
import { isAdmin } from '../auth.js';

// POST /api/orders/:id/upload-image
export async function uploadImage(request, env, { user, id }) {
  const order = await get(env.DB, 'SELECT * FROM dispatch_orders WHERE id = ?', [id]);
  if (!order) return Response.json({ error: '派遣单不存在' }, { status: 404 });

  const canUpload = isAdmin(user.role) || order.created_by_id === user.sub || order.assigned_to_id === user.sub;
  if (!canUpload) return Response.json({ error: '无权为此派遣单上传图片' }, { status: 403 });

  const formData = await request.formData();
  const file = formData.get('image');
  if (!file) return Response.json({ error: '请选择要上传的图片' }, { status: 400 });

  // 验证文件类型
  const allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
  if (!allowedTypes.includes(file.type)) {
    return Response.json({ error: '仅支持 JPG/PNG/GIF/WebP 格式' }, { status: 400 });
  }

  // 限制文件大小 (20MB)
  if (file.size > 20 * 1024 * 1024) {
    return Response.json({ error: '图片大小不能超过 20MB' }, { status: 400 });
  }

  const timestamp = new Date().toISOString().replace('T', ' ').split('.')[0];
  const uploaderName = user.name || user.username;
  const text = `${timestamp} - ${uploaderName}`;

  // 生成唯一文件名
  const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg';
  const key = `dispatch_${id}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;

  // 读取文件内容
  const buffer = await file.arrayBuffer();

  // 上传到 R2
  await env.IMAGES.put(key, buffer, {
    httpMetadata: { contentType: file.type },
    customMetadata: {
      order_id: String(id),
      uploaded_by: uploaderName,
      timestamp,
      text,
    },
  });

  // 记录到数据库
  await execute(env.DB,
    'INSERT INTO dispatch_images (dispatch_order_id, image_key, uploaded_by, timestamp_text) VALUES (?, ?, ?, ?)',
    [id, key, uploaderName, text]
  );

  await logOperation(env.DB, {
    userId: user.sub, username: user.username, action: 'process',
    orderId: id, description: `上传图片 ${order.order_number}`,
    ipAddress: request.headers.get('CF-Connecting-IP') || ''
  });

  return Response.json({ success: true, message: '图片上传成功', image_key: key });
}

// GET /api/images/:key
export async function serveImage(request, env, { key }) {
  const object = await env.IMAGES.get(key);
  if (!object) return Response.json({ error: '图片不存在' }, { status: 404 });

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('Cache-Control', 'public, max-age=86400');

  return new Response(object.body, { headers });
}
