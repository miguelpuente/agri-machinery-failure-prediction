import AxeBuilder from '@axe-core/playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright'

const base = (process.env.BASE_URL ?? 'https://ml.sion.net.ar').replace(/\/$/, '')
const user = process.env.ML_USER ?? 'sion'
const pass = process.env.ML_PASS ?? 'sion'
const artifacts = process.env.AUDIT_ARTIFACTS ?? 'audit-artifacts'
const days = Array.from({ length: 24 }, (_, index) => index + 1)

const viewports = [
  { name: 'desktop', width: 1440, height: 1000 },
  { name: 'mobile', width: 390, height: 844 },
]

const failures = []
const browser = await chromium.launch()

function measureLayout() {
  const panel = document.querySelector('.modal-panel')
  if (!panel) return { error: 'no-panel' }

  const panelRect = panel.getBoundingClientRect()
  const aside = panel.querySelector('aside')
  const main = aside?.previousElementSibling
  const asideRect = aside?.getBoundingClientRect()
  const mainRect = main?.getBoundingClientRect()

  const clippedByScroll = (element) => {
    let node = element.parentElement
    while (node && node !== panel) {
      const style = getComputedStyle(node)
      if (['auto', 'scroll', 'hidden'].includes(style.overflowX)) return true
      node = node.parentElement
    }
    return false
  }

  const offenders = []
  const seen = new Set()
  for (const element of panel.querySelectorAll('*')) {
    const rect = element.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) continue
    const style = getComputedStyle(element)
    if (style.position === 'fixed') continue
    if (rect.right > panelRect.right + 2 || rect.left < panelRect.left - 2) {
      if (clippedByScroll(element)) continue
      const className = typeof element.className === 'string' ? element.className : ''
      const key = `${element.tagName}.${className}`.slice(0, 120)
      if (seen.has(key)) continue
      seen.add(key)
      offenders.push({ tag: element.tagName, cls: key, left: Math.round(rect.left), right: Math.round(rect.right) })
      if (offenders.length >= 8) break
    }
  }

  const overlapAside = Boolean(
    mainRect &&
      asideRect &&
      mainRect.right > asideRect.left + 1 &&
      mainRect.bottom > asideRect.top + 1 &&
      mainRect.top < asideRect.bottom - 1,
  )

  return {
    title: panel.querySelector('h2')?.textContent?.trim() ?? '',
    docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    panelOverflow: panel.scrollWidth > panel.clientWidth + 1,
    overlapAside,
    offenders,
  }
}

async function auditPage(page, label) {
  const { violations } = await new AxeBuilder({ page }).analyze()
  for (const violation of violations) {
    failures.push({
      kind: 'a11y',
      label,
      id: violation.id,
      impact: violation.impact ?? 'unknown',
      nodes: violation.nodes.length,
    })
  }
}

async function capture(page, name) {
  mkdirSync(artifacts, { recursive: true })
  await page.screenshot({ path: `${artifacts}/${name}.png` })
}

for (const viewport of viewports) {
  const context = await browser.newContext({ viewport })
  const page = await context.newPage()

  await page.goto(`${base}/login`, { waitUntil: 'networkidle' })
  await auditPage(page, `${viewport.name} login`)

  const focusName = await page.evaluate(() => document.activeElement?.getAttribute('name'))
  if (focusName !== 'username') {
    failures.push({ kind: 'focus', label: `${viewport.name} login`, detail: `active=${focusName}` })
  }

  await page.fill('input[name=username]', user)
  await page.fill('input[name=password]', `${pass}-wrong`)
  await page.click('button[type=submit]')
  await page.waitForSelector('[role=alert]')
  const errorText = await page.locator('[role=alert]').textContent()
  if (!errorText?.includes('incorrect')) {
    failures.push({ kind: 'login', label: `${viewport.name} error`, detail: errorText ?? 'no-alert' })
  }
  await auditPage(page, `${viewport.name} login error`)

  await page.fill('input[name=username]', user)
  await page.fill('input[name=password]', pass)
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'networkidle' }),
    page.click('button[type=submit]'),
  ])
  if (new URL(page.url()).pathname === '/login') {
    failures.push({ kind: 'login', label: `${viewport.name}`, detail: 'credentials rejected' })
  }

  for (const day of days) {
    const label = `${viewport.name} day ${String(day).padStart(2, '0')}`
    await page.goto(`${base}/?dia=${day}`, { waitUntil: 'networkidle' })
    await page.waitForSelector('.modal-panel')
    await page.waitForTimeout(400)

    const layout = await page.evaluate(measureLayout)
    const layoutFailed =
      layout.error ||
      layout.docOverflow ||
      layout.panelOverflow ||
      layout.overlapAside ||
      (layout.offenders?.length ?? 0) > 0
    if (layoutFailed) {
      failures.push({ kind: 'layout', label, layout })
      await capture(page, `${viewport.name}-day-${String(day).padStart(2, '0')}`)
    }

    const { violations } = await new AxeBuilder({ page }).include('.modal-panel').analyze()
    for (const violation of violations) {
      failures.push({
        kind: 'a11y',
        label,
        id: violation.id,
        impact: violation.impact ?? 'unknown',
        nodes: violation.nodes.length,
      })
      await capture(page, `${viewport.name}-day-${String(day).padStart(2, '0')}-a11y`)
    }
  }

  await context.close()
}

await browser.close()

if (failures.length > 0) {
  mkdirSync(artifacts, { recursive: true })
  writeFileSync(`${artifacts}/report.json`, JSON.stringify(failures, null, 2))
  console.error(`Audit failed with ${failures.length} issue(s):`)
  for (const failure of failures) {
    if (failure.kind === 'a11y') {
      console.error(`- ${failure.label}: ${failure.id} (${failure.impact}) x${failure.nodes}`)
    } else if (failure.kind === 'layout') {
      console.error(
        `- ${failure.label}: layout doc=${failure.layout.docOverflow} panel=${failure.layout.panelOverflow} overlap=${failure.layout.overlapAside} offenders=${failure.layout.offenders?.length ?? 0}`,
      )
    } else {
      console.error(`- ${failure.label}: ${failure.kind} ${failure.detail ?? ''}`)
    }
  }
  process.exit(1)
}

console.log(
  `Audit OK: login + ${days.length} labs × ${viewports.length} viewports, 0 a11y violations and no layout overflow.`,
)
