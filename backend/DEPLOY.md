# 若依 WMS 后端云部署指南（Northflank 免费层）

本仓库已备好一键部署所需的文件：`Dockerfile`、`application-prod.yml`（环境变量注入）、`docker-compose.yml`（本地用）。

## 免费层资源盘点（Northflank Sandbox，2026-11 核实）

| 资源 | 免费额度 |
|------|---------|
| Services | 2 个 |
| Addons（数据库） | 1 个 |
| 项目 | 2 个 |
| 资源上限 | $20/月（按秒计费） |
| 休眠 | 永不休眠 |
| 支付方式 | **需绑卡验证**（不扣费，超额才会收费） |

若依 WMS 需要 MySQL + Redis 两个存储，免费层只有 1 个 addon，因此这样分配：

| 组件 | 部署形态 | 规格建议 |
|------|---------|---------|
| 后端 Java | Service（Dockerfile 构建） | nf-compute-50（0.5 vCPU / 1GB）≈ $12/月 |
| Redis | Service（官方 redis:7-alpine 镜像） | 0.1 vCPU / 256MB ≈ $2/月 |
| MySQL | Addon（平台托管） | 0.1 vCPU / 256MB + 1GB 盘 ≈ $5/月 |

合计约 **$19/月**，刚好压在 $20 上限内。注意 JVM 1GB 偏紧，`application-prod.yml` 已调小连接池，`Dockerfile` 用 `MaxRAMPercentage=70`。

---

## 部署步骤

### 1. 注册 Northflank
打开 https://app.northflank.com/signup，用 GitHub 账号注册，绑定支付方式（免费额度内不扣费）。

### 2. 创建项目
New Project → 命名（如 `wms`）。

### 3. 创建 MySQL 数据库（Addon）
Project → Addon → MySQL → 规格选 0.1 vCPU / 256MB，磁盘 1GB。创建后记下：
- **Host**、**Port**、**Database**、**Username**、**Password**（在 addon 的 Connection / Credentials 页）

### 4. 初始化数据库表结构
用 MySQL 客户端连上刚建的数据库，导入 `script/sql/wms.sql`：
```bash
mysql -h <MYSQL_HOST> -P <MYSQL_PORT> -u <USER> -p<PASSWORD> <DB_NAME> < script/sql/wms.sql
```
也可用 Northflank 的 Web Terminal 或本地工具（Navicat/DBeaver）导入。

### 5. 创建 Redis（Service）
New Service → Container image → 镜像填 `redis:7-alpine` → 规格 0.1 vCPU / 256MB。
创建后在服务设置里开一个**内网端口 6379**（Northflank 内部 DNS 可访问），记下内网地址，通常是：
`<redis-service-name>.<project>.svc.cluster.local` 或平台给出的内部 hostname。

### 6. 创建后端服务（Service）
New Service → 从 Git 仓库构建 → 选 `youwhoop/wms-ruoyi` → 分支 `master` → 构建方式选 **Dockerfile**（自动识别根目录 Dockerfile）→ 规格 nf-compute-50。

创建后，在服务的 **Environment Variables** 里添加：

| 变量名 | 值 | 说明 |
|--------|-----|------|
| `SPRING_PROFILES_ACTIVE` | `prod` | Dockerfile 已默认设置，可省略 |
| `DB_URL` | `jdbc:mysql://<MYSQL_HOST>:<PORT>/<DB_NAME>?useUnicode=true&characterEncoding=utf8&useSSL=false&serverTimezone=GMT%2B8&autoReconnect=true&rewriteBatchedStatements=true` | 第 3 步的 MySQL 连接 |
| `DB_USER` | `<USER>` | |
| `DB_PASSWORD` | `<PASSWORD>` | |
| `REDIS_HOST` | `<REDIS_INTERNAL_HOST>` | 第 5 步 Redis 内网地址 |
| `REDIS_PORT` | `6379` | |
| `REDIS_ADDRESS` | `redis://<REDIS_INTERNAL_HOST>:6379` | Redisson 用 |

> 提示：MySQL 密码建议用 Northflank 的 Secret group 管理，避免明文。

### 7. 开放端口
后端服务添加端口 **8080**（HTTP），平台会分配一个 `*.code.run` 域名，例如：
`wms-backend-xxxx.code.run`

### 8. 验证后端
```bash
curl https://<你的后端域名>/prod-api/getInfo
# 未登录时应返回若依的 401/未登录 JSON，说明服务正常
```

### 9. 对接前端
把上一步的后端域名填到 Cloudflare Pages 项目的环境变量 `BACKEND_URL`，例如：
`BACKEND_URL=https://wms-backend-xxxx.code.run`
（前端 `/prod-api/*` 会自动反向代理到该地址，无需改前端代码。）

---

## 常见问题

**Q：后端启动 OOM？**
1GB 内存较紧。可在 Northflank 把后端规格升到 nf-compute-100（2GB），但会超出免费 $20 额度产生费用。保持 0.5 vCPU/1GB 时，`application-prod.yml` 已调小 Hikari 连接池（maxPoolSize=10）。

**Q：连不上 Redis？**
确认 `REDIS_HOST` 用的是 Northflank **内网** hostname（同项目内服务互通），且 Redis 服务已开放 6379 端口。

**Q：数据库连不上？**
确认 MySQL addon 与后端服务在**同一项目**内（内网互通），且 `DB_URL` 的数据库名与第 4 步导入 sql 的库名一致（默认 `ry-vue`）。

**Q：免费额度会超限吗？**
按上述规格约 $19/月。若担心，可把 Redis 换成用后端 service 内的嵌入式方案（不推荐生产），或监控 Northflank 的用量面板。

---

## 备选平台

- **Render**：免费 750 小时/月，但 15 分钟无流量休眠、冷启动慢；免费 Postgres 30 天过期，MySQL/Redis 需外部服务。
- **Railway**：新用户 $5 试用金，$1/月免费额度，0.5GB 内存，需绑卡，可一键起 MySQL+Redis。
- **本地/CVM**：直接用 `docker compose up -d`，见 `docker-compose.yml`。
