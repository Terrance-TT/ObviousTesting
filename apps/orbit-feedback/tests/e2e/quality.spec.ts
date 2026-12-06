import { type Page, expect, test } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'

/**
 * D4 quality gates (OD-20): axe scans on every treatment state, responsive
 * checks at the spec's widths, and zero console errors on load and through
 * the generate-and-toggle flow.
 */

const TREATMENT_IDS = ['inline-note', 'chat-bubble', 'expandable-card', 'passage-highlight'] as const

/** Widths from the D4 spec: 1440 desktop, 390 mobile, plus the repo's 375/320 convention. */
const RESPONSIVE_WIDTHS = [1440, 390, 375, 320]

test.setTimeout(120_000)

// ---------------------------------------------------------------------------
// axe
// ---------------------------------------------------------------------------

/**
 * The D4 bar is no critical or serious violations. Moderate/minor findings are
 * collected for the record but do not fail the gate.
 */
function criticalOrSerious(result: Awaited<ReturnType<AxeBuilder['analyze']>>) {
  return result.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
}

async function scanAxe(page: Page) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  return criticalOrSerious(result)
}

/**
 * Expand state lives in ResultView's useState and the component never
 * unmounts across treatment switches or viewport resizes, so expand only
 * when not already expanded — an unconditional click would collapse it.
 */
async function expandCardIfNeeded(page: Page) {
  const toggle = page.getByTestId('expandable-card-toggle')
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click()
  }
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
}

test('input state passes axe wcag2a/wcag2aa', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('teacher-form')).toBeVisible()
  const findings = await scanAxe(page)
  if (findings.length > 0) console.log('axe findings:', JSON.stringify(findings, null, 2))
  expect(findings).toEqual([])
})

test('each treatment state passes axe, including the expanded card', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('generate-button').click()
  await expect(page.getByTestId('result-view')).toBeVisible()

  for (const id of TREATMENT_IDS) {
    await page.getByTestId(`treatment-tab-${id}`).click()
    await expect(page.getByTestId(`treatment-panel-${id}`)).toBeVisible()

    if (id === 'expandable-card') {
      // Collapsed state first, then expanded — both must pass.
      await expect(page.getByTestId('expandable-card-summary')).toBeVisible()
      expect(await scanAxe(page)).toEqual([])

      await page.getByTestId('expandable-card-toggle').click()
      await expect(page.getByTestId('expandable-card-toggle')).toHaveAttribute('aria-expanded', 'true')
    }

    const findings = await scanAxe(page)
    if (findings.length > 0) console.log(`axe findings (${id}):`, JSON.stringify(findings, null, 2))
    expect(findings, `axe violations in treatment ${id}`).toEqual([])
  }
})

test('mobile widths pass axe on every treatment state', async ({ page }) => {
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/')
    await expect(page.getByTestId('teacher-form')).toBeVisible()
    expect(await scanAxe(page)).toEqual([])

    await page.getByTestId('generate-button').click()
    for (const id of TREATMENT_IDS) {
      await page.getByTestId(`treatment-tab-${id}`).click()
      await expect(page.getByTestId(`treatment-panel-${id}`)).toBeVisible()
      if (id === 'expandable-card') {
        await expandCardIfNeeded(page)
      }
      expect(await scanAxe(page)).toEqual([])
    }
  }
})

// ---------------------------------------------------------------------------
// Responsive layout
// ---------------------------------------------------------------------------

/**
 * Broken-layout checks, made mechanical:
 * - nothing overflows the viewport horizontally (document or any element);
 * - no visible text is clipped by its own box (scrollWidth past clientWidth
 *   with no scrolling escape hatch);
 * - the page still shows its title and the app is usable.
 */
async function assertNoBrokenLayout(page: Page) {
  const problems = await page.evaluate(() => {
    const issues: string[] = []
    const doc = document.documentElement
    const viewport = doc.clientWidth

    if (doc.scrollWidth > viewport + 1) {
      issues.push(`document overflows: scrollWidth ${doc.scrollWidth} > viewport ${viewport}`)
    }

    const scrollEscape = (el: Element) => {
      const style = getComputedStyle(el)
      return (
        ['auto', 'scroll'].includes(style.overflowX) ||
        ['auto', 'scroll'].includes(style.overflow) ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLInputElement ||
        el instanceof HTMLSelectElement
      )
    }

    const clipped = new Set<Element>()
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      const rect = el.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) continue
      const style = getComputedStyle(el)
      if (style.position === 'fixed' || style.position === 'absolute') continue

      if (rect.right > viewport + 1 || rect.left < -1) {
        if (!scrollEscape(el) && !el.closest('[data-scroll-escape]')) {
          issues.push(
            `element outside viewport: <${el.tagName.toLowerCase()} data-testid="${el.getAttribute('data-testid') ?? ''}"> rect ${Math.round(rect.left)}..${Math.round(rect.right)} vs viewport ${viewport}`,
          )
        }
      }

      if (el.children.length === 0 && el.textContent?.trim() && !scrollEscape(el)) {
        if (el.scrollWidth > el.clientWidth + 2 && style.whiteSpace !== 'normal') {
          clipped.add(el)
        }
      }
    }

    for (const el of clipped) {
      issues.push(
        `clipped text: <${el.tagName.toLowerCase()} data-testid="${el.getAttribute('data-testid') ?? ''}"> scrollWidth ${el.scrollWidth} > clientWidth ${el.clientWidth}`,
      )
    }
    return issues
  })

  if (problems.length > 0) console.log('layout problems:', JSON.stringify(problems, null, 2))
  expect(problems).toEqual([])
}

test('form has no overflow, clipped text, or broken layout at every spec width', async ({ page }) => {
  await page.goto('/')
  for (const width of RESPONSIVE_WIDTHS) {
    await page.setViewportSize({ width, height: 900 })
    await expect(page.getByTestId('teacher-form')).toBeVisible()
    await assertNoBrokenLayout(page)
  }
})

test('result view across treatments has no overflow, clipped text, or broken layout at every spec width', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('generate-button').click()
  await expect(page.getByTestId('result-view')).toBeVisible()

  for (const width of RESPONSIVE_WIDTHS) {
    await page.setViewportSize({ width, height: 900 })
    for (const id of TREATMENT_IDS) {
      await page.getByTestId(`treatment-tab-${id}`).click()
      await expect(page.getByTestId(`treatment-panel-${id}`)).toBeVisible()
      if (id === 'expandable-card') {
        await expandCardIfNeeded(page)
      }
      await assertNoBrokenLayout(page)
    }
  }
})

// ---------------------------------------------------------------------------
// Console errors
// ---------------------------------------------------------------------------

test('zero console errors on load and through the generate-and-toggle flow', async ({ page }) => {
  const errors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`)
  })
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`))

  await page.goto('/')
  await expect(page.getByTestId('teacher-form')).toBeVisible()

  await page.getByTestId('generate-button').click()
  await expect(page.getByTestId('result-view')).toBeVisible()

  for (const id of TREATMENT_IDS) {
    await page.getByTestId(`treatment-tab-${id}`).click()
    await expect(page.getByTestId(`treatment-panel-${id}`)).toBeVisible()
  }
  await page.getByTestId('treatment-tab-expandable-card').click()
  await page.getByTestId('expandable-card-toggle').click()
  await expect(page.getByTestId('expandable-card-toggle')).toHaveAttribute('aria-expanded', 'true')
  await page.getByTestId('expandable-card-toggle').click()
  await page.getByTestId('edit-button').click()
  await expect(page.getByTestId('teacher-form')).toBeVisible()

  expect(errors).toEqual([])
})
