#!/usr/bin/env bash
# 一键部署若依 WMS 前端到 Cloudflare Pages
set -e
cd "$(dirname "$0")"

PROJECT_NAME="${CF_PAGES_PROJECT:-ruoyi-wms}"
BACKEND_URL="${BACKEND_URL:-}"

if [ ! -d dist ]; then
  echo "错误：找不到 dist/ 目录，请先执行 ./build.sh"
  exit 1
fi

echo "==> 使用 API Token 登录 wrangler"
CLOUDFLARE_API_TOKEN="$(cat .cf_token 2>/dev/null || echo "${CLOUDFLARE_API_TOKEN:-}")"
if [ -z "$CLOUDFLARE_API_TOKEN" ]; then
  echo "错误：未找到 CLOUDFLARE_API_TOKEN。请设置环境变量或创建 .cf_token 文件"
  exit 1
fi
export CLOUDFLARE_API_TOKEN

echo "==> 部署前端静态资源 + Functions 到 Cloudflare Pages"
npx --yes wrangler@4 pages deploy dist \
  --project-name "$PROJECT_NAME" \
  --branch main

echo ""
echo "==> 部署完成！"
echo "    项目：${PROJECT_NAME}"
echo "    默认域名：https://${PROJECT_NAME}.pages.dev"
echo ""
echo "下一步：在 Cloudflare 后台为该 Pages 项目配置环境变量 BACKEND_URL 指向你的后端服务。"
