import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import bcrypt from 'bcryptjs'

const __dirname = dirname(fileURLToPath(import.meta.url))

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
}

const HTML_ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => HTML_ESCAPES[character])
}

export function safeNext(value) {
  if (typeof value !== 'string') return '/'
  if (value.length === 0 || value.length > 2048) return '/'
  if (!value.startsWith('/')) return '/'
  if (value.startsWith('//') || value.startsWith('/\\')) return '/'
  for (const character of value) {
    const code = character.charCodeAt(0)
    if (code <= 0x1f || code === 0x7f) return '/'
  }
  return value
}

export function loadUsers(path) {
  const users = new Map()
  const text = readFileSync(path, 'utf8')
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const separator = trimmed.indexOf(':')
    if (separator <= 0) continue
    const username = trimmed.slice(0, separator)
    const hash = trimmed.slice(separator + 1)
    if (/^\$2[abxy]\$/.test(hash)) users.set(username, hash)
  }
  return users
}

function base64url(value) {
  return Buffer.from(value).toString('base64url')
}

function sign(payload, secret) {
  return createHmac('sha256', secret).update(payload).digest('base64url')
}

export function createSession(user, { secret, ttlSeconds = 43200, now = Date.now() } = {}) {
  if (typeof user !== 'string' || user.length === 0) throw new Error('user is required')
  if (typeof secret !== 'string' || secret.length < 32) {
    throw new Error('secret must be at least 32 characters')
  }
  const exp = Math.floor(now / 1000) + Number(ttlSeconds)
  const payload = base64url(JSON.stringify({ u: user, exp }))
  return `${payload}.${sign(payload, secret)}`
}

export function verifySession(token, { secret, now = Date.now() } = {}) {
  if (typeof token !== 'string' || token.length === 0) return null
  if (typeof secret !== 'string' || secret.length < 32) return null
  const separator = token.lastIndexOf('.')
  if (separator <= 0) return null
  const payload = token.slice(0, separator)
  const signature = token.slice(separator + 1)
  const expected = sign(payload, secret)
  const receivedBytes = Buffer.from(signature)
  const expectedBytes = Buffer.from(expected)
  if (
    receivedBytes.length !== expectedBytes.length ||
    !timingSafeEqual(receivedBytes, expectedBytes)
  ) {
    return null
  }
  let data
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (typeof data?.u !== 'string' || typeof data?.exp !== 'number') return null
  if (data.exp * 1000 <= now) return null
  return data.u
}

function parseCookies(header) {
  const cookies = new Map()
  if (typeof header !== 'string') return cookies
  for (const part of header.split(';')) {
    const separator = part.indexOf('=')
    if (separator < 0) continue
    const name = part.slice(0, separator).trim()
    const raw = part.slice(separator + 1).trim()
    try {
      cookies.set(name, decodeURIComponent(raw))
    } catch {
      cookies.set(name, raw)
    }
  }
  return cookies
}

function send(response, status, headers, body = '') {
  response.writeHead(status, { ...SECURITY_HEADERS, ...headers })
  response.end(body)
}

function sendText(response, status, body) {
  send(response, status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
  }, body)
}

function sessionCookie(name, value, maxAge, secure) {
  const parts = [
    `${name}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ]
  if (secure) parts.push('Secure')
  return parts.join('; ')
}

function readBody(request, limit = 4096) {
  return new Promise((resolve, reject) => {
    let size = 0
    let exceeded = false
    const chunks = []
    request.on('data', (chunk) => {
      if (exceeded) return
      size += chunk.length
      if (size > limit) {
        exceeded = true
        reject(new Error('payload_too_large'))
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      if (!exceeded) resolve(Buffer.concat(chunks).toString('utf8'))
    })
    request.on('error', (error) => {
      if (!exceeded) reject(error)
    })
  })
}

function nextFromUrl(url) {
  if (url.search.startsWith('?next=')) {
    try {
      return safeNext(decodeURIComponent(url.search.slice('?next='.length)))
    } catch {
      return '/'
    }
  }
  return safeNext(url.searchParams.get('next'))
}

function renderLogin(template, { clientLabel, next, error }) {
  const errorHtml = error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ''
  const year = String(new Date().getFullYear())
  return template
    .replaceAll('{{CLIENT}}', () => escapeHtml(clientLabel))
    .replaceAll('{{NEXT}}', () => escapeHtml(safeNext(next)))
    .replaceAll('{{ERROR}}', () => errorHtml)
    .replaceAll('{{YEAR}}', () => year)
}

export function createApp(options = {}) {
  const secret = options.secret ?? process.env.AUTH_COOKIE_SECRET ?? ''
  if (secret.length < 32) {
    throw new Error('AUTH_COOKIE_SECRET must be at least 32 characters')
  }
  const htpasswdFile = options.htpasswdFile ?? process.env.AUTH_HTPASSWD_FILE ?? '/etc/auth/htpasswd'
  const users = options.users ?? loadUsers(htpasswdFile)
  const cookieName = options.cookieName ?? process.env.AUTH_COOKIE_NAME ?? 'sion_ml_session'
  const cookieSecure =
    options.cookieSecure ?? (process.env.AUTH_COOKIE_SECURE ?? 'true') !== 'false'
  const sessionTtl = Number(
    options.sessionTtlSeconds ?? process.env.AUTH_SESSION_TTL_SECONDS ?? 43200,
  )
  const clientLabel = options.clientLabel ?? process.env.AUTH_CLIENT_LABEL ?? 'SION Academy'
  const loginHtml = options.loginHtml ?? readFileSync(join(__dirname, 'login.html'), 'utf8')
  const loginCss = options.loginCss ?? readFileSync(join(__dirname, 'login.css'), 'utf8')
  const dummyHash =
    options.dummyHash ?? bcrypt.hashSync(randomBytes(16).toString('hex'), 10)

  async function authenticate(username, password) {
    if (typeof username !== 'string' || typeof password !== 'string') return false
    if (username.length === 0 || username.length > 128) return false
    if (password.length > 1024) return false
    const hash = users.get(username)
    const matches = await bcrypt.compare(password, hash ?? dummyHash)
    return Boolean(hash) && matches
  }

  return createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    const cookies = parseCookies(request.headers.cookie)

    if (request.method === 'GET' && url.pathname === '/healthz') {
      return sendText(response, 200, 'ok\n')
    }

    if (request.method === 'GET' && url.pathname === '/login.css') {
      return send(response, 200, {
        'Content-Type': 'text/css; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      }, loginCss)
    }

    if (request.method === 'GET' && url.pathname === '/login') {
      return send(response, 200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      }, renderLogin(loginHtml, {
        clientLabel,
        next: nextFromUrl(url),
        error: '',
      }))
    }

    if (request.method === 'POST' && url.pathname === '/login') {
      const contentType = String(request.headers['content-type'] ?? '').toLowerCase()
      if (!contentType.startsWith('application/x-www-form-urlencoded')) {
        return sendText(response, 415, 'unsupported media type\n')
      }
      let body
      try {
        body = await readBody(request)
      } catch {
        return sendText(response, 413, 'payload too large\n')
      }
      const params = new URLSearchParams(body)
      const username = (params.get('username') ?? '').trim()
      const password = params.get('password') ?? ''
      const next = safeNext(params.get('next'))
      if (!(await authenticate(username, password))) {
        return send(response, 200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        }, renderLogin(loginHtml, {
          clientLabel,
          next,
          error: 'Usuario o contraseña incorrectos.',
        }))
      }
      return send(response, 303, {
        Location: next,
        'Set-Cookie': sessionCookie(
          cookieName,
          createSession(username, { secret, ttlSeconds: sessionTtl }),
          sessionTtl,
          cookieSecure,
        ),
        'Cache-Control': 'no-store',
      })
    }

    if (request.method === 'GET' && url.pathname === '/verify') {
      const user = verifySession(cookies.get(cookieName), { secret })
      if (!user) return sendText(response, 401, 'unauthorized\n')
      return send(response, 200, {
        'X-Auth-User': encodeURIComponent(user),
        'Cache-Control': 'no-store',
      })
    }

    if (
      (request.method === 'GET' || request.method === 'POST') &&
      url.pathname === '/logout'
    ) {
      return send(response, 303, {
        Location: '/login',
        'Set-Cookie': sessionCookie(cookieName, '', 0, cookieSecure),
        'Cache-Control': 'no-store',
      })
    }

    return sendText(response, 404, 'not found\n')
  })
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  const port = Number(process.env.PORT ?? 8787)
  const server = createApp()
  server.listen(port, () => {
    console.log(`sion-ml-auth listening on ${port}`)
  })
}
