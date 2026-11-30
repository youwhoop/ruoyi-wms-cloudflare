#!/usr/bin/env bash
# 重新构建前端产物（当修改了前端源码或 API 路径时需要执行）
set -e
cd "$(dirname "$0")"

echo "==> 构建 Vue 前端（生产模式）"
cd RuoYi-WMS-VUE
npm install --registry=https://registry.npmmirror.com
npm run build:prod
cd ..

echo "==> 同步产物到 dist/"
rm -rf dist
mkdir -p dist
cp -r RuoYi-WMS-VUE/dist/* dist/

# 恢复 Cloudflare Pages 路由规则（cp -r 会覆盖它）
cat > dist/_redirects <<'EOF'
/prod-api/*  /prod-api/:splat  200
/*  /index.html  200
EOF

echo "==> 完成。dist/ 已就绪。"
