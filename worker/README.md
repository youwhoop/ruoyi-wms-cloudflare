# 若依 WMS —— Cloudflare 免费版后端（Workers + D1）

这是把若依 WMS 后端**用 Cloudflare 自带资源重写**的免费方案。原版 Java 后端无法跑在 Workers 上（不支持 Java），故用 TypeScript 重写核心业务，数据存 D1（Cloudflare 的 SQLite 数据库）。

## 为什么这个是真免费

| 资源 | 免费额度 | 本方案用量 |
|------|---------|-----------|
| Workers 请求 | 10 万次/天 | ✅ 远低于 |
| D1 数据库 | 5GB 存储 + 10 万行写入/天 | ✅ 35 张表，远低于 |
| 自定义域名 | 免费 | ✅ |
| **绑卡** | **不需要** | ✅ 完全不需要 |

对比：Cloudflare Containers（跑原版 Java）必须 Workers Paid $5/月且要绑卡；Northflank 免费层也要绑卡。**本方案是唯一真免费且不绑卡的路径**，代价是功能为核心 MVP。

## 已实现功能

| 模块 | 接口 | 状态 |
|------|------|------|
| 登录鉴权 | `/login` `/getInfo` `/getRouters` `/logout` `/captchaImage` | ✅ |
| 系统管理 | 用户/角色/部门/岗位/菜单/字典/配置/公告 列表 | ✅ |
| 基础资料 | 仓库/物料/物料分类/品牌/SKU/供应商 CRUD | ✅ |
| 单据管理 | 入库单/出库单/移库单/盘点单 + 明细 CRUD | ✅ |
| 库存管理 | 库存列表/看板/流水 | ✅ |
| 业务动作 | 入库确认、出库确认、移库、盘点（联动库存增减） | ✅ |
| 统一响应 | 若依 `{code,msg,data}` / `{rows,total}` 结构 | ✅ |

**未实现**（原系统周边功能）：代码生成、文件/OSS 上传、操作日志、在线用户、缓存监控、邮件/短信。这些不影响 WMS 核心出入库流程。

## 默认账号

- 账号 `admin` / 密码 `admin123`
- 账号 `ck` / 密码 `admin123`

> ⚠️ 生产部署后请立即修改密码（见下方"修改密码"）。

## 部署步骤

### 1. 准备 Cloudflare 账号
注册 https://dash.cloudflare.com （免费，无需绑卡）。

### 2. 安装 wrangler 并登录
```bash
npm install -g wrangler
wrangler login
```

### 3. 创建 D1 数据库
```bash
cd worker
wrangler d1 create ruoyi-wms
```
命令会返回一个 `database_id`，把它填进 `wrangler.toml` 的 `database_id` 字段。

### 4. 导入数据库结构与种子数据
```bash
# 生产库（线上）
wrangler d1 execute ruoyi-wms --remote --file=db/schema.sql
```

### 5. 设置 JWT 密钥（务必设置一个随机强密钥）
```bash
wrangler secret put JWT_SECRET
# 提示时输入随机字符串，例如用: openssl rand -hex 32 生成
```

### 6. 部署 Worker
```bash
wrangler deploy
```
部署成功后会得到后端地址，例如：`https://ruoyi-wms-api.<你的账号>.workers.dev`

### 7. 验证后端
```bash
curl -X POST https://ruoyi-wms-api.<账号>.workers.dev/login \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"admin123"}'
# 应返回 {"code":200,"data":{"token":"..."}}
```

### 8. 连接前端
在 Cloudflare Pages 前端项目（见上层 `../README.md`）的环境变量里设置：
```
BACKEND_URL = https://ruoyi-wms-api.<账号>.workers.dev
```
前端的 `/prod-api/*` 请求会自动转发到这个 Workers 后端，无需改前端代码。

> 注意：本 Worker 已直接处理 `/prod-api` 前缀。如果前端 Pages 也配了反向代理 Function，二选一即可——推荐**前端直接把 API 指向 Workers 域名**，去掉 Pages 的代理 Function，链路更短。

## 本地开发

```bash
# 1. 本地建库并导入数据
wrangler d1 execute ruoyi-wms --local --file=db/schema.sql
# 2. 设置本地密钥（.dev.vars 已含示例）
# 3. 启动
wrangler dev
# 访问 http://localhost:8787/prod-api/login
```

## 修改密码

密码用 SHA-256 存储。生成新密码哈希：
```bash
echo -n "你的新密码" | sha256sum
```
然后在 D1 里更新：
```bash
wrangler d1 execute ruoyi-wms --remote --command \
  "UPDATE sys_user SET password='<哈希值>' WHERE user_name='admin'"
```

## 目录结构

```
worker/
├── src/
│   ├── index.js       # 主路由：鉴权 + 系统管理 + WMS CRUD + 业务动作
│   ├── auth.js        # JWT (HMAC-SHA256) + SHA-256 密码
│   ├── db.js          # D1 查询助手
│   └── response.js    # 若依统一响应结构
├── db/
│   ├── convert.py     # MySQL SQL -> SQLite 转换器（源: wms-ruoyi/script/sql/wms.sql）
│   ├── schema.sql     # 可直接导入 D1 的完整 schema + 种子数据
│   └── patch.sql      # 云改造补丁（密码/状态修正）
├── wrangler.toml      # Workers 配置（含 D1 绑定）
└── README.md
```

## 技术实现要点

1. **ID 精度**：雪花 ID 超过 JS 安全整数，全部用 TEXT 存储并用 `genId()` 生成，避免精度丢失。
2. **鉴权**：JWT 用 Web Crypto 的 HMAC-SHA256 签发/校验，无状态，不依赖 Redis。
3. **会话/验证码**：免费方案关闭验证码（`captchaEnabled:false`），登录状态全靠 JWT。
4. **库存联动**：入库/出库/移库/盘点确认时会同步更新 `wms_inventory` 并写 `wms_inventory_history`。
5. **SQL 转换**：`convert.py` 处理了 MySQL 类型、表选项、索引、十六进制字面量等差异，把原 1118 行 SQL 完整转成 D1 可用格式。
