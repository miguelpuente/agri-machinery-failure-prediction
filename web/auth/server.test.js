import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import bcrypt from 'bcryptjs'

import {
  createApp,
  createSession,
  loadUsers,
  safeNext,
  verifySession,
} from './server.js'

function tempHtpasswd(user = 'sion', password = 'sion') {
  const dir = mkdtempSync(join(tmpdir(), 'ml-auth-'))
  const file = join(dir, 'htpasswd')
  const hash = bcrypt.hashSync(password, 4)
  writeFileSync(file, `# demo credentials\n${user}:${hash}\n`)
  return file
}

async function startApp(options) {
  const server = createApp({
    htpasswdFile: tempHtpasswd(),
    secret: 's'.repeat(32),
    cookieSecure: false,
    clientLabel: 'SION Academy',
    ...options,
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { server, base: `http://127.0.0.1:${server.address().port}` }
}

test('safeNext only allows same-origin absolute paths', () => {
  assert.equal(safeNext('/'), '/')
  assert.equal(safeNext('/labs?dia=21'), '/labs?dia=21')
  assert.equal(safeNext('//evil.example'), '/')
  assert.equal(safeNext('/\\evil.example'), '/')
  assert.equal(safeNext('https://evil.example'), '/')
  assert.equal(safeNext(''), '/')
  assert.equal(safeNext(null), '/')
  assert.equal(safeNext('/ok\u0000'), '/')
  const maxPath = '/' + 'a'.repeat(2047)
  assert.equal(safeNext(maxPath), maxPath)
  assert.equal(safeNext('/' + 'a'.repeat(2048)), '/')
})

test('loadUsers parses bcrypt entries and skips comments', () => {
  const users = loadUsers(tempHtpasswd('ana', 'secret'))
  assert.equal(users.has('ana'), true)
  assert.match(users.get('ana'), /^\$2[abxy]\$/)
})

test('session round-trip, tampering and expiry', () => {
  const secret = 's'.repeat(32)
  const token = createSession('sion', { secret, ttlSeconds: 60, now: 1_000_000 })

  assert.equal(verifySession(token, { secret, now: 1_000_000 }), 'sion')
  assert.equal(verifySession(token, { secret: 'x'.repeat(32), now: 1_000_000 }), null)

  const [payload, signature] = token.split('.')
  const tamperedPayload = `${payload.slice(0, -1)}${payload.slice(-1) === 'A' ? 'B' : 'A'}.${signature}`
  assert.equal(verifySession(tamperedPayload, { secret, now: 1_000_000 }), null)
  const tamperedSignature = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`
  assert.equal(verifySession(`${payload}.${tamperedSignature}`, { secret, now: 1_000_000 }), null)

  assert.equal(verifySession(token, { secret, now: 1_060_001 }), null)
})

test('branded login, session gate and logout', async (t) => {
  const { server, base } = await startApp()
  t.after(() => server.close())

  const loginPage = await fetch(`${base}/login`)
  assert.equal(loginPage.status, 200)
  const html = await loginPage.text()
  assert.match(html, /Acceso privado/)
  assert.match(html, /SION Academy/)
  assert.match(html, /Edición privada · SION Academy · Piloto/)
  assert.match(html, /name="next" value="\/"/)

  const safePage = await fetch(`${base}/login?next=${encodeURIComponent('//evil.example')}`)
  assert.match(await safePage.text(), /name="next" value="\/"/)

  const css = await fetch(`${base}/login.css`)
  assert.equal(css.status, 200)
  assert.match(css.headers.get('content-type'), /text\/css/)

  const bad = await fetch(`${base}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username: 'sion', password: 'wrong', next: '/' }),
  })
  assert.equal(bad.status, 200)
  assert.match(await bad.text(), /Usuario o contraseña incorrectos/)
  assert.equal(bad.headers.get('set-cookie'), null)

  const good = await fetch(`${base}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username: 'sion', password: 'sion', next: '/' }),
    redirect: 'manual',
  })
  assert.equal(good.status, 303)
  assert.equal(good.headers.get('location'), '/')
  const setCookie = good.headers.get('set-cookie')
  assert.match(setCookie, /sion_ml_session=/)
  assert.match(setCookie, /HttpOnly/)
  assert.match(setCookie, /SameSite=Lax/)
  const cookie = setCookie.split(';')[0]

  const evil = await fetch(`${base}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username: 'sion', password: 'sion', next: '//evil.example' }),
    redirect: 'manual',
  })
  assert.equal(evil.headers.get('location'), '/')

  const noCookie = await fetch(`${base}/verify`)
  assert.equal(noCookie.status, 401)
  assert.equal(noCookie.headers.get('www-authenticate'), null)

  const verified = await fetch(`${base}/verify`, { headers: { cookie } })
  assert.equal(verified.status, 200)
  assert.equal(verified.headers.get('x-auth-user'), 'sion')

  const logout = await fetch(`${base}/logout`, { redirect: 'manual' })
  assert.equal(logout.status, 303)
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/)
})

test('rejects non-form content types', async (t) => {
  const { server, base } = await startApp()
  t.after(() => server.close())

  for (const contentType of ['application/json', 'text/plain']) {
    const response = await fetch(`${base}/login`, {
      method: 'POST',
      headers: { 'content-type': contentType },
      body: 'username=sion&password=sion&next=/',
      redirect: 'manual',
    })
    assert.equal(response.status, 415)
    assert.equal(response.headers.get('set-cookie'), null)
  }
})

test('enforces the 4 KiB body limit cleanly', async (t) => {
  const { server, base } = await startApp()
  t.after(() => server.close())

  const baseBody = 'username=sion&password=sion&next=/'
  const padded = (size) => baseBody + '&pad=' + 'x'.repeat(size - baseBody.length - 5)

  const accepted = await fetch(`${base}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: padded(4096),
    redirect: 'manual',
  })
  assert.equal(accepted.status, 303)

  const rejected = await fetch(`${base}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: padded(4097),
    redirect: 'manual',
  })
  assert.equal(rejected.status, 413)
})

test('does not expand dollar patterns from next', async (t) => {
  const { server, base } = await startApp()
  t.after(() => server.close())

  for (const next of ['/$`', '/$&']) {
    const html = await (await fetch(`${base}/login?next=${encodeURIComponent(next)}`)).text()
    assert.equal((html.match(/<!doctype html>/gi) ?? []).length, 1)
    assert.ok(!html.includes('{{NEXT}}amp;'))
  }
})

test('sets Secure and the 12-hour TTL', async (t) => {
  const { server, base } = await startApp({ cookieSecure: true })
  t.after(() => server.close())

  const response = await fetch(`${base}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username: 'sion', password: 'sion', next: '/' }),
    redirect: 'manual',
  })
  assert.equal(response.status, 303)
  const setCookie = response.headers.get('set-cookie')
  assert.match(setCookie, /; Secure/)
  assert.match(setCookie, /Max-Age=43200/)

  const secret = 's'.repeat(32)
  const token = createSession('sion', { secret, ttlSeconds: 43200, now: 1_000_000 })
  assert.equal(verifySession(token, { secret, now: 1_000_000 + 43_200_000 - 1 }), 'sion')
  assert.equal(verifySession(token, { secret, now: 1_000_000 + 43_200_000 }), null)
})

test('unknown users get the generic error', async (t) => {
  const { server, base } = await startApp()
  t.after(() => server.close())

  const response = await fetch(`${base}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username: 'nobody', password: 'x', next: '/' }),
  })
  assert.equal(response.status, 200)
  assert.match(await response.text(), /Usuario o contraseña incorrectos/)
  assert.equal(response.headers.get('set-cookie'), null)
})

test('preserves the full next path and query', async (t) => {
  const { server, base } = await startApp()
  t.after(() => server.close())

  const page = await (await fetch(`${base}/login?next=/labs?x=1&dia=5`)).text()
  assert.match(page, /name="next" value="\/labs\?x=1&amp;dia=5"/)

  const response = await fetch(`${base}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username: 'sion', password: 'sion', next: '/labs?x=1&dia=5' }),
    redirect: 'manual',
  })
  assert.equal(response.headers.get('location'), '/labs?x=1&dia=5')
})
