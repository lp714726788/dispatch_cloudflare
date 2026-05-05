-- ============================================
-- 制氧厂派遣单管理系统 - D1 数据库结构
-- ============================================

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  full_name TEXT DEFAULT '',
  team TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  role TEXT DEFAULT '班长' CHECK(role IN ('班长','专管','厂长')),
  is_active INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS dispatch_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_number TEXT UNIQUE NOT NULL,
  report_unit TEXT DEFAULT '',
  report_location TEXT DEFAULT '',
  contact_person TEXT DEFAULT '',
  contact_phone TEXT DEFAULT '',
  reason TEXT DEFAULT '',
  expected_complete_date TEXT DEFAULT '',
  urgency_level TEXT DEFAULT '一般设备' CHECK(urgency_level IN ('一般设备','一般安全','重大风险源')),
  receiver TEXT DEFAULT '设备员',
  receive_time TEXT DEFAULT (datetime('now','localtime')),
  assigned_to_id INTEGER,
  assign_time TEXT,
  site_condition_met INTEGER DEFAULT 0,
  handling_opinion TEXT DEFAULT '',
  materials_needed TEXT DEFAULT '',
  processing_status TEXT DEFAULT '' CHECK(processing_status IN ('','计划中','等待停机处理','等待备件后更换')),
  process_description TEXT DEFAULT '',
  completion_acceptance TEXT DEFAULT '',
  status TEXT DEFAULT 'pending' CHECK(status IN ('pending','assigned','accepted','processing','rejected','completed')),
  creator_accepted INTEGER DEFAULT 0,
  created_by_id INTEGER NOT NULL,
  created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_at TEXT DEFAULT (datetime('now','localtime')),
  is_editable INTEGER DEFAULT 1,
  FOREIGN KEY (assigned_to_id) REFERENCES users(id),
  FOREIGN KEY (created_by_id) REFERENCES users(id)
);

CREATE INDEX idx_orders_status ON dispatch_orders(status);
CREATE INDEX idx_orders_created_by ON dispatch_orders(created_by_id);
CREATE INDEX idx_orders_assigned_to ON dispatch_orders(assigned_to_id);
CREATE INDEX idx_orders_created_at ON dispatch_orders(created_at);
CREATE INDEX idx_orders_order_number ON dispatch_orders(order_number);

CREATE TABLE IF NOT EXISTS dispatch_images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dispatch_order_id INTEGER NOT NULL,
  image_key TEXT NOT NULL,
  uploaded_by TEXT NOT NULL,
  uploaded_at TEXT DEFAULT (datetime('now','localtime')),
  timestamp_text TEXT DEFAULT '',
  FOREIGN KEY (dispatch_order_id) REFERENCES dispatch_orders(id) ON DELETE CASCADE
);

CREATE INDEX idx_images_order ON dispatch_images(dispatch_order_id);

CREATE TABLE IF NOT EXISTS operation_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  username TEXT NOT NULL,
  action TEXT NOT NULL,
  order_id INTEGER,
  description TEXT DEFAULT '',
  ip_address TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now','localtime')),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (order_id) REFERENCES dispatch_orders(id)
);

CREATE INDEX idx_logs_user ON operation_logs(user_id);
CREATE INDEX idx_logs_order ON operation_logs(order_id);
CREATE INDEX idx_logs_created ON operation_logs(created_at);
