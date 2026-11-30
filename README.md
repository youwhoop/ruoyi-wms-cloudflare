# 若依 WMS → Cloudflare 部署包

本目录包含**若依 WMS（zccbbg/wms-ruoyi）**的构建产物与 Cloudflare 部署配置。

> ✅ **当前状态：方案 A 已实际部署上线（2026-11-30）**
> 前端主站：https://ruoyi-wms.pages.dev ｜ 账号 `admin / admin123`
> 部署详情、线上资源清单与待办见 **[`DEPLOYED.md`](DEPLOYED.md)**

## 两套方案，按需选择

| 方案 | 目录 | 费用 | 绑卡 | 功能完整度 | 说明 |
|------|------|------|------|-----------|------|
| **A. Cloudflare 全免费方案** | `worker/` | 免费 | ❌ 不需要 | 核心 MVP | 后端用 Workers + D1 重写，前端部署 Pages。**真免费不绑卡**，推荐 |
| **B. 原版 Java + Pages 代理** | `backend/` + `dist/` + `functions/` | 后端需另找服务器 | 视平台 | 100% | 保留原版 Java jar，前端 Pages 反向代理后端 |

**本目录当前主推方案 A（全免费）**：因为 Cloudflare 不支持 Java，原版后端无法直接跑在 CF 上；用 Workers + D1 重写是唯一真免费且不绑卡的路径。详见 [`worker/README.md`](worker/README.md)。方案 B 的材料也完整保留，适合你以后有自己服务器时用。

---

## 1. 为什么这样部署？

| 组件 | 技术栈 | 能否跑在 Cloudflare | 本方案处理 |
|------|--------|---------------------|-----------|
| 前端 | Vue 3 + Vite | ✅ 完美支持 | 部署到 **Cloudflare Pages** |
| 后端 | Spring Boot 3.2.6 / Java 17 + MySQL + Redis | ❌ Pages/Workers 不支持 Java | 打包成 jar，部署在你自己的服务器/云主机 |
| API 转发 | — | — | 用 **Pages Functions** 把 `/prod-api/*` 反向代理到后端 |

**核心设计**：前端生产环境 API 地址固定为相对路径 `/prod-api`（源自 `.env.production`）。Cloudflare Pages Function 拦截该路径并转发到后端。因此**以后换后端服务器，只需改 CF 后台一个环境变量 `BACKEND_URL`，不用重新构建前端**。

`src/utils/request.js` 中 `baseURL = import.meta.env.VITE_APP_BASE_API = '/prod-api'`，前后端同域，天然规避跨域问题。

---

## 2. 目录结构

```
ruoyi-wms-cf/
├── dist/                              # 前端静态产物（可直接部署）
│   ├── index.html
│   ├── assets/                        # JS/CSS（含 .gz 预压缩文件）
│   ├── _redirects                     # SPA 路由回退规则
│   └── favicon.ico
├── functions/
│   └── prod-api/
│       └── [[path]].js                # API 反向代理 Function
├── backend/
│   └── ruoyi-admin-wms.jar            # 后端可执行 jar（110MB）
├── build.sh                           # 重新构建前端
├── deploy.sh                          # 一键部署到 Cloudflare Pages
├── wrangler.toml                      # Pages 项目配置
├── .dev.vars.example                  # 本地调试环境变量示例
└── README.md                          # 本文档
```

---

## 3. 已完成的打包验证

| 项目 | 结果 | 说明 |
|------|------|------|
| 前端 `npm run build:prod` | ✅ 成功 | 354 个文件，约 11MB，产物在 `dist/` |
| 后端 `mvn clean package` | ✅ 成功 | 生成 `ruoyi-admin-wms.jar`（110MB，Spring Boot fat jar，入口 `com.ruoyi.RuoYiApplication`） |
| 反向代理 Function | ✅ 已编写 | 支持所有 HTTP 方法、透传 Token/IP、处理重定向 |

---

## 4. 上线步骤（等你准备好后端后）

### 第 1 步：部署后端（在 CF 之外）

后端需要一台能跑 Java 17 的服务器，并准备 MySQL（库名 `ry-vue`）和 Redis。项目 SQL 在源码 `script/sql/` 目录。

```bash
# 在服务器上
java -jar ruoyi-admin-wms.jar \
  --spring.profiles.active=prod \
  --server.port=8080
```

记下后端可访问地址，例如 `http://1.2.3.4:8080` 或 `https://api.example.com`。

### 第 2 步：配置 Cloudflare Pages 项目

1. 登录 Cloudflare 控制台 → **Workers & Pages** → 创建 Pages 项目（**直接上传**方式）。
2. 上传本目录的 `dist/` 作为构建产物。
3. 进入项目 **设置 → 环境变量**，添加：
   - `BACKEND_URL` = 你的后端地址（如 `https://api.example.com`，**不要**带 `/prod-api` 后缀）

### 第 3 步：部署

方式 A —— 用脚本（把 CF Token 放进 `.cf_token` 或设 `CLOUDFLARE_API_TOKEN` 环境变量）：

```bash
export CLOUDFLARE_API_TOKEN='你的CF_API_Token'
./deploy.sh
```

方式 B —— 用 wrangler 命令：

```bash
CLOUDFLARE_API_TOKEN='你的CF_API_Token' \
  npx wrangler pages deploy dist --project-name ruoyi-wms
```

### 第 4 步：绑定域名（可选）

你的 CF 账号已有域名 `sszs.vip`。在 Pages 项目 **设置 → 自定义域** 里绑定，例如 `wms.sszs.vip`。

### 第 5 步：验证

访问 `https://ruoyi-wms.pages.dev`（或你绑定的域名），应看到若依登录页。登录后前端请求 `/prod-api/*` 会被 Function 转发到后端。

---

## 5. 本地调试（可选）

```bash
cp .dev.vars.example .dev.vars
# 编辑 .dev.vars，把 BACKEND_URL 改成你的后端地址
npx wrangler pages dev dist --compatibility-date 2024-11-01
```

---

## 6. 常见问题

**Q：刷新页面 404？**
`dist/_redirects` 已配置 SPA 回退，部署时请确保该文件被一起上传。

**Q：接口报 502 / 503？**
- 503：CF 后台没配 `BACKEND_URL` 环境变量。
- 502：后端地址不可达，或后端未启动、防火墙未放行。

**Q：换后端地址要重新部署吗？**
不用。改 CF 后台的 `BACKEND_URL` 环境变量后，Function 会立即生效。

**Q：文件上传失败？**
Cloudflare Pages Functions 免费版对请求体大小有限制（约 100MB）。若依的大 Excel 导入若超限，可考虑直连后端域名上传。

---

## 7. Token 安全说明

本次任务中你提供的 GitHub Token 和 Cloudflare API Token 已用于克隆代码和查询账号信息：
- **不会**写入交付文件（`.cf_token` 仅本地脚本引用，未包含在交付包中）。
- 建议上线完成后在对应平台**轮换/吊销**这两个 Token。

---

## 8. 源码来源

- 后端：https://github.com/zccbbg/wms-ruoyi （v5.2.0）
- 前端：https://github.com/zccbbg/RuoYi-WMS-VUE （v4.8.2）
