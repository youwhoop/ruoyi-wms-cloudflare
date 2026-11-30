/**
 * Cloudflare Pages Function —— 若依 WMS 后端 API 反向代理
 *
 * 作用：把前端请求的 /prod-api/* 转发到后端服务 BACKEND_URL。
 * 好处：后端地址只在 Cloudflare 后台的「环境变量」里配置一次，
 *       以后换后端服务器地址，无需重新构建前端。
 *
 * 路由文件位置：functions/prod-api/[[path]].js
 *   -> 匹配 /prod-api/ 下的所有路径与方法（GET/POST/PUT/DELETE...）
 */

export async function onRequest(context) {
  const { request, env } = context;

  // 后端根地址，从 Pages 环境变量读取（在 Cloudflare 后台配置）
  // 例如：https://api.example.com  或  http://1.2.3.4:8080
  const backend = (env.BACKEND_URL || '').replace(/\/+$/, '');

  if (!backend) {
    return new Response(
      JSON.stringify({
        code: 503,
        msg: 'BACKEND_URL 未配置：请在 Cloudflare Pages 项目的环境变量中设置后端地址',
      }),
      { status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8' } }
    );
  }

  const incoming = new URL(request.url);
  // 保留完整路径转发：Workers 后端路由本身就在 /prod-api/* 下，
  // 因此前端 /prod-api/login 应原样转发为后端 /prod-api/login。
  const targetPath = incoming.pathname || '/';
  const targetUrl = backend + targetPath + incoming.search;

  // 复制请求头，并改写 Host 为目标主机
  const headers = new Headers(request.headers);
  headers.set('host', new URL(backend).host);
  // 透传客户端真实 IP（若依日志/安全模块可能用到）
  headers.set('X-Forwarded-For', request.headers.get('CF-Connecting-IP') || '');
  headers.set('X-Forwarded-Proto', new URL(request.url).protocol.replace(':', ''));

  const init = {
    method: request.method,
    headers,
    redirect: 'manual',
  };

  // GET / HEAD 不能带 body
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = request.body;
  }

  try {
    const resp = await fetch(targetUrl, init);

    // 复制响应头，去掉逐跳（hop-by-hop）头
    const respHeaders = new Headers(resp.headers);
    ['connection', 'keep-alive', 'transfer-encoding', 'content-encoding'].forEach((h) =>
      respHeaders.delete(h)
    );

    // 处理后端 302/303 重定向里的 Location（把后端域名换回本站点相对路径）
    const location = respHeaders.get('location');
    if (location && resp.status >= 300 && resp.status < 400 && location.startsWith(backend)) {
      respHeaders.set('location', location.replace(backend, ''));
    }

    return new Response(resp.body, {
      status: resp.status,
      statusText: resp.statusText,
      headers: respHeaders,
    });
  } catch (e) {
    return new Response(
      JSON.stringify({ code: 502, msg: '后端服务不可达：' + (e && e.message ? e.message : String(e)) }),
      { status: 502, headers: { 'Content-Type': 'application/json; charset=utf-8' } }
    );
  }
}
