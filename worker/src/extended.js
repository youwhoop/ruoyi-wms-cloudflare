/**
 * 若依 WMS —— 扩展接口模块（补全 MVP 之外缺失的功能）
 *
 * 覆盖：
 *   1. 系统管理实体 CRUD（用户/角色/菜单/部门/岗位/字典/配置/公告）
 *   2. 系统管理特殊动作（重置密码/改状态/个人中心/角色授权/数据权限等）
 *   3. 监控模块（操作日志/登录日志/在线用户/缓存监控）
 *   4. OSS 文件上传与管理（D1 存 base64，免费可用）
 *   5. 代码生成（gen_table）
 *
 * 统一入口 handleExtended()，返回 null 表示未匹配，便于主入口链式调用。
 */
import { ok, fail, page, pageParams } from './response.js'
import { sha256Hex } from './auth.js'
import { all, one, run, count, listQuery, likeClause } from './db.js'

// ============ 通用工具 ============
function escapeReg(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function nowStr() {
  return new Date().toISOString().slice(0, 19).replace('T', ' ')
}

function genId() {
  return String(Date.now()) + String(Math.floor(Math.random() * 1e6)).padStart(6, '0')
}

async function readBody(request) {
  try {
    return await request.json()
  } catch {
    return {}
  }
}

function rowsNoPwd(list) {
  return list.map((r) => {
    const o = { ...r }
    delete o.password
    return o
  })
}

// 构建树（部门/菜单/分类通用）
function buildTree(data) {
  const map = new Map()
  for (const d of data) {
    map.set(String(d[Object.keys(d).find((k) => k.endsWith('_id'))]), { ...d, children: [] })
  }
  const roots = []
  for (const node of map.values()) {
    const pid = String(node.parent_id || '0')
    const parent = map.get(pid)
    if (parent && parent !== node) parent.children.push(node)
    else roots.push(node)
  }
  return roots
}

// ============ 系统管理实体配置 ============
// pk: 主键字段；table: 表名；search: 模糊搜索字段；order: 排序；tree: 是否树形
const SYS_ENTITIES = {
  'system/user': {
    pk: 'user_id', table: 'sys_user', search: ['user_name', 'nick_name', 'phonenumber'],
    order: 'user_id ASC', softDel: 'del_flag', skipFields: ['password', 'postIds', 'roleIds'],
  },
  'system/role': {
    pk: 'role_id', table: 'sys_role', search: ['role_name', 'role_key'],
    order: 'role_sort ASC, role_id ASC', softDel: 'del_flag', skipFields: ['menuIds', 'deptIds'],
  },
  'system/menu': {
    pk: 'menu_id', table: 'sys_menu', search: ['menu_name'],
    order: 'parent_id ASC, order_num ASC', tree: true, skipFields: [],
  },
  'system/dept': {
    pk: 'dept_id', table: 'sys_dept', search: ['dept_name'],
    order: 'parent_id ASC, order_num ASC', softDel: 'del_flag', tree: true, skipFields: [],
  },
  'system/post': {
    pk: 'post_id', table: 'sys_post', search: ['post_name', 'post_code'],
    order: 'post_sort ASC, post_id ASC', skipFields: [],
  },
  'system/dict/type': {
    pk: 'dict_id', table: 'sys_dict_type', search: ['dict_name', 'dict_type'],
    order: 'dict_id ASC', skipFields: [],
  },
  'system/dict/data': {
    pk: 'dict_code', table: 'sys_dict_data', search: ['dict_label', 'dict_value'],
    order: 'dict_sort ASC, dict_code ASC', skipFields: [],
  },
  'system/config': {
    pk: 'config_id', table: 'sys_config', search: ['config_name', 'config_key'],
    order: 'config_id ASC', skipFields: [],
  },
  'system/notice': {
    pk: 'notice_id', table: 'sys_notice', search: ['notice_title'],
    order: 'notice_id DESC', skipFields: [],
  },
  'system/oss': {
    pk: 'oss_id', table: 'sys_oss', search: ['file_name', 'original_name'],
    order: 'oss_id DESC', skipFields: [],
  },
  'system/oss/config': {
    pk: 'oss_config_id', table: 'sys_oss_config', search: ['config_key'],
    order: 'oss_config_id ASC', skipFields: [],
  },
}

/**
 * 系统管理实体通用 CRUD
 */
async function handleSysEntity(p, method, url, request, env) {
  for (const [prefix, cfg] of Object.entries(SYS_ENTITIES)) {
    const base = '/' + prefix
    const pk = cfg.pk
    const softWhere = cfg.softDel ? [`\`${cfg.softDel}\`='0'`] : []

    // 列表（分页）
    if (p === `${base}/list` && method === 'GET') {
      const keyword = url.searchParams.get('keyword') || url.searchParams.get('name') || ''
      const lk = likeClause(cfg.search, keyword)
      const where = [...softWhere, ...lk.where]
      const params = [...lk.params]
      // 精确过滤参数（如 dict/data 的 dictType）
      for (const [k, v] of url.searchParams.entries()) {
        if (v && ['pageNum', 'pageSize', 'keyword', 'name', 'params', 'orderByColumn', 'isAsc'].includes(k)) continue
        if (cfg.search.includes(k) || k === 'dict_type' || k === 'status') {
          where.push(`\`${k}\`=?`)
          params.push(v)
        }
      }
      const pg = pageParams(url)
      const r = await listQuery(env.DB, cfg.table, {
        where, params, order: cfg.order, offset: pg.offset, limit: pg.pageSize,
      })
      return page(rowsNoPwd(r.rows), r.total)
    }

    // 不分页列表
    if (p === `${base}/listNoPage` && method === 'GET') {
      const data = await all(env.DB, `SELECT * FROM \`${cfg.table}\` ${softWhere.length ? 'WHERE ' + softWhere.join(' AND ') : ''} ORDER BY ${cfg.order} LIMIT 500`)
      return ok(rowsNoPwd(data))
    }

    // 树形
    if (p === `${base}/treeselect` && method === 'GET') {
      const data = await all(env.DB, `SELECT * FROM \`${cfg.table}\` ${softWhere.length ? 'WHERE ' + softWhere.join(' AND ') : ''} ORDER BY ${cfg.order} LIMIT 500`)
      return ok(buildTree(rowsNoPwd(data)))
    }

    // 单条查询 /{id}（id 可能是纯数字）
    const mDetail = p.match(new RegExp(`^${escapeReg(base)}/([0-9]+)$`))
    if (mDetail && method === 'GET') {
      const row = await one(env.DB, `SELECT * FROM \`${cfg.table}\` WHERE \`${pk}\`=?`, [mDetail[1]])
      return row ? ok(rowsNoPwd([row])[0]) : fail('记录不存在', 404)
    }

    // 新增
    if (p === base && method === 'POST') {
      const body = await readBody(request)
      const data = { ...body }
      delete data[pk]
      cfg.skipFields.forEach((k) => delete data[k])
      // 用户密码哈希
      if (prefix === 'system/user' && data.password) {
        data.password = await sha256Hex(data.password)
      }
      if (!data[pk]) data[pk] = genId()
      data.create_time = data.create_time || nowStr()
      const keys = Object.keys(data).filter((k) => data[k] !== undefined && data[k] !== null)
      const cols = keys.map((k) => `\`${k}\``).join(',')
      const marks = keys.map(() => '?').join(',')
      await run(env.DB, `INSERT INTO \`${cfg.table}\` (${cols}) VALUES (${marks})`, keys.map((k) => data[k]))
      // 用户关联表：岗位 / 角色
      if (prefix === 'system/user') {
        await syncUserRelations(env, data[pk], body)
      }
      // 角色关联表：菜单 / 部门
      if (prefix === 'system/role') {
        await syncRoleRelations(env, data[pk], body)
      }
      return ok(data[pk])
    }

    // 修改
    if (p === base && method === 'PUT') {
      const body = await readBody(request)
      const id = body[pk]
      if (!id) return fail('缺少 ' + pk, 400)
      const data = { ...body }
      delete data[pk]
      cfg.skipFields.forEach((k) => delete data[k])
      if (prefix === 'system/user' && data.password) {
        data.password = await sha256Hex(data.password)
      }
      data.update_time = nowStr()
      const keys = Object.keys(data).filter((k) => data[k] !== undefined && data[k] !== null)
      const sets = keys.map((k) => `\`${k}\`=?`).join(',')
      await run(env.DB, `UPDATE \`${cfg.table}\` SET ${sets} WHERE \`${pk}\`=?`, [...keys.map((k) => data[k]), id])
      if (prefix === 'system/user') await syncUserRelations(env, id, body)
      if (prefix === 'system/role') await syncRoleRelations(env, id, body)
      return ok()
    }

    // 删除（支持 /{ids} 逗号分隔）
    const mDel = p.match(new RegExp(`^${escapeReg(base)}/([0-9,]+)$`))
    if (mDel && method === 'DELETE') {
      const ids = mDel[1].split(',').filter(Boolean)
      const marks = ids.map(() => '?').join(',')
      if (cfg.softDel) {
        await run(env.DB, `UPDATE \`${cfg.table}\` SET \`${cfg.softDel}\`='2' WHERE \`${pk}\` IN (${marks})`, ids)
      } else {
        await run(env.DB, `DELETE FROM \`${cfg.table}\` WHERE \`${pk}\` IN (${marks})`, ids)
      }
      // 清理关联表
      if (prefix === 'system/user') {
        for (const id of ids) {
          await run(env.DB, 'DELETE FROM sys_user_role WHERE user_id=?', [id])
          await run(env.DB, 'DELETE FROM sys_user_post WHERE user_id=?', [id])
        }
      }
      if (prefix === 'system/role') {
        for (const id of ids) {
          await run(env.DB, 'DELETE FROM sys_role_menu WHERE role_id=?', [id])
          await run(env.DB, 'DELETE FROM sys_role_dept WHERE role_id=?', [id])
        }
      }
      return ok()
    }
  }
  return null
}

// 用户角色/岗位关联同步
async function syncUserRelations(env, userId, body) {
  if (Array.isArray(body.roleIds)) {
    await run(env.DB, 'DELETE FROM sys_user_role WHERE user_id=?', [userId])
    for (const rid of body.roleIds) {
      await run(env.DB, 'INSERT INTO sys_user_role (user_id,role_id) VALUES (?,?)', [userId, rid])
    }
  }
  if (Array.isArray(body.postIds)) {
    await run(env.DB, 'DELETE FROM sys_user_post WHERE user_id=?', [userId])
    for (const pid of body.postIds) {
      await run(env.DB, 'INSERT INTO sys_user_post (user_id,post_id) VALUES (?,?)', [userId, pid])
    }
  }
}

// 角色菜单/部门关联同步
async function syncRoleRelations(env, roleId, body) {
  if (Array.isArray(body.menuIds)) {
    await run(env.DB, 'DELETE FROM sys_role_menu WHERE role_id=?', [roleId])
    for (const mid of body.menuIds) {
      await run(env.DB, 'INSERT INTO sys_role_menu (role_id,menu_id) VALUES (?,?)', [roleId, mid])
    }
  }
  if (Array.isArray(body.deptIds)) {
    await run(env.DB, 'DELETE FROM sys_role_dept WHERE role_id=?', [roleId])
    for (const did of body.deptIds) {
      await run(env.DB, 'INSERT INTO sys_role_dept (role_id,dept_id) VALUES (?,?)', [roleId, did])
    }
  }
}

// ============ 系统管理特殊动作 ============
async function handleSysActions(p, method, url, request, env, claims) {
  // ---------- 用户 ----------
  // 重置密码
  if (p === '/system/user/resetPwd' && method === 'PUT') {
    const b = await readBody(request)
    if (!b.userId || !b.password) return fail('参数不完整', 400)
    await run(env.DB, 'UPDATE sys_user SET password=?, update_time=? WHERE user_id=?', [
      await sha256Hex(b.password), nowStr(), b.userId,
    ])
    return ok()
  }
  // 修改用户状态
  if (p === '/system/user/changeStatus' && method === 'PUT') {
    const b = await readBody(request)
    await run(env.DB, 'UPDATE sys_user SET status=?, update_time=? WHERE user_id=?', [b.status, nowStr(), b.userId])
    return ok()
  }
  // 个人中心：获取
  if (p === '/system/user/profile' && method === 'GET') {
    const u = await one(env.DB, 'SELECT * FROM sys_user WHERE user_id=?', [claims.userId])
    if (!u) return unauthorized()
    return ok(rowsNoPwd([u])[0])
  }
  // 个人中心：修改
  if (p === '/system/user/profile' && method === 'PUT') {
    const b = await readBody(request)
    const keys = ['nick_name', 'email', 'phonenumber', 'sex', 'avatar'].filter((k) => b[k] !== undefined)
    if (keys.length) {
      const sets = keys.map((k) => `\`${k}\`=?`).join(',')
      await run(env.DB, `UPDATE sys_user SET ${sets}, update_time=? WHERE user_id=?`, [...keys.map((k) => b[k]), nowStr(), claims.userId])
    }
    return ok()
  }
  // 修改本人密码
  if (p === '/system/user/profile/updatePwd' && method === 'PUT') {
    const b = await readBody(request)
    const u = await one(env.DB, 'SELECT password FROM sys_user WHERE user_id=?', [claims.userId])
    if (!u || u.password !== await sha256Hex(b.oldPassword || '')) return fail('原密码不正确', 500)
    await run(env.DB, 'UPDATE sys_user SET password=?, update_time=? WHERE user_id=?', [
      await sha256Hex(b.newPassword || ''), nowStr(), claims.userId,
    ])
    return ok()
  }
  // 头像上传
  if (p === '/system/user/profile/avatar' && method === 'POST') {
    const b = await readBody(request)
    const avatar = b.avatar || b.url || ''
    await run(env.DB, 'UPDATE sys_user SET avatar=?, update_time=? WHERE user_id=?', [avatar, nowStr(), claims.userId])
    return ok({ url: avatar, imgUrl: avatar })
  }
  // 查询用户已分配角色 / 全部角色
  if (/^\/system\/user\/authRole\/[0-9]+$/.test(p) && method === 'GET') {
    const uid = p.split('/').pop()
    const roles = await all(env.DB, `SELECT r.* FROM sys_role r
      JOIN sys_user_role ur ON r.role_id=ur.role_id WHERE ur.user_id=?`, [uid])
    const allRoles = await all(env.DB, "SELECT * FROM sys_role WHERE del_flag='0'")
    return ok({ roles, allRoles, userId: uid })
  }
  // 保存用户角色授权
  if (p === '/system/user/authRole' && method === 'PUT') {
    const b = await readBody(request)
    if (b.userId) {
      await run(env.DB, 'DELETE FROM sys_user_role WHERE user_id=?', [b.userId])
      for (const rid of (b.roleIds || [])) {
        await run(env.DB, 'INSERT INTO sys_user_role (user_id,role_id) VALUES (?,?)', [b.userId, rid])
      }
    }
    return ok()
  }
  // 用户部门树
  if (p === '/system/user/deptTree' && method === 'GET') {
    const data = await all(env.DB, "SELECT * FROM sys_dept WHERE del_flag='0' ORDER BY parent_id, order_num")
    return ok(buildTree(data))
  }

  // ---------- 角色 ----------
  // 角色状态
  if (p === '/system/role/changeStatus' && method === 'PUT') {
    const b = await readBody(request)
    await run(env.DB, 'UPDATE sys_role SET status=?, update_time=? WHERE role_id=?', [b.status, nowStr(), b.roleId])
    return ok()
  }
  // 数据权限
  if (p === '/system/role/dataScope' && method === 'PUT') {
    const b = await readBody(request)
    await run(env.DB, 'UPDATE sys_role SET data_scope=?, update_time=? WHERE role_id=?', [b.dataScope || '1', nowStr(), b.roleId])
    if (Array.isArray(b.deptIds)) {
      await run(env.DB, 'DELETE FROM sys_role_dept WHERE role_id=?', [b.roleId])
      for (const did of b.deptIds) {
        await run(env.DB, 'INSERT INTO sys_role_dept (role_id,dept_id) VALUES (?,?)', [b.roleId, did])
      }
    }
    return ok()
  }
  // 角色部门树
  if (/^\/system\/role\/deptTree\/[0-9]+$/.test(p) && method === 'GET') {
    const data = await all(env.DB, "SELECT * FROM sys_dept WHERE del_flag='0' ORDER BY parent_id, order_num")
    return ok(buildTree(data))
  }
  // 已分配 / 未分配用户
  if (p === '/system/role/authUser/allocatedList' && method === 'GET') {
    const roleId = url.searchParams.get('roleId')
    const data = await all(env.DB, `SELECT u.user_id,u.user_name,u.nick_name,u.email,u.phonenumber,u.status,u.dept_id,d.dept_name
      FROM sys_user u LEFT JOIN sys_dept d ON u.dept_id=d.dept_id
      JOIN sys_user_role ur ON u.user_id=ur.user_id WHERE ur.role_id=? AND u.del_flag='0'`, [roleId])
    return page(data, data.length)
  }
  if (p === '/system/role/authUser/unallocatedList' && method === 'GET') {
    const roleId = url.searchParams.get('roleId')
    const data = await all(env.DB, `SELECT u.user_id,u.user_name,u.nick_name,u.email,u.phonenumber,u.status,u.dept_id,d.dept_name
      FROM sys_user u LEFT JOIN sys_dept d ON u.dept_id=d.dept_id
      WHERE u.del_flag='0' AND u.user_id NOT IN (SELECT user_id FROM sys_user_role WHERE role_id=?)`, [roleId])
    return page(data, data.length)
  }
  // 取消授权（单个/全部）
  if (p === '/system/role/authUser/cancel' && method === 'PUT') {
    const b = await readBody(request)
    await run(env.DB, 'DELETE FROM sys_user_role WHERE role_id=? AND user_id=?', [b.roleId, b.userId])
    return ok()
  }
  if (p === '/system/role/authUser/cancelAll' && method === 'PUT') {
    const b = await readBody(request)
    await run(env.DB, 'DELETE FROM sys_user_role WHERE role_id=?', [b.roleId])
    return ok()
  }
  // 批量授权
  if (p === '/system/role/authUser/selectAll' && method === 'PUT') {
    const b = await readBody(request)
    for (const uid of (b.userIds || [])) {
      await run(env.DB, 'INSERT OR IGNORE INTO sys_user_role (user_id,role_id) VALUES (?,?)', [uid, b.roleId])
    }
    return ok()
  }

  // ---------- 菜单 ----------
  // 角色菜单树（含勾选）
  if (/^\/system\/menu\/roleMenuTreeselect\/[0-9]+$/.test(p) && method === 'GET') {
    const roleId = p.split('/').pop()
    const menus = await all(env.DB, 'SELECT * FROM sys_menu ORDER BY parent_id, order_num')
    const checked = await all(env.DB, 'SELECT menu_id FROM sys_role_menu WHERE role_id=?', [roleId])
    return ok({ menus: buildTree(menus), checkedKeys: checked.map((r) => r.menu_id) })
  }

  // ---------- 部门 ----------
  if (/^\/system\/dept\/list\/exclude\/[0-9]+$/.test(p) && method === 'GET') {
    const deptId = p.split('/').pop()
    const data = await all(env.DB, "SELECT * FROM sys_dept WHERE del_flag='0' AND dept_id != ? ORDER BY parent_id, order_num", [deptId])
    return ok(data)
  }

  // ---------- 配置 / 字典 刷新缓存（免费方案无需缓存，直接返回成功） ----------
  if (p === '/system/config/refreshCache' && method === 'PUT') return ok()
  if (p === '/system/dict/type/refreshCache' && method === 'PUT') return ok()
  if (p === '/system/config/updateByKey' && method === 'PUT') {
    const b = await readBody(request)
    await run(env.DB, 'UPDATE sys_config SET config_value=?, update_time=? WHERE config_key=?', [b.configValue, nowStr(), b.configKey])
    return ok()
  }

  return null
}

// 未授权占位（避免 import 遗漏）
const unauthorized = (msg = '未授权，请重新登录') => fail(msg, 401)

// ============ 监控模块 ============

/**
 * 记录登录日志（登录成功/失败都调用）
 */
export async function logLogin(env, userName, ip, status, msg) {
  try {
    await run(env.DB, `INSERT INTO sys_logininfor
      (info_id,user_name,ipaddr,login_location,browser,os,status,msg,login_time)
      VALUES (?,?,?,?,?,?,?,?,?)`, [
      genId(), userName || '', ip || '', '云端', 'Cloudflare', 'Worker', status, msg || '', nowStr(),
    ])
  } catch (e) {
    // 日志写入失败不影响主流程
  }
}

/**
 * 记录操作日志（写操作调用）
 */
export async function logOper(env, claims, method, url, request, title, status = '0', errorMsg = '') {
  try {
    await run(env.DB, `INSERT INTO sys_oper_log
      (oper_id,title,business_type,method,request_method,operator_type,oper_name,oper_url,oper_ip,oper_param,status,error_msg,oper_time)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, [
      genId(), title || '', title ? 1 : 0, method || '', request.method, 0,
      claims?.userName || 'unknown', url, request.headers.get('CF-Connecting-IP') || '', '',
      status, errorMsg, nowStr(),
    ])
  } catch (e) {
    // 日志写入失败不影响主流程
  }
}

/**
 * 监控路由：操作日志 / 登录日志 / 在线用户 / 缓存
 */
async function handleMonitor(p, method, url, request, env) {
  const pg = pageParams(url)

  // ---------- 操作日志 ----------
  if (p === '/monitor/operlog/list' && method === 'GET') {
    const keyword = url.searchParams.get('keyword') || ''
    const lk = likeClause(['title', 'oper_name', 'oper_url'], keyword)
    const r = await listQuery(env.DB, 'sys_oper_log', {
      where: lk.where, params: lk.params, order: 'oper_time DESC',
      offset: pg.offset, limit: pg.pageSize,
    })
    return page(r.rows, r.total)
  }
  if (/^\/monitor\/operlog\/[0-9]+$/.test(p) && method === 'DELETE') {
    const ids = p.split('/').pop().split(',')
    const marks = ids.map(() => '?').join(',')
    await run(env.DB, `DELETE FROM sys_oper_log WHERE oper_id IN (${marks})`, ids)
    return ok()
  }
  if (p === '/monitor/operlog/clean' && method === 'DELETE') {
    await run(env.DB, 'DELETE FROM sys_oper_log')
    return ok()
  }

  // ---------- 登录日志 ----------
  if (p === '/monitor/logininfor/list' && method === 'GET') {
    const keyword = url.searchParams.get('keyword') || ''
    const lk = likeClause(['user_name', 'ipaddr', 'msg'], keyword)
    const r = await listQuery(env.DB, 'sys_logininfor', {
      where: lk.where, params: lk.params, order: 'login_time DESC',
      offset: pg.offset, limit: pg.pageSize,
    })
    return page(r.rows, r.total)
  }
  if (/^\/monitor\/logininfor\/[0-9]+$/.test(p) && method === 'DELETE') {
    const ids = p.split('/').pop().split(',')
    const marks = ids.map(() => '?').join(',')
    await run(env.DB, `DELETE FROM sys_logininfor WHERE info_id IN (${marks})`, ids)
    return ok()
  }
  if (p === '/monitor/logininfor/clean' && method === 'DELETE') {
    await run(env.DB, 'DELETE FROM sys_logininfor')
    return ok()
  }
  if (p.startsWith('/monitor/logininfor/unlock/') && method === 'GET') {
    return ok() // 免费方案无登录失败锁定机制
  }

  // ---------- 在线用户 ----------
  if (p === '/monitor/online/list' && method === 'GET') {
    // 基于最近登录记录模拟在线用户（JWT 无状态，无法真正枚举）
    const keyword = url.searchParams.get('ipaddr') || url.searchParams.get('userName') || ''
    const lk = likeClause(['user_name', 'ipaddr'], keyword)
    const rows = await all(env.DB, `SELECT user_name, ipaddr, login_location, browser, os, login_time
      FROM sys_logininfor ${lk.where.length ? 'WHERE ' + lk.where.join(' AND ') : ''}
      ORDER BY login_time DESC LIMIT 100`, lk.params)
    // 去重，每个用户保留最新一条，并生成 tokenId
    const seen = new Set()
    const list = []
    for (const r of rows) {
      if (seen.has(r.user_name)) continue
      seen.add(r.user_name)
      list.push({
        tokenId: 'online-' + r.user_name,
        userName: r.user_name,
        ipaddr: r.ipaddr,
        loginLocation: r.login_location,
        browser: r.browser,
        os: r.os,
        loginTime: r.login_time,
      })
    }
    return page(list, list.length)
  }
  if (p.startsWith('/monitor/online/') && method === 'DELETE') {
    return ok() // 无状态 JWT 无法强制过期，返回成功
  }

  // ---------- 缓存监控 ----------
  if (p === '/monitor/cache' && method === 'GET') {
    return ok({
      commandStats: [],
      dbStats: [
        { name: 'D1 (SQLite)', key: 'ruoyi-wms', dbSize: 0, maxMemory: 0, usedMemory: 0 },
      ],
      info: { redis_version: 'N/A (Cloudflare Workers 无 Redis)', connected_clients: 0 },
    })
  }
  if (p === '/monitor/cache/getNames' && method === 'GET') {
    return ok(['login_tokens', 'sys_config', 'sys_dict', 'captcha_codes'])
  }
  if (p.startsWith('/monitor/cache/getKeys/') && method === 'GET') {
    const name = decodeURIComponent(p.slice('/monitor/cache/getKeys/'.length))
    const keys = {
      sys_config: (await all(env.DB, 'SELECT config_key AS k FROM sys_config')).map((r) => r.k),
      sys_dict: (await all(env.DB, 'SELECT DISTINCT dict_type AS k FROM sys_dict_data')).map((r) => r.k),
    }
    return ok(keys[name] || [])
  }
  if (p.startsWith('/monitor/cache/getValue/') && method === 'GET') {
    return ok('（Cloudflare 免费方案：缓存值来自 D1 配置，实时查询无需缓存）')
  }
  if (p.startsWith('/monitor/cache/clearCache') && method === 'DELETE') {
    return ok()
  }

  return null
}

// ============ OSS 文件上传与管理 ============
// Workers 无本地文件系统：文件以 data URL(base64) 存入 D1 的 sys_oss.url 字段。
// 免费层 D1 5GB 足够中小规模使用；单文件限制 2MB。

async function fileToDataUrl(file) {
  const buf = await file.arrayBuffer()
  const bytes = new Uint8Array(buf)
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk))
  }
  const b64 = btoa(binary)
  const mime = file.type || 'application/octet-stream'
  return `data:${mime};base64,${b64}`
}

async function handleOss(p, method, url, request, env, claims) {
  // 上传
  if (p === '/system/oss/upload' && method === 'POST') {
    try {
      const form = await request.formData()
      const file = form.get('file')
      if (!file || typeof file.arrayBuffer !== 'function') return fail('未找到上传文件', 400)
      if (file.size > 2 * 1024 * 1024) return fail('文件超过 2MB 限制（D1 免费方案）', 400)
      const dataUrl = await fileToDataUrl(file)
      const id = genId()
      const suffix = (file.name || '').split('.').pop() || ''
      await run(env.DB, `INSERT INTO sys_oss
        (oss_id,file_name,original_name,file_suffix,url,create_time,create_by,service)
        VALUES (?,?,?,?,?,?,?,?)`, [
        id, file.name || 'file', file.name || 'file', suffix, dataUrl, nowStr(),
        claims?.userName || 'admin', 'd1-dataurl',
      ])
      // 若依上传响应格式：{ code, msg, url, fileName, originalName }
      return json({
        code: 200, msg: '上传成功', url: dataUrl,
        fileName: file.name || 'file', originalName: file.name || 'file',
      })
    } catch (e) {
      return fail('上传失败: ' + (e && e.message ? e.message : String(e)), 500)
    }
  }

  // 按 id 串查询
  if (p.startsWith('/system/oss/listByIds/') && method === 'GET') {
    const ids = decodeURIComponent(p.slice('/system/oss/listByIds/'.length)).split(',').filter(Boolean)
    if (!ids.length) return ok([])
    const marks = ids.map(() => '?').join(',')
    const data = await all(env.DB, `SELECT * FROM sys_oss WHERE oss_id IN (${marks})`, ids)
    return ok(data)
  }

  // 配置列表 / 修改状态（前端 oss-config 页）
  if (p === '/system/oss/config/list' && method === 'GET') {
    const pg = pageParams(url)
    const r = await listQuery(env.DB, 'sys_oss_config', { order: 'oss_config_id ASC', offset: pg.offset, limit: pg.pageSize })
    return page(r.rows, r.total)
  }
  if (p === '/system/oss/config/changeStatus' && method === 'PUT') {
    const b = await readBody(request)
    await run(env.DB, 'UPDATE sys_oss_config SET status=?, update_time=? WHERE oss_config_id=?', [b.status, nowStr(), b.ossConfigId])
    return ok()
  }

  return null
}

// ============ 代码生成（gen_table） ============
async function handleGen(p, method, url, request, env) {
  if (p === '/tool/gen/list' && method === 'GET') {
    const pg = pageParams(url)
    const r = await listQuery(env.DB, 'gen_table', { order: 'table_id DESC', offset: pg.offset, limit: pg.pageSize })
    return page(r.rows, r.total)
  }
  if (/^\/tool\/gen\/[0-9]+$/.test(p) && method === 'GET') {
    const row = await one(env.DB, 'SELECT * FROM gen_table WHERE table_id=?', [p.split('/').pop()])
    return row ? ok(row) : fail('记录不存在', 404)
  }
  if (p === '/tool/gen' && method === 'PUT') {
    const b = await readBody(request)
    const keys = ['tableName', 'tableComment', 'className', 'functionName', 'author'].filter((k) => b[k] !== undefined)
    if (keys.length) {
      const sets = keys.map((k) => `\`${k}\`=?`).join(',')
      await run(env.DB, `UPDATE gen_table SET ${sets}, update_time=? WHERE table_id=?`, [...keys.map((k) => b[k]), nowStr(), b.tableId])
    }
    return ok()
  }
  if (/^\/tool\/gen\/[0-9]+$/.test(p) && method === 'DELETE') {
    const ids = p.split('/').pop().split(',')
    const marks = ids.map(() => '?').join(',')
    await run(env.DB, `DELETE FROM gen_table WHERE table_id IN (${marks})`, ids)
    return ok()
  }
  // 生成代码预览（简化：返回 Java/Vue 代码片段提示）
  if (/^\/tool\/gen\/preview\/[0-9]+$/.test(p) && method === 'GET') {
    return ok({ msg: 'Cloudflare 免费方案为 TypeScript 实现，代码生成功能不适用', files: {} })
  }
  return null
}

// ============ 注册 ============
async function handleRegister(p, method, request, env) {
  if (p === '/register' && method === 'POST') {
    const b = await readBody(request)
    const username = (b.username || '').trim()
    if (!username || !b.password) return fail('用户名或密码不能为空', 400)
    const exists = await one(env.DB, 'SELECT user_id FROM sys_user WHERE user_name=?', [username])
    if (exists) return fail('用户名已存在', 500)
    await run(env.DB, `INSERT INTO sys_user
      (user_id,user_name,nick_name,password,status,del_flag,create_time,create_by)
      VALUES (?,?,?,?,?,?,?,?)`, [
      genId(), username, b.nickName || username, await sha256Hex(b.password),
      '0', '0', nowStr(), username,
    ])
    return ok()
  }
  return null
}

// json 辅助（本地定义，避免额外 import）
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status, headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

// ============ 统一入口 ============
export async function handleExtended(p, method, url, request, env, claims) {
  // 顺序：系统特殊动作 → 系统实体 CRUD → 监控 → OSS → 代码生成 → 注册
  // 特殊动作需先于通用实体 CRUD（避免 /system/user/resetPwd 等被当成 id 查询）
  let r = await handleSysActions(p, method, url, request, env, claims)
  if (r) return r
  r = await handleSysEntity(p, method, url, request, env)
  if (r) return r
  r = await handleMonitor(p, method, url, request, env)
  if (r) return r
  r = await handleOss(p, method, url, request, env, claims)
  if (r) return r
  r = await handleGen(p, method, url, request, env)
  if (r) return r
  r = await handleRegister(p, method, request, env)
  if (r) return r
  return null
}

export { handleSysEntity, handleSysActions, handleMonitor }



