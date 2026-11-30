// D1 数据库查询助手（参数化查询，防注入）

export async function all(db, sql, params = []) {
  const r = await db.prepare(sql).bind(...params).all()
  return r.results || []
}

export async function one(db, sql, params = []) {
  return db.prepare(sql).bind(...params).first()
}

export async function run(db, sql, params = []) {
  return db.prepare(sql).bind(...params).run()
}

export async function count(db, sql, params = []) {
  const r = await one(db, sql, params)
  return Number(Object.values(r || {})[0] || 0)
}

// 通用列表查询（支持关键字模糊搜索 + 时间范围 + 分页）
export async function listQuery(db, table, opts) {
  const {
    where = [],
    params = [],
    order = 'id DESC',
    offset = 0,
    limit = 10,
  } = opts
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const rows = await all(
    db,
    `SELECT * FROM \`${table}\` ${whereSql} ORDER BY ${order} LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  )
  const total = await count(db, `SELECT COUNT(*) AS c FROM \`${table}\` ${whereSql}`, params)
  return { rows, total }
}

// 构建 LIKE 条件（多字段）
export function likeClause(fields, keyword) {
  if (!keyword) return { where: [], params: [] }
  return {
    where: [`(${fields.map((f) => `\`${f}\` LIKE ?`).join(' OR ')})`],
    params: fields.map(() => `%${keyword}%`),
  }
}
