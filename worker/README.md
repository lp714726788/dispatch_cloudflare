# 制氧厂派遣单管理系统 — Cloudflare 部署

将 Django 应用迁移至 Cloudflare Workers + D1 + R2 的全栈部署方案。

## 架构

```
用户浏览器 → Cloudflare Workers (API) + Assets (静态文件)
                    ├── D1 数据库 (SQLite)
                    └── R2 对象存储 (图片)
```

- **Workers**: 处理所有 API 请求 (`/api/*`) 并托管静态文件
- **D1**: 兼容 SQLite 的 Serverless 数据库
- **R2**: 兼容 S3 的对象存储，存放上传的图片
- **Assets**: Workers 内置的静态资源托管

## 项目结构

```
worker/
├── src/
│   ├── index.js          # 入口 + 路由
│   ├── auth.js           # JWT + 密码验证
│   ├── db.js             # 数据库查询辅助
│   └── handlers/
│       ├── orders.js     # 派遣单 CRUD
│       ├── users.js      # 用户管理 + 操作日志
│       ├── stats.js      # 统计报表
│       ├── images.js     # 图片上传/服务
│       └── export.js     # CSV/JSON 导出
├── public/               # 前端静态文件
│   ├── index.html        # 仪表盘
│   ├── login.html        # 登录
│   ├── create.html       # 新建派遣单
│   ├── detail.html       # 派遣单详情
│   ├── edit.html         # 编辑派遣单
│   ├── search.html       # 搜索
│   ├── statistics.html   # 统计报表
│   ├── data-management.html # 数据管理
│   ├── css/style.css     # 样式
│   ├── js/app.js         # 前端核心 JS
│   └── users/
│       ├── account.html        # 帐户管理
│       ├── change-password.html # 修改密码
│       ├── user-list.html       # 用户管理（管理员）
│       └── operation-logs.html  # 操作日志（管理员）
├── scripts/
│   └── migrate-django.cjs # Django → D1 数据迁移
├── schema.sql            # D1 数据库结构
├── wrangler.toml         # Cloudflare 配置
└── package.json
```

## 部署步骤

### 1. 前置条件

- Node.js 18+
- [Cloudflare 账号](https://dash.cloudflare.com/)
- [Wrangler CLI](https://developers.cloudflare.com/workers/wrangler/) 已登录

```bash
# 安装依赖
cd worker
npm install

# 登录 Cloudflare
npx wrangler login
```

### 2. 创建 D1 数据库

```bash
# 创建 D1 数据库
npx wrangler d1 create dispatch-db

# 输出示例:
# 🌀 Created DB 'dispatch-db' with ID: xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
# 将 database_id 复制到 wrangler.toml 中
```

将输出的 `database_id` 填入 `wrangler.toml`：

```toml
[[d1_databases]]
binding = "DB"
database_name = "dispatch-db"
database_id = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"  # ← 替换此 ID
```

### 3. 创建 R2 Bucket

```bash
npx wrangler r2 bucket create dispatch-images
```

### 4. 初始化数据库

```bash
npx wrangler d1 execute dispatch-db --file=schema.sql
```

### 5. 配置 JWT 密钥

编辑 `wrangler.toml`，设置一个随机字符串作为 JWT 密钥：

```toml
[vars]
JWT_SECRET = "your-random-secret-string-here"
SITE_NAME = "制氧厂派遣单管理系统"
```

### 6. 迁移数据（从 Django）

```bash
# 安装迁移工具
npm install

# 生成 SQL 并导入 D1
node scripts/migrate-django.cjs | npx wrangler d1 execute dispatch-db

# 如果 Django 数据库不在默认位置，指定路径:
DJANGO_DB_PATH=/path/to/db.sqlite3 node scripts/migrate-django.cjs | npx wrangler d1 execute dispatch-db
```

### 7. 迁移图片到 R2

Django 中的图片存储在 `dispatch_system/media/dispatch_images/` 目录下。
需要将这些文件上传到 R2 bucket 中：

```bash
# 安装 AWS CLI 兼容工具
npm install -g @aws-sdk/client-s3

# 或使用 wrangler r2 命令上传
# 遍历 media/dispatch_images/ 目录上传到 R2
# 示例: 上传 dispatch_images/2026/04/xxx.jpg → R2 key 为 dispatch_images/2026/04/xxx.jpg
```

> 注意：图片 key 需要与 `dispatch_images` 表中的 `image_key` 字段一致。
> 如果不需要历史图片，可跳过此步，新上传的图片会自动存储到 R2。

### 8. 部署

```bash
npx wrangler deploy
```

### 9. 配置自定义域名（可选）

在 Cloudflare Dashboard → Workers & Pages → 你的 Worker → Triggers → Custom Domain 中添加域名。

## 开发

```bash
# 本地开发
npx wrangler dev

# 本地开发时使用远程 D1 数据库
npx wrangler dev --remote
```

## 权限说明

| 角色 | 权限 |
|------|------|
| **班长** | 创建派遣单、查看详情、接单/拒接、填写处理过程、验收 |
| **专管** | 以上全部 + 分配派遣单、管理用户、查看日志、编辑所有派遣单 |
| **厂长** | 以上全部 + 删除数据 |

## 状态流转

```
待分配(pending) → 已分配(assigned) → 已接单(accepted) → 计划中(processing)
                                                         ↘ 已拒接(rejected)
                   计划中(processing) → 完工(completed) → 已验收(creator_accepted=1)
```

## API 接口

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/auth/login` | 登录 |
| GET | `/api/auth/user` | 当前用户信息 |
| POST | `/api/auth/logout` | 退出 |
| GET | `/api/orders` | 派遣单列表 |
| GET | `/api/orders/search` | 搜索派遣单 |
| POST | `/api/orders` | 创建派遣单 |
| GET | `/api/orders/:id` | 派遣单详情 |
| POST | `/api/orders/:id/edit` | 编辑 |
| POST | `/api/orders/:id/assign` | 分配 |
| POST | `/api/orders/:id/accept` | 接单 |
| POST | `/api/orders/:id/reject` | 拒接 |
| POST | `/api/orders/:id/complete` | 完成处理 |
| POST | `/api/orders/:id/finish` | 完工 |
| POST | `/api/orders/:id/acceptance` | 验收 |
| DELETE | `/api/orders/:id` | 删除（厂长） |
| POST | `/api/orders/:id/upload-image` | 上传图片 |
| GET | `/api/images/:key` | 获取图片 |
| GET | `/api/statistics` | 统计报表 |
| GET | `/api/users` | 用户列表（专管+） |
| POST | `/api/users` | 添加用户（专管+） |
| DELETE | `/api/users/:id` | 删除用户（专管+） |
| GET | `/api/operation-logs` | 操作日志（专管+） |
| POST | `/api/change-password` | 修改密码 |
| POST | `/api/account/update` | 更新资料 |
| GET | `/api/export/csv` | 导出 CSV |
| GET | `/api/export/csv-filtered` | 按条件导出 CSV |
| GET | `/api/export/json` | 导出 JSON 备份 |
| GET | `/health` | 健康检查 |
