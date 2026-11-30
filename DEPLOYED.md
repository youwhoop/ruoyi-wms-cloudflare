# 若依 WMS —— Cloudflare 部署状态（已上线）

> 部署完成时间：2026-11-30（含功能补全与自定义域名）
> 方案：Cloudflare 免费资源（Workers + D1 + Pages Functions），**全程未绑卡、0 费用**

## 线上访问地址

| 用途 | 地址 |
|------|------|
| **前端主站（推荐访问）** | **https://wms.sszs.vip** |
| 前端备用域名 | https://ruoyi-wms.pages.dev |
| 后端 API（自定义域名） | https://wms-api.sszs.vip/prod-api |
| 后端 API（默认域名） | https://ruoyi-wms-api.707332268.workers.dev/prod-api |

> 前端已内置反向代理：页面请求 `/prod-api/*` 自动转发到后端，用户访问前端主站即可。

**默认登录账号：`admin` / `admin123`**（另有 `ck / admin123`）

## 已实现的完整功能

| 模块 | 功能 |
|------|------|
| 登录鉴权 | 登录/退出/验证码/用户信息/路由菜单/注册 |
| 系统管理 | 用户/角色/菜单/部门/岗位/字典/配置/公告 **完整 CRUD** |
| 系统动作 | 重置密码/改状态/个人中心/修改密码/头像/角色授权/数据权限/菜单树/部门树 |
| WMS 业务 | 仓库/物料/分类/品牌/SKU/供应商 + 出入库/移库/盘点单 **完整 CRUD** |
| WMS 动作 | 入库/出库/移库/盘点确认（联动库存增减与流水）、单号生成、库存看板 |
| 监控 | 操作日志（自动埋点）/登录日志（自动记录）/在线用户/缓存监控 |
| OSS 上传 | multipart 上传（base64 存 D1，单文件≤2MB）/文件列表/删除/配置 |
| 代码生成 | gen_table 列表/详情/修改/删除 |

## 已部署的云资源

| 资源 | 名称 / ID | 说明 |
|------|-----------|------|
| D1 数据库 | `ruoyi-wms` / `96cba575-9c4c-4320-912c-0c4269226e0a` | 36 张表，含种子数据 |
| Workers 后端 | `ruoyi-wms-api` | 版本 `3b9b32db`，绑定 D1 + JWT_SECRET |
| Pages 前端 | `ruoyi-wms` | 354 静态文件 + Functions 代理 |
| Pages 环境变量 | `BACKEND_URL = https://wms-api.sszs.vip` | production |
| 静态代理 Worker | `wms-static-proxy` | 把 wms.sszs.vip 代理到 Pages（绕过 .vip 限制） |
| DNS 记录 | `wms-api.sszs.vip` → 192.0.2.1（代理）<br>`wms.sszs.vip` → 192.0.2.1（代理） | 前后端自定义域名 |
| Worker Route | `wms-api.sszs.vip/*` → `ruoyi-wms-api`<br>`wms.sszs.vip/*` → `wms-static-proxy` | 域名流量路由 |

## 关于 wms.sszs.vip 的绑定方案

Cloudflare Pages 自定义域名 API **拒绝 `.vip` 后缀**（错误 8000015 `invalid TLD`），无法直接把 `wms.sszs.vip` 绑到 Pages。解决方案：

- 用 **静态代理 Worker（`wms-static-proxy`）+ Worker Route** 绕过：Route 只按 URL 匹配、不接管 DNS、对 `.vip` 无限制，把请求转发到 `ruoyi-wms.pages.dev`。
- 前提：DNS 记录 `wms.sszs.vip` 必须存在且开启 CF 代理（橙云），Route 才会触发。
- 代理 Worker 会把响应里的 `pages.dev` 绝对链接替换为 `wms.sszs.vip`，保证前端资源加载正常。

> ⚠️ 排障记录：代理 Worker 首版报 `Cannot read properties of undefined (reading 'forEach')`，原因是 JS 自动分号插入（ASI）陷阱——`new Headers(...)` 后紧跟 `[...].forEach` 被解析成数组下标访问。已在数组前加分号修复。

## 部署后验证结果

**首次部署**：前端首页 200、登录链路通、6 核心接口全 200、SPA 刷新 200、ID 精度完整。

**功能补全后**：
- ✅ 本地全量回归 **52/52** 接口通过（系统管理 CRUD + 动作、监控、OSS、代码生成、注册）
- ✅ multipart 文件上传成功（data URL 存 D1）
- ✅ 操作日志自动埋点、登录日志自动记录验证通过
- ✅ 线上扩展接口 **12/12** 通过

**自定义域名 wms.sszs.vip**：
- ✅ 首页 200、登录 API 返回 token、SPA 刷新 200、仓库列表接口正常

## 排障记录：登录卡在"登录中..."

**现象**：输入账号密码点登录后，页面停在"登录中..."不跳转；接口直连测试却都 200。

**根因**：后端 `getRouters` 直接把数据库里的菜单 `path` 当顶级路由返回（如 `inventory`、`basic`，无前导 `/`）。前端是 Vue Router 4，顶级路由必须以 `/` 开头，否则 `router.addRoute` 抛 `Invalid path "inventory"`，动态路由注册中断，导航守卫不 `next()` → 一直卡在登录中。用浏览器控制台捕获到 `[pageerror] Invalid path "inventory"` 才定位到。

**修复**：`worker/src/index.js` 的 `buildRouters()` 在构建顶层节点时自动补前导 `/`（子路由保持相对路径），已重新部署 `ruoyi-wms-api`。

**验证**：浏览器实测 `admin/admin123` 登录成功跳转到 `/index`，侧边栏菜单与首页仪表盘数据正常渲染，控制台无报错。

## 上线后待办（重要）

1. **修改默认密码**：`admin / admin123` 是公开默认值，务必尽快更换。
   - 生成哈希：`echo -n 你的新密码 | sha256sum`
   - D1 执行：`UPDATE sys_user SET password='<哈希>' WHERE user_name='admin';`
2. **JWT_SECRET 轮换**：当前随机值写在 `worker/wrangler.toml` 的 `[vars]`，生产建议改用 secret 覆盖。
3. **OSS 容量**：文件以 base64 存 D1，单文件≤2MB，总容量受 D1 5GB 限制。大文件场景建议接 R2。

## 重新部署命令

```bash
# 后端（改了 worker/src 代码后）
cd worker && npx wrangler deploy

# 前端（改了 dist 或 functions 后）
cd .. && npx wrangler pages deploy dist --project-name ruoyi-wms --branch main

# 静态代理（改了 static-proxy 后）
cd static-proxy && npx wrangler deploy

# 数据库结构/数据变更
cd worker && npx wrangler d1 execute ruoyi-wms --remote --file=db/schema.sql
```

> 凭据：部署使用的 GitHub / Cloudflare Token 建议完成后在对应平台轮换/吊销。
