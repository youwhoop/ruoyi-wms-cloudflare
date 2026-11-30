// 若依统一响应结构（与前端 src/utils/request.js 对应）
export const ok = (data = null, msg = '操作成功') =>
  json({ code: 200, msg, data })

export const fail = (msg = '操作失败', code = 500, data = null) =>
  json({ code, msg, data })

export const unauthorized = (msg = '未授权，请重新登录') => json({ code: 401, msg }, 401)

export function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

// 若依分页响应: { code, msg, rows, total }
export const page = (rows, total) =>
  json({ code: 200, msg: '查询成功', rows, total })

// 从 URL 读取若依标准分页参数
export function pageParams(url) {
  const pageNum = Math.max(1, parseInt(url.searchParams.get('pageNum') || '1', 10))
  const pageSize = Math.min(500, Math.max(1, parseInt(url.searchParams.get('pageSize') || '10', 10)))
  return { pageNum, pageSize, offset: (pageNum - 1) * pageSize }
}
