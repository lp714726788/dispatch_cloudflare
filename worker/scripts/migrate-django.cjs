#!/usr/bin/env node
/**
 * Django → D1 数据迁移脚本
 *
 * 从 Django SQLite 数据库读取数据并生成 D1 INSERT SQL。
 * 用法:
 *   npm run migrate        # 输出 SQL 到 stdout
 *   npm run migrate | npx wrangler d1 execute dispatch-db  # 直接导入
 *
 * 环境变量:
 *   DJANGO_DB_PATH   Django SQLite 数据库路径（默认自动查找）
 */

const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

// ==================== 查找 Django 数据库 ====================

const possiblePaths = [
  process.env.DJANGO_DB_PATH,
  path.resolve(__dirname, '../../dispatch_system/db.sqlite3'),
  '/home/qxx/dispatch_system/db.sqlite3',
  path.resolve(process.cwd(), '../dispatch_system/db.sqlite3'),
].filter(Boolean);

let dbPath;
for (const p of possiblePaths) {
  if (p && fs.existsSync(p)) { dbPath = p; break; }
}

if (!dbPath) {
  console.error('Error: Django database not found.', { file: 'stderr' });
  console.error('Set DJANGO_DB_PATH env var or place db.sqlite3 at expected locations.', { file: 'stderr' });
  process.exit(1);
}

console.error(`Reading from: ${dbPath}`, { file: 'stderr' });
const db = new Database(dbPath);

// ==================== 工具函数 ====================

function esc(val) {
  if (val === null || val === undefined) return 'NULL';
  return "'" + String(val).replace(/'/g, "''") + "'";
}

function escDate(val) {
  if (!val || val === 'NULL') return 'NULL';
  const s = String(val).replace('T', ' ').split('.')[0];
  return esc(s);
}

// ==================== 1. 用户表 ====================

console.error('Migrating users...', { file: 'stderr' });

const users = db.prepare(`
  SELECT u.id, u.username, u.password, u.first_name, u.last_name,
         u.is_active, u.date_joined,
         p.team, p.phone, p.role
  FROM auth_user u
  LEFT JOIN users_userprofile p ON p.user_id = u.id
  ORDER BY u.id
`).all();

for (const u of users) {
  const fullName = [u.first_name, u.last_name].filter(Boolean).join(' ').trim() || u.username;
  console.log(`INSERT OR IGNORE INTO users
    (id, username, password_hash, full_name, team, phone, role, is_active, created_at)
  VALUES
    (${u.id}, ${esc(u.username)}, ${esc(u.password)}, ${esc(fullName)},
     ${esc(u.team || '')}, ${esc(u.phone || '')}, ${esc(u.role || '班长')},
     ${u.is_active ? 1 : 0}, ${escDate(u.date_joined)});`);
}

// ==================== 2. 派遣单 ====================

console.error('Migrating dispatch orders...', { file: 'stderr' });

const orders = db.prepare('SELECT * FROM dispatch_orders_dispatchorder ORDER BY id').all();

for (const o of orders) {
  console.log(`INSERT OR IGNORE INTO dispatch_orders
    (id, order_number, report_unit, report_location, contact_person, contact_phone,
     reason, expected_complete_date, urgency_level, receiver, receive_time,
     assigned_to_id, assign_time, site_condition_met, handling_opinion,
     materials_needed, processing_status, process_description, completion_acceptance,
     status, creator_accepted, created_by_id, created_at, updated_at, is_editable)
  VALUES
    (${o.id}, ${esc(o.order_number)}, ${esc(o.report_unit)}, ${esc(o.report_location)},
     ${esc(o.contact_person)}, ${esc(o.contact_phone)}, ${esc(o.reason)},
     ${esc(o.expected_complete_date)}, ${esc(o.urgency_level)}, ${esc(o.receiver || '设备员')},
     ${escDate(o.receive_time)}, ${o.assigned_to_id ?? 'NULL'}, ${escDate(o.assign_time)},
     ${o.site_condition_met ? 1 : 0}, ${esc(o.handling_opinion || '')},
     ${esc(o.materials_needed || '')}, ${esc(o.processing_status || '')},
     ${esc(o.process_description || '')}, ${esc(o.completion_acceptance || '')},
     ${esc(o.status)}, ${o.creator_accepted ? 1 : 0}, ${o.created_by_id},
     ${escDate(o.created_at)}, ${escDate(o.updated_at)}, ${o.is_editable ? 1 : 0});`);
}

// ==================== 3. 图片记录 ====================

console.error('Migrating images...', { file: 'stderr' });

const images = db.prepare('SELECT * FROM dispatch_orders_dispatchimage ORDER BY id').all();

for (const img of images) {
  // image 字段存储的是 Django MEDIA 相对路径（如 dispatch_images/2026/04/xxx.jpg）
  // 这些图片需要您手动上传到 R2 bucket，key 保持与 image 字段一致
  console.log(`INSERT OR IGNORE INTO dispatch_images
    (id, dispatch_order_id, image_key, uploaded_by, uploaded_at, timestamp_text)
  VALUES
    (${img.id}, ${img.dispatch_order_id}, ${esc(img.image)}, ${esc(img.uploaded_by)},
     ${escDate(img.uploaded_at)}, ${esc(img.timestamp_text || '')});`);
}

// ==================== 4. 操作日志 ====================

console.error('Migrating operation logs...', { file: 'stderr' });

const logs = db.prepare('SELECT * FROM dispatch_orders_operationlog ORDER BY id').all();

for (const log of logs) {
  console.log(`INSERT OR IGNORE INTO operation_logs
    (id, user_id, username, action, order_id, description, ip_address, created_at)
  VALUES
    (${log.id}, ${log.user_id ?? 'NULL'}, ${esc(log.username)}, ${esc(log.action)},
     ${log.order_id ?? 'NULL'}, ${esc(log.description || '')}, ${esc(log.ip_address || '')},
     ${escDate(log.created_at)});`);
}

// ==================== 完成 ====================

const counts = {
  users: users.length,
  orders: orders.length,
  images: images.length,
  logs: logs.length,
};
console.error(`Migration complete: ${JSON.stringify(counts)}`, { file: 'stderr' });

db.close();
