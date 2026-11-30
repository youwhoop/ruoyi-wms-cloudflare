# 若依 WMS —— Cloudflare 部署状态（已上线）

> 部署完成时间：2026-11-30
> 方案：Cloudflare 免费资源（Workers + D1 + Pages Functions），**全程未绑卡、0 费用**

## 线上访问地址

| 用途 | 地址 |
|------|------|
| **前端主站（用户访问）** | https://ruoyi-wms.pages.dev |
| 后端 API（自定义域名） | https://wms-api.sszs.vip/prod-api |
| 后端 API（workers 默认域名） | https://ruoyi-wms-api.707332268.workers.dev/prod-api |

> 前端已内置反向代理：页面请求 `/prod-api/*` 会自动转发到后端，用户只需访问前端主站即可。

**默认登录账号：`admin` / `admin123`**（另有 `ck` / `admin123`）

## 已部署的云资源

| 资源 | 名称 / ID | 说明 |
|------|-----------|------|
| D1 数据库 | `ruoyi-wms` / `96cba575-9c4c-4320-912c-0c4269226e0a` | 36 张表（35 业务表 + sqlite_sequence），含种子数据 |
| Workers 后端 | `ruoyi-wms-api` | 版本 `5b355a16`，绑定 D1 + JWT_SECRET |
| Pages 前端 | `ruoyi-wms` | 354 个静态文件 + Functions 代理 |
| Pages 环境变量 | `BACKEND_URL = https://wms-api.sszs.vip` | production 环境 |
| DNS 记录 | `wms-api.sszs.vip` → 192.0.2.1（CF 代理） | 后端自定义域名 |
| Worker Route | `wms-api.sszs.vip/*` → `ruoyi-wms-api` | 域名流量路由 |

## 部署后验证结果

- ✅ 前端首页 HTTP 200
- ✅ 登录（前端域名 → Pages Function → Workers → D1）返回 token
- ✅ 6 个核心接口经前端域名全部 code=200（用户信息/路由/仓库/物料/入库单/库存看板）
- ✅ 后端直连 12/12 接口通过，雪花 ID 精度完整保留（TEXT 存储）
- ✅ SPA 子路由刷新（`/system/user`）HTTP 200，不 404

## 上线后待办（重要）

1. **修改默认密码**：`admin / admin123` 是公开默认值，务必尽快更换。
   - 密码为 SHA-256 哈希，可用命令生成：`echo -n 你的新密码 | sha256sum`
   - 在 D1 控制台执行：`UPDATE sys_user SET password='<哈希>' WHERE user_name='admin';`
2. **JWT_SECRET 轮换**：当前为部署时生成的随机值，写在 `worker/wrangler.toml` 的 `[vars]`。生产建议改用 `wrangler secret put JWT_SECRET` 覆盖并移除明文。
3. **自定义前端域名**：本账号尝试绑定 `wms.sszs.vip` 时 CF 返回 `invalid TLD`（`.vip` 域名在 Pages 自定义域名 API 受限）。如需正式域名，可在 Cloudflare 后台手动绑定，或换用其他后缀域名。当前 pages.dev 域名可正常使用。

## 重新部署命令

```bash
# 后端（改了 worker/src 代码后）
cd worker && npx wrangler deploy

# 前端（改了 dist 或 functions 后）
cd .. && npx wrangler pages deploy dist --project-name ruoyi-wms --branch main

# 数据库结构/数据变更
cd worker && npx wrangler d1 execute ruoyi-wms --remote --file=db/schema.sql
```

> 凭据：部署使用的 GitHub Token 与 Cloudflare API Token 仅为本次操作所用，建议完成后在对应平台轮换/吊销。
