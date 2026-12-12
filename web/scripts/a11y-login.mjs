import AxeBuilder from '@axe-core/playwright'
import { chromium } from 'playwright'

const base = process.env.BASE_URL ?? 'https://ml.sion.net.ar'
const user = process.env.ML_USER ?? 'sion'
const pass = process.env.ML_PASS ?? 'sion'

const viewports = [
  { name: 'desktop', width: 1440, height: 1000 },
  { name: 'mobile', width: 390, height: 844 },
]

const browser = await chromium.launch()
const failures = []

async function audit(page, label, selector) {
  const builder = new AxeBuilder({ page })
  if (selector) builder.include(selector)
  const { violations } = await builder.analyze()
  for (const violation of violations) {
    failures.push(
      `${label}: ${violation.id} (${violation.impact ?? 'unknown'}) x${violation.nodes.length}`,
    )
  }
  return violations
}

for (const viewport of viewports) {
  const context = await browser.newContext({ viewport })
  const page = await context.newPage()

  await page.goto(`${base}/login`, { waitUntil: 'networkidle' })
  const loginViolations = await audit(page, `${viewport.name} login`)
  const focusName = await page.evaluate(() => document.activeElement?.getAttribute('name'))

  const order = []
  for (let index = 0; index < 4; index += 1) {
    order.push(
      await page.evaluate(() => {
        const element = document.activeElement
        if (!element) return 'none'
        const name = element.getAttribute('name')
        const text = element.textContent?.trim().slice(0, 24) ?? ''
        return `${element.tagName.toLowerCase()}${name ? `[name=${name}]` : ''}${text ? `:${text}` : ''}`
      }),
    )
    await page.keyboard.press('Tab')
  }

  await page.fill('input[name=username]', user)
  await page.fill('input[name=password]', `${pass}-wrong`)
  await page.click('button[type=submit]')
  await page.waitForLoadState('networkidle')
  const errorText = await page.locator('[role=alert]').textContent().catch(() => null)
  const errorViolations = await audit(page, `${viewport.name} login error`)

  await page.fill('input[name=username]', user)
  await page.fill('input[name=password]', pass)
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'networkidle' }),
    page.click('button[type=submit]'),
  ])

  await page.goto(`${base}/?dia=2`, { waitUntil: 'networkidle' })
  await page.waitForSelector('.modal-panel')
  const modalViolations = await audit(page, `${viewport.name} day 2 modal`, '.modal-panel')

  const modal = await page.evaluate(() => {
    const panel = document.querySelector('.modal-panel')
    const labelledBy = panel?.getAttribute('aria-labelledby')
    return {
      role: panel?.getAttribute('role'),
      ariaModal: panel?.getAttribute('aria-modal'),
      labelledBy,
      labelExists: labelledBy ? Boolean(document.getElementById(labelledBy)) : false,
      focusInside: panel ? panel.contains(document.activeElement) : false,
      backgroundInert: ['#app-shell > header', '#app-shell > main', '#app-shell > footer'].map(
        (selector) => document.querySelector(selector)?.hasAttribute('inert') ?? null,
      ),
    }
  })

  let trapped = true
  for (let index = 0; index < 30; index += 1) {
    await page.keyboard.press('Tab')
    const inside = await page.evaluate(() =>
      Boolean(document.querySelector('.modal-panel')?.contains(document.activeElement)),
    )
    if (!inside) {
      trapped = false
      break
    }
  }

  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  const closed = (await page.locator('.modal-panel').count()) === 0

  console.log(
    JSON.stringify({
      viewport: viewport.name,
      focusName,
      order,
      errorText,
      modal,
      trapped,
      closed,
      violations: {
        login: loginViolations.length,
        error: errorViolations.length,
        modal: modalViolations.length,
      },
    }),
  )
  await context.close()
}

await browser.close()

if (failures.length > 0) {
  console.error('A11y failures:')
  for (const failure of failures) console.error(`- ${failure}`)
  process.exit(1)
}

console.log('A11y OK: login + error state + day 2 modal, desktop and mobile.')
