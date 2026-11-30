/**
 * 若依 WMS —— Cloudflare Workers 后端（免费方案 · 核心功能 MVP）
 * 用 D1(SQLite) 替代 MySQL，用 Web Crypto JWT 替代 Redis 会话。
 * 前端无需改动：所有 /prod-api/* 路径与原若依保持一致。
 */
import { ok, fail, unauthorized, json, page, pageParams } from './response.js'
import { sha256Hex, signToken, verifyToken, authFromRequest } from './auth.js'
import { all, one, run, count, listQuery, likeClause } from './db.js'
import { handleExtended, logLogin, logOper } from './extended.js'

// ============ 路由表配置 ============
// 每个实体定义：表名、可搜索字段、默认排序、是否分页
const ENTITIES = {
  'wms/warehouse': {
    table: 'wms_warehouse',
    search: ['warehouse_name', 'warehouse_code'],
    order: 'order_num ASC, id DESC',
  },
  'wms/item': {
    table: 'wms_item',
    search: ['item_name', 'item_code'],
    order: 'id DESC',
  },
  'wms/itemBrand': {
    table: 'wms_item_brand',
    search: ['brand_name'],
    order: 'id DESC',
  },
  'wms/itemCategory': {
    table: 'wms_item_category',
    search: ['category_name'],
    order: 'order_num ASC, id DESC',
  },
  'wms/itemSku': {
    table: 'wms_item_sku',
    search: ['sku_name', 'sku_code'],
    order: 'id DESC',
  },
  'wms/merchant': {
    table: 'wms_merchant',
    search: ['merchant_name', 'merchant_code'],
    order: 'id DESC',
  },
  'wms/receiptOrder': {
    table: 'wms_receipt_order',
    search: ['order_no', 'biz_order_no'],
    order: 'id DESC',
  },
  'wms/receiptOrderDetail': {
    table: 'wms_receipt_order_detail',
    search: [],
    order: 'id DESC',
  },
  'wms/shipmentOrder': {
    table: 'wms_shipment_order',
    search: ['order_no', 'biz_order_no'],
    order: 'id DESC',
  },
  'wms/shipmentOrderDetail': {
    table: 'wms_shipment_order_detail',
    search: [],
    order: 'id DESC',
  },
  'wms/movementOrder': {
    table: 'wms_movement_order',
    search: ['order_no'],
    order: 'id DESC',
  },
  'wms/movementOrderDetail': {
    table: 'wms_movement_order_detail',
    search: [],
    order: 'id DESC',
  },
  'wms/checkOrder': {
    table: 'wms_check_order',
    search: ['order_no'],
    order: 'id DESC',
  },
  'wms/checkOrderDetail': {
    table: 'wms_check_order_detail',
    search: [],
    order: 'id DESC',
  },
  'wms/inventory': {
    table: 'wms_inventory',
    search: [],
    order: 'id DESC',
  },
  'wms/inventoryHistory': {
    table: 'wms_inventory_history',
    search: [],
    order: 'id DESC',
  },
}

// ============ 工具函数 ============
function pathOf(url) {
  // 去掉 /prod-api 前缀与 query
  return url.pathname.replace(/^\/prod-api/, '') || '/'
}

function nowStr() {
  // 存 TEXT，格式与若依 datetime 一致
  return new Date().toISOString().slice(0, 19).replace('T', ' ')
}

// 生成类雪花 ID（字符串，避免 JS 精度问题）：时间戳 + 随机数
let _idSeq = 0
function genId() {
  _idSeq = (_idSeq + 1) % 10000
  return String(Date.now()) + String(_idSeq).padStart(4, '0') + String(Math.floor(Math.random() * 1000)).padStart(3, '0')
}

// 通用 POST/PUT body 解析（支持 JSON 与表单）
async function readBody(request) {
  const ct = request.headers.get('Content-Type') || ''
  if (ct.includes('application/json')) {
    try { return await request.json() } catch { return {} }
  }
  const form = await request.formData()
  const obj = {}
  for (const [k, v] of form.entries()) obj[k] = typeof v === 'string' ? v : ''
  return obj
}

// ============ 主入口 ============
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    const p = pathOf(url)
    const method = request.method

    // ---------- 无需鉴权的接口 ----------
    if (p === '/captchaImage' && method === 'GET') {
      // 免费方案关闭验证码校验，返回固定结构让前端不报错
      return ok({ uuid: 'cloudflare', img: '', captchaEnabled: false })
    }

    if (p === '/login' && method === 'POST') {
      const body = await readBody(request)
      const username = (body.username || '').trim()
      const ip = request.headers.get('CF-Connecting-IP') || ''
      const hash = await sha256Hex(body.password || '')
      const user = await one(env.DB, 'SELECT * FROM `sys_user` WHERE `user_name`=? AND `del_flag`="0"', [username])
      if (!user) {
        await logLogin(env, username, ip, '1', '用户名或密码错误')
        return fail('用户名或密码错误', 500)
      }
      if (user.password !== hash) {
        await logLogin(env, username, ip, '1', '用户名或密码错误')
        return fail('用户名或密码错误', 500)
      }
      if (user.status === '1') {
        await logLogin(env, username, ip, '1', '账号已停用')
        return fail('账号已停用', 500)
      }
      // 更新登录信息
      await run(env.DB, 'UPDATE `sys_user` SET `login_ip`=?, `login_date`=? WHERE `user_id`=?', [
        ip, nowStr(), user.user_id,
      ])
      await logLogin(env, username, ip, '0', '登录成功')
      const token = await signToken({ userId: user.user_id, userName: user.user_name }, env.JWT_SECRET)
      return ok({ token })
    }

    // ---------- 以下接口需要鉴权 ----------
    const claims = await authFromRequest(request, env.JWT_SECRET)
    if (!claims) return unauthorized()

    try {
      // 退出登录
      if (p === '/logout' && method === 'POST') return ok()

      // 获取用户信息
      if (p === '/getInfo' && method === 'GET') {
        const user = await one(env.DB, 'SELECT * FROM `sys_user` WHERE `user_id`=?', [claims.userId])
        if (!user) return unauthorized()
        const roles = await all(env.DB,
          `SELECT r.role_key FROM sys_role r
           JOIN sys_user_role ur ON r.role_id = ur.role_id
           WHERE ur.user_id = ?`, [claims.userId])
        const roleKeys = roles.length ? roles.map((r) => r.role_key) : ['ROLE_DEFAULT']
        // 超级管理员拥有全部权限
        const permissions = roleKeys.includes('admin')
          ? ['*:*']
          : await all(env.DB,
              `SELECT DISTINCT m.perms FROM sys_menu m
               JOIN sys_role_menu rm ON m.menu_id = rm.menu_id
               JOIN sys_user_role ur ON rm.role_id = ur.role_id
               WHERE ur.user_id = ? AND m.perms IS NOT NULL AND m.perms != ''`,
              [claims.userId]).then((rs) => rs.map((r) => r.perms))
        return ok({
          user: {
            userId: user.user_id,
            userName: user.user_name,
            nickName: user.nick_name,
            avatar: user.avatar || '',
            email: user.email || '',
            phonenumber: user.phonenumber || '',
            sex: user.sex,
            status: user.status,
          },
          roles: roleKeys,
          permissions,
        })
      }

      // 获取路由菜单
      if (p === '/getRouters' && method === 'GET') {
        const isAdmin = await one(env.DB,
          `SELECT 1 FROM sys_user_role ur JOIN sys_role r ON ur.role_id=r.role_id
           WHERE ur.user_id=? AND r.role_key='admin'`, [claims.userId])
        let menus
        if (isAdmin) {
          menus = await all(env.DB,
            `SELECT * FROM sys_menu WHERE menu_type IN ('M','C') AND status='0'
             ORDER BY parent_id, order_num`)
        } else {
          menus = await all(env.DB,
            `SELECT DISTINCT m.* FROM sys_menu m
             JOIN sys_role_menu rm ON m.menu_id=rm.menu_id
             JOIN sys_user_role ur ON rm.role_id=ur.role_id
             WHERE ur.user_id=? AND m.menu_type IN ('M','C') AND m.status='0'
             ORDER BY m.parent_id, m.order_num`, [claims.userId])
        }
        return ok(buildRouters(menus))
      }

      // ============ 系统管理：用户/角色/部门/菜单/字典/配置 ============
      const sysRoutes = await handleSystem(p, method, url, request, env, claims)
      if (sysRoutes) return sysRoutes

      // ============ WMS 业务通用 CRUD ============
      const entityResult = await handleEntity(p, method, url, request, env)
      if (entityResult) return entityResult

      // ============ WMS 业务动作（入库/出库/移库/盘点） ============
      const actionResult = await handleActions(p, method, request, env)
      if (actionResult) return actionResult

      // ============ 扩展接口：系统管理写操作 / 监控 / OSS / 代码生成 / 注册 ============
      const extResult = await handleExtended(p, method, url, request, env, claims)
      if (extResult) {
        // 写操作埋点操作日志
        if (['POST', 'PUT', 'DELETE'].includes(method)) {
          await logOper(env, claims, method, p, request, p.split('/').slice(-2).join('/'))
        }
        return extResult
      }

      return fail('接口不存在: ' + p, 404)
    } catch (e) {
      return fail('服务器错误: ' + (e && e.message ? e.message : String(e)), 500)
    }
  },
}

// ============ 菜单树构建（若依路由格式） ============
function buildRouters(menus) {
  const map = new Map()
  for (const m of menus) {
    // 若依前端路由约定：目录(M) component 用 Layout，菜单(C) 用实际组件路径
    const isDir = m.menu_type === 'M'
    map.set(m.menu_id, {
      name: m.menu_name,
      path: m.path,
      hidden: m.visible === '1',
      component: isDir ? 'Layout' : (m.component || undefined),
      meta: {
        title: m.menu_name,
        icon: m.icon,
        noCache: m.is_cache === '1',
        link: m.is_frame === '1' ? undefined : undefined,
      },
      children: [],
      _pid: m.parent_id,
      _order: m.order_num,
      _type: m.menu_type,
      _path: m.path,
    })
  }
  const roots = []
  for (const node of map.values()) {
    const parent = map.get(node._pid)
    if (parent) parent.children.push(node)
    else roots.push(node)
  }
  const clean = (nodes, isRoot = true) => {
    nodes.sort((a, b) => a._order - b._order)
    return nodes.map((n) => {
      const c = { ...n }
      // Vue Router 4 要求顶级路由 path 以 / 开头，否则 addRoute 抛
      // "Invalid path"，登录后卡在 "登录中..."。子路由保持相对路径。
      if (isRoot && c.path && !c.path.startsWith('/')) {
        c.path = '/' + c.path
        c._path = c.path
      }
      delete c._pid
      delete c._order
      if (!c.children.length) delete c.children
      else c.children = clean(c.children, false)
      // 单子路由且无 component 时，若依会用父级 component（这里简化保留）
      return c
    })
  }
  return clean(roots, true)
}

// ============ 系统管理路由 ============
async function handleSystem(p, method, url, request, env, claims) {
  // 用户列表
  if (p === '/system/user/list' && method === 'GET') {
    const userName = url.searchParams.get('userName') || ''
    const where = ['del_flag="0"']
    const params = []
    if (userName) { where.push('user_name LIKE ?'); params.push(`%${userName}%`) }
    const pg = pageParams(url)
    const r = await listQuery(env.DB, 'sys_user', {
      where, params, order: 'user_id ASC', offset: pg.offset, limit: pg.pageSize,
    })
    return page(rows(r.rows), r.total)
  }

  // 角色列表
  if (p === '/system/role/list' && method === 'GET') {
    const pg = pageParams(url)
    const r = await listQuery(env.DB, 'sys_role', { order: 'role_id ASC', offset: pg.offset, limit: pg.pageSize })
    return page(r.rows, r.total)
  }

  // 部门列表
  if (p === '/system/dept/list' && method === 'GET') {
    const data = await all(env.DB, 'SELECT * FROM sys_dept WHERE del_flag="0" ORDER BY order_num, dept_id')
    return ok(buildTree(data, 'parent_id', 'dept_id'))
  }
  if (p === '/system/dept/treeselect' && method === 'GET') {
    const data = await all(env.DB, 'SELECT * FROM sys_dept WHERE del_flag="0" ORDER BY order_num, dept_id')
    return ok(buildTree(data, 'parent_id', 'dept_id'))
  }

  // 岗位列表
  if (p === '/system/post/list' && method === 'GET') {
    const pg = pageParams(url)
    const r = await listQuery(env.DB, 'sys_post', { order: 'post_id ASC', offset: pg.offset, limit: pg.pageSize })
    return page(r.rows, r.total)
  }

  // 菜单列表
  if (p === '/system/menu/list' && method === 'GET') {
    const data = await all(env.DB, 'SELECT * FROM sys_menu ORDER BY parent_id, order_num')
    return page(data, data.length)
  }
  if (p === '/system/menu/treeselect' && method === 'GET') {
    const data = await all(env.DB, `SELECT * FROM sys_menu WHERE menu_type IN ('M','C') ORDER BY parent_id, order_num`)
    return ok(buildTree(data, 'parent_id', 'menu_id'))
  }

  // 字典类型列表
  if (p === '/system/dict/type/list' && method === 'GET') {
    const pg = pageParams(url)
    const r = await listQuery(env.DB, 'sys_dict_type', { order: 'dict_id ASC', offset: pg.offset, limit: pg.pageSize })
    return page(r.rows, r.total)
  }
  if (p === '/system/dict/type/optionselect' && method === 'GET') {
    return ok(await all(env.DB, 'SELECT dict_name, dict_type FROM sys_dict_type'))
  }

  // 字典数据列表
  if (p === '/system/dict/data/list' && method === 'GET') {
    const dictType = url.searchParams.get('dictType') || ''
    const where = dictType ? ['dict_type=?'] : []
    const params = dictType ? [dictType] : []
    const pg = pageParams(url)
    const r = await listQuery(env.DB, 'sys_dict_data', { where, params, order: 'dict_code ASC', offset: pg.offset, limit: pg.pageSize })
    return page(r.rows, r.total)
  }
  if (p.startsWith('/system/dict/data/type/') && method === 'GET') {
    const type = decodeURIComponent(p.split('/').pop())
    return ok(await all(env.DB, 'SELECT dict_value, dict_label, dict_type, list_class FROM sys_dict_data WHERE dict_type=? ORDER BY dict_sort', [type]))
  }

  // 参数配置列表
  if (p === '/system/config/list' && method === 'GET') {
    const pg = pageParams(url)
    const r = await listQuery(env.DB, 'sys_config', { order: 'config_id ASC', offset: pg.offset, limit: pg.pageSize })
    return page(r.rows, r.total)
  }
  if (p.startsWith('/system/config/configKey/') && method === 'GET') {
    const key = decodeURIComponent(p.split('/').pop())
    const row = await one(env.DB, 'SELECT config_value FROM sys_config WHERE config_key=?', [key])
    return ok(row?.config_value || '')
  }

  // 通知公告列表
  if (p === '/system/notice/list' && method === 'GET') {
    const pg = pageParams(url)
    const r = await listQuery(env.DB, 'sys_notice', { order: 'notice_id DESC', offset: pg.offset, limit: pg.pageSize })
    return page(r.rows, r.total)
  }

  return null
}

function rows(list) {
  return list.map((r) => {
    const o = { ...r }
    delete o.password
    return o
  })
}

// ============ 通用实体 CRUD ============
async function handleEntity(p, method, url, request, env) {
  // 匹配 /xxx/list  /xxx/listNoPage  /xxx/{id}  /xxx
  for (const [prefix, cfg] of Object.entries(ENTITIES)) {
    const base = '/' + prefix

    // 列表（分页）
    if (p === `${base}/list` && method === 'GET') {
      const keyword = url.searchParams.get('keyword') || url.searchParams.get('name') || ''
      const lk = likeClause(cfg.search, keyword)
      // 支持额外过滤参数（精确匹配字段）
      const where = [...lk.where]
      const params = [...lk.params]
      for (const [k, v] of url.searchParams.entries()) {
        if (v && ['pageNum', 'pageSize', 'keyword', 'name', 'params', 'orderByColumn', 'isAsc'].includes(k)) continue
        if (k in cfg || cfg.search.includes(k) || ['warehouse_id', 'sku_id', 'item_id', 'order_id', 'order_status', 'category_id'].includes(k)) {
          where.push(`\`${k}\`=?`)
          params.push(v)
        }
      }
      const pg = pageParams(url)
      const r = await listQuery(env.DB, cfg.table, { where, params, order: cfg.order, offset: pg.offset, limit: pg.pageSize })
      return page(r.rows, r.total)
    }

    // 不分页列表
    if (p === `${base}/listNoPage` && method === 'GET') {
      const data = await all(env.DB, `SELECT * FROM \`${cfg.table}\` ORDER BY ${cfg.order} LIMIT 500`)
      return ok(data)
    }

    // 树形结构（物料分类）
    if (p === `${base}/treeselect` && method === 'GET') {
      const data = await all(env.DB, `SELECT * FROM \`${cfg.table}\` ORDER BY ${cfg.order} LIMIT 500`)
      return ok(buildTree(data))
    }

    // 单条查询 /{id}
    const mDetail = p.match(new RegExp(`^${escapeReg(base)}/(\\d+)$`))
    if (mDetail && method === 'GET') {
      const row = await one(env.DB, `SELECT * FROM \`${cfg.table}\` WHERE id=?`, [mDetail[1]])
      return row ? ok(row) : fail('记录不存在', 404)
    }

    // 新增
    if (p === base && method === 'POST') {
      const body = await readBody(request)
      if (!body.id) body.id = genId() // TEXT 主键不自增，自动生成
      const keys = Object.keys(body).filter((k) => body[k] !== undefined)
      const cols = keys.map((k) => `\`${k}\``).join(',')
      const marks = keys.map(() => '?').join(',')
      await run(env.DB, `INSERT INTO \`${cfg.table}\` (${cols}) VALUES (${marks})`, keys.map((k) => body[k]))
      return ok(body.id)
    }

    // 修改
    if (p === base && method === 'PUT') {
      const body = await readBody(request)
      if (!body.id) return fail('缺少 id', 400)
      const keys = Object.keys(body).filter((k) => k !== 'id' && body[k] !== undefined)
      const sets = keys.map((k) => `\`${k}\`=?`).join(',')
      await run(env.DB, `UPDATE \`${cfg.table}\` SET ${sets} WHERE id=?`, [...keys.map((k) => body[k]), body.id])
      return ok()
    }

    // 删除（支持 /{ids} 逗号分隔）
    const mDel = p.match(new RegExp(`^${escapeReg(base)}/([0-9,]+)$`))
    if (mDel && method === 'DELETE') {
      const ids = mDel[1].split(',').filter(Boolean)
      const marks = ids.map(() => '?').join(',')
      await run(env.DB, `DELETE FROM \`${cfg.table}\` WHERE id IN (${marks})`, ids)
      return ok()
    }
  }
  return null
}

// ============ 业务动作：入库/出库/移库/盘点（含库存联动） ============
async function handleActions(p, method, request, env) {
  // 生成入库单号
  if (p === '/wms/receiptOrder/generate/no' && method === 'GET') {
    const no = 'RK' + Date.now().toString().slice(-10)
    return ok(no)
  }

  // 入库确认
  if (p === '/wms/receiptOrder/warehousing' && method === 'PUT') {
    const body = await readBody(request)
    const id = body.id
    if (!id) return fail('缺少单据 id', 400)
    const details = await all(env.DB, 'SELECT * FROM wms_receipt_order_detail WHERE order_id=?', [id])
    for (const d of details) {
      if (!d.sku_id || !d.quantity || !d.warehouse_id) continue
      const exist = await one(env.DB,
        'SELECT * FROM wms_inventory WHERE sku_id=? AND warehouse_id=?', [d.sku_id, d.warehouse_id])
      if (exist) {
        await run(env.DB, 'UPDATE wms_inventory SET quantity=quantity+?, update_time=? WHERE id=?',
          [d.quantity, nowStr(), exist.id])
      } else {
        await run(env.DB,
          'INSERT INTO wms_inventory (id,sku_id,warehouse_id,quantity,create_time,update_time) VALUES (?,?,?,?,?,?)',
          [genId(), d.sku_id, d.warehouse_id, d.quantity, nowStr(), nowStr()])
      }
      await run(env.DB,
        'INSERT INTO wms_inventory_history (id,sku_id,warehouse_id,quantity,order_type,create_time) VALUES (?,?,?,?,?,?)',
        [genId(), d.sku_id, d.warehouse_id, d.quantity, '入库', nowStr()])
    }
    await run(env.DB, 'UPDATE wms_receipt_order SET order_status=2, update_time=? WHERE id=?', [nowStr(), id])
    return ok()
  }

  // 出库确认
  if (p === '/wms/shipmentOrder/shipment' && method === 'PUT') {
    const body = await readBody(request)
    const id = body.id
    if (!id) return fail('缺少单据 id', 400)
    const details = await all(env.DB, 'SELECT * FROM wms_shipment_order_detail WHERE order_id=?', [id])
    for (const d of details) {
      if (!d.sku_id || !d.quantity || !d.warehouse_id) continue
      const exist = await one(env.DB,
        'SELECT * FROM wms_inventory WHERE sku_id=? AND warehouse_id=?', [d.sku_id, d.warehouse_id])
      if (exist) {
        await run(env.DB, 'UPDATE wms_inventory SET quantity=MAX(0, quantity-?), update_time=? WHERE id=?',
          [d.quantity, nowStr(), exist.id])
      }
      await run(env.DB,
        'INSERT INTO wms_inventory_history (id,sku_id,warehouse_id,quantity,order_type,create_time) VALUES (?,?,?,?,?,?)',
        [genId(), d.sku_id, d.warehouse_id, -d.quantity, '出库', nowStr()])
    }
    await run(env.DB, 'UPDATE wms_shipment_order SET order_status=2, update_time=? WHERE id=?', [nowStr(), id])
    return ok()
  }

  // 移库确认
  if (p === '/wms/movementOrder/move' && method === 'PUT') {
    const body = await readBody(request)
    const id = body.id
    if (!id) return fail('缺少单据 id', 400)
    const details = await all(env.DB, 'SELECT * FROM wms_movement_order_detail WHERE order_id=?', [id])
    const order = await one(env.DB, 'SELECT * FROM wms_movement_order WHERE id=?', [id])
    for (const d of details) {
      if (!d.sku_id || !d.quantity) continue
      // 扣减源仓
      await run(env.DB, 'UPDATE wms_inventory SET quantity=MAX(0,quantity-?) WHERE sku_id=? AND warehouse_id=?',
        [d.quantity, d.sku_id, order?.source_warehouse_id])
      // 增加目标仓
      const target = await one(env.DB,
        'SELECT * FROM wms_inventory WHERE sku_id=? AND warehouse_id=?', [d.sku_id, order?.target_warehouse_id])
      if (target) {
        await run(env.DB, 'UPDATE wms_inventory SET quantity=quantity+? WHERE id=?', [d.quantity, target.id])
      } else if (order?.target_warehouse_id) {
        await run(env.DB,
          'INSERT INTO wms_inventory (id,sku_id,warehouse_id,quantity,create_time) VALUES (?,?,?,?,?)',
          [genId(), d.sku_id, order.target_warehouse_id, d.quantity, nowStr()])
      }
    }
    await run(env.DB, 'UPDATE wms_movement_order SET order_status=2, update_time=? WHERE id=?', [nowStr(), id])
    return ok()
  }

  // 盘点确认
  if (p === '/wms/checkOrder/check' && method === 'PUT') {
    const body = await readBody(request)
    const id = body.id
    if (!id) return fail('缺少单据 id', 400)
    const details = await all(env.DB, 'SELECT * FROM wms_check_order_detail WHERE order_id=?', [id])
    for (const d of details) {
      if (!d.sku_id || !d.warehouse_id) continue
      await run(env.DB,
        'UPDATE wms_inventory SET quantity=?, update_time=? WHERE sku_id=? AND warehouse_id=?',
        [d.check_quantity ?? d.quantity, nowStr(), d.sku_id, d.warehouse_id])
    }
    await run(env.DB, 'UPDATE wms_check_order SET order_status=2, update_time=? WHERE id=?', [nowStr(), id])
    return ok()
  }

  // 库存看板：按仓库汇总
  if (p === '/wms/inventory/boardList/warehouse' && method === 'GET') {
    const rows = await all(env.DB,
      `SELECT w.warehouse_name AS name, SUM(i.quantity) AS value
       FROM wms_inventory i LEFT JOIN wms_warehouse w ON i.warehouse_id=w.id
       GROUP BY i.warehouse_id`)
    return ok(rows)
  }

  // 通用 boardList（按 sku 等）
  const boardMatch = p.match(/^\/wms\/inventory\/boardList\/(\d+)$/)
  if (boardMatch && method === 'GET') {
    const rows = await all(env.DB,
      `SELECT s.sku_name AS name, SUM(i.quantity) AS value
       FROM wms_inventory i LEFT JOIN wms_item_sku s ON i.sku_id=s.id
       WHERE i.warehouse_id=? GROUP BY i.sku_id`, [boardMatch[1]])
    return ok(rows)
  }

  return null
}

function escapeReg(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function buildTree(data, pidField = 'parent_id', idField = 'id') {
  const map = new Map()
  for (const d of data) map.set(d[idField], { ...d, children: [] })
  const roots = []
  for (const d of map.values()) {
    const parent = map.get(d[pidField])
    if (parent) parent.children.push(d)
    else roots.push(d)
  }
  return roots
}
