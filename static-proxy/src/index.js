/**
 * 静态托管代理 Worker
 *
 * 背景：Cloudflare Pages 自定义域名 API 拒绝 .vip 后缀（invalid TLD），
 *       无法把 wms.sszs.vip 直接绑到 Pages。但 Worker Route 支持 .vip。
 * 方案：本 Worker 把 wms.sszs.vip 的所有请求反向代理到 ruoyi-wms.pages.dev，
 *       再通过 Worker Route 把 wms.sszs.vip/* 指向本 Worker。
 *
 * 前端页面里的 /prod-api/* 请求会走到 Pages 的 Functions 代理，
 * 由它转发到后端 Workers，链路完整。
 */

const UPSTREAM = 'https://ruoyi-wms.pages.dev'

export default {
  async fetch(request, env, ctx) {
    const incoming = new URL(request.url)
    const target = new URL(incoming.pathname + incoming.search, UPSTREAM)

    const headers = new Headers(request.headers)
    // 让上游 Pages 认为请求来自自己的域名
    headers.set('host', UPSTREAM.replace(/^https?:\/\//, ''))
    headers.set('X-Forwarded-Host', incoming.host)
    headers.set('X-Forwarded-Proto', 'https')

    const init = {
      method: request.method,
      headers,
      redirect: 'manual',
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      init.body = request.body
    }

    try {
      const resp = await fetch(target.toString(), init)
      const respHeaders = new Headers(resp.headers)
      // 删除逐跳头（前面加分号，避免与上一行被 ASI 连成数组下标访问）
      ;['connection', 'keep-alive', 'transfer-encoding'].forEach((h) => respHeaders.delete(h))
      // 把响应里的 pages.dev 绝对链接替换为自定义域名
      const ct = respHeaders.get('content-type') || ''
      if (ct.includes('text/html') || ct.includes('application/javascript') || ct.includes('text/css')) {
        let body = await resp.text()
        body = body.split(UPSTREAM).join('https://wms.sszs.vip')
        return new Response(body, { status: resp.status, headers: respHeaders })
      }
      return new Response(resp.body, { status: resp.status, headers: respHeaders })
    } catch (e) {
      return new Response(
        JSON.stringify({ code: 502, msg: '静态托管上游不可达: ' + (e && e.message ? e.message : String(e)) }),
        { status: 502, headers: { 'Content-Type': 'application/json; charset=utf-8' } }
      )
    }
  },
}
