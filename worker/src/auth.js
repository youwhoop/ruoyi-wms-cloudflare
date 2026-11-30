// 鉴权模块：SHA-256 密码校验 + 轻量 JWT（HMAC-SHA256，Web Crypto）
const enc = new TextEncoder()

function base64url(buf) {
  const bytes = new Uint8Array(buf)
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64url(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/')
  while (str.length % 4) str += '='
  const bin = atob(str)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}

// SHA-256 十六进制（与 schema.sql 里种子密码一致）
export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(text))
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

async function importKey(secret) {
  return crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  )
}

// 生成 JWT: header.payload.signature
export async function signToken(payload, secret, expiresInSec = 604800) {
  const header = base64url(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })))
  const exp = Math.floor(Date.now() / 1000) + expiresInSec
  const body = base64url(enc.encode(JSON.stringify({ ...payload, exp })))
  const key = await importKey(secret)
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`${header}.${body}`))
  return `${header}.${body}.${base64url(sig)}`
}

// 校验 JWT，失败返回 null
export async function verifyToken(token, secret) {
  try {
    const parts = token.split('.')
    if (parts.length !== 3) return null
    const key = await importKey(secret)
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      fromBase64url(parts[2]),
      enc.encode(`${parts[0]}.${parts[1]}`)
    )
    if (!valid) return null
    const payload = JSON.parse(new TextDecoder().decode(fromBase64url(parts[1])))
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null
    return payload
  } catch {
    return null
  }
}

// 从请求头提取 Bearer token 并校验
export async function authFromRequest(request, secret) {
  const auth = request.headers.get('Authorization') || ''
  if (!auth.startsWith('Bearer ')) return null
  return verifyToken(auth.slice(7).trim(), secret)
}
