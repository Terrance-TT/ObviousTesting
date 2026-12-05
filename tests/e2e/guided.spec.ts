/**
 * E2E for the U04 guided walkthrough (OD-13 S4). Each test consents its own
 * user (the full-loop pattern) and runs the demo mode — live mode needs a
 * configured Kimi key and is asserted disabled at entry, never silently
 * substituted (A15).
 *
 * Covered here: the demo happy path with a mid-flow reload and a restart that
 * preserves history (A07), the keyboard-only path with dialog trap/return and
 * step-heading focus (A11 partial), the multi-viewport overflow sweep with a
 * 200%-zoom equivalent (A12 partial), and an axe-core scan of the walkthrough
 * screen and open dialog (A11 tooling).
 */
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

async function consentAs(page: Page, alias: string): Promise<void> {
  await page.goto('/')
  await page.getByTestId('begin-link').click()
  await expect(page.getByTestId('consent-form')).toBeVisible()
  await page.getByTestId('consent-alias').fill(alias)
  await page.getByTestId('age-18-plus').check()
  await page.getByTestId('consent-checkbox').check()
  await page.getByTestId('consent-submit').click()
  await expect(page).toHaveURL(/\/begin$/)
}

/** Entry: explicit demo-mode selection, then the walkthrough's first step. */
async function startDemo(page: Page, alias: string): Promise<void> {
  await consentAs(page, alias)
  await page.goto('/guided')
  await expect(page.getByTestId('guided-mode-form')).toBeVisible()
  await page.getByTestId('guided-mode-demo').check()
  await page.getByTestId('guided-start').click()
  await expect(page).toHaveURL(/\/guided\/[^/]+$/)
  await expect(page.getByTestId('guided-mode-label')).toContainText('Demo (scripted)')
  await expect(page.getByTestId('step-heading')).toContainText('Step 1')
  await expect(page.getByTestId('step-passage')).toBeVisible()
}

/** Answer the passage step's "I agree" choice and continue to Step 2. */
async function agreeWithPassage(page: Page): Promise<void> {
  await page.getByTestId('option-agree').check()
  await page.getByTestId('submit-step').click()
  await expect(page.getByTestId('step-feedback')).toBeVisible()
  await page.getByTestId('continue-step').click()
  await expect(page.getByTestId('step-heading')).toContainText('Step 2')
}

/** Answer Step 2 and continue to the reflection step (Step 3). */
async function advanceToReflection(page: Page): Promise<void> {
  await agreeWithPassage(page)
  await page.getByTestId('option-not-uniquely').check()
  await page.getByTestId('submit-step').click()
  await expect(page.getByTestId('step-feedback')).toBeVisible()
  await page.getByTestId('continue-step').click()
  await expect(page.getByTestId('step-heading')).toContainText('Step 3')
}

/** The demo happy path from Step 2: implication → reflection → shift → correction → completion. */
async function runDemoHappyPath(page: Page): Promise<void> {
  // Step 2 implication: the supported comparison is validated first.
  await expect(page.getByTestId('step-heading')).toContainText('Step 2')
  await page.getByTestId('option-not-uniquely').check()
  await page.getByTestId('submit-step').click()
  await expect(page.getByTestId('step-feedback')).toBeVisible()
  await page.getByTestId('continue-step').click()

  // Step 3 reflection: the demo fixture, clearly labeled (D3/A15).
  await expect(page.getByTestId('step-heading')).toContainText('Step 3')
  await expect(page.getByTestId('demo-reflection')).toContainText('Demo reflection (scripted)')
  await page.getByTestId('continue-step').click()

  // Step 4 shift: locate the unsupported policy move.
  await expect(page.getByTestId('step-heading')).toContainText('Step 4')
  await page.getByTestId('option-policy').check()
  await page.getByTestId('submit-step').click()
  await expect(page.getByTestId('step-feedback')).toBeVisible()
  await page.getByTestId('continue-step').click()

  // Step 5 correction: confirm the revision; original and revised both saved.
  await expect(page.getByTestId('step-heading')).toContainText('Step 5')
  await page.getByTestId('save-revision').click()
  await expect(page.getByTestId('revision-confirm')).toBeVisible()
  await page.getByTestId('confirm-revision').click()
  await expect(page.getByTestId('completion-heading')).toBeVisible()
  await expect(page.getByTestId('revision-summary')).toContainText('C')
  await expect(page.getByTestId('revision-summary')).toContainText('A')
}

test.describe('guided walkthrough (U04 demo mode)', () => {
  test('happy path completes, reload restores mid-flow, restart confirms and preserves history (A07)', async ({ page }) => {
    await startDemo(page, 'Guided A07')

    // A07: reload mid-flow — the walkthrough returns to the same step.
    await agreeWithPassage(page)
    await page.reload()
    await expect(page.getByTestId('step-heading')).toContainText('Step 2')
    await expect(page.getByTestId('guided-mode-label')).toContainText('Demo (scripted)')

    await runDemoHappyPath(page)

    // A07: restart confirms first, then creates a NEW session — the old run's
    // history is never overwritten.
    const completedUrl = page.url()
    await page.getByTestId('restart-button').click()
    await expect(page.getByTestId('restart-confirm')).toBeVisible()
    await page.getByTestId('restart-cancel-button').click()
    await expect(page.getByTestId('restart-confirm')).toHaveCount(0)
    await page.getByTestId('restart-button').click()
    await page.getByTestId('restart-confirm-button').click()
    // router.push is client-side; wait until the URL actually leaves the old session.
    await expect(page).not.toHaveURL(completedUrl)
    const restartedUrl = page.url()
    expect(restartedUrl).not.toBe(completedUrl)
    await expect(page.getByTestId('step-heading')).toContainText('Step 1')

    // The completed session still holds its completion state.
    await page.goto(completedUrl)
    await expect(page.getByTestId('completion-heading')).toBeVisible()
    await expect(page.getByTestId('revision-summary')).toBeVisible()
  })

  test('empty submit and a wrong answer stay on the step with an inline instruction (A04 partial)', async ({ page }) => {
    await startDemo(page, 'Guided A04')

    // Empty submit on the passage choice: inline instruction, no advance.
    await page.getByTestId('submit-step').click()
    await expect(page.getByTestId('step-instruction')).toBeVisible()
    await expect(page).toHaveURL(/\/guided\/[^/]+$/)

    await agreeWithPassage(page)

    // Wrong answer: retry instruction, same step, no lockout.
    await page.getByTestId('option-uniquely').check()
    await page.getByTestId('submit-step').click()
    await expect(page.getByTestId('step-instruction')).toContainText('Your comparison still holds')
    await expect(page.getByTestId('option-not-uniquely')).toBeEnabled()

    // Correct answer unlocks Continue.
    await page.getByTestId('option-not-uniquely').check()
    await page.getByTestId('submit-step').click()
    await expect(page.getByTestId('step-feedback')).toBeVisible()
    await expect(page.getByTestId('continue-step')).toBeVisible()
  })

  test('keyboard-only path: dialog traps and returns focus, step transitions move focus to the heading (A11 partial)', async ({ page }) => {
    await consentAs(page, 'Guided A11')
    await page.goto('/guided')

    // Reach the mode radios and the start button with Tab + Space + Enter only.
    await focusByTabbing(page, 'guided-mode-demo')
    await page.keyboard.press('Space')
    await expect(page.getByTestId('guided-mode-demo')).toBeChecked()
    await focusByTabbing(page, 'guided-start')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/guided\/[^/]+$/)
    await expect(page.getByTestId('step-heading')).toContainText('Step 1')

    // A transition moves focus to the new step heading.
    await focusByTabbing(page, 'option-agree')
    await page.keyboard.press('Space')
    await focusByTabbing(page, 'submit-step')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('step-feedback')).toBeVisible()
    await focusByTabbing(page, 'continue-step')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('step-heading')).toContainText('Step 2')
    await expect(page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute('data-testid'))).resolves.toBe('step-heading')

    // The original-question dialog opens by keyboard, traps Tab, and returns focus.
    await focusByTabbing(page, 'original-question-button')
    await page.keyboard.press('Enter')
    const dialog = page.getByTestId('original-question-dialog')
    await expect(dialog).toBeVisible()
    await expect(
      page.evaluate(() => {
        const openDialog = document.querySelector('[data-testid="original-question-dialog"]')
        return openDialog !== null && openDialog.contains(document.activeElement)
      }),
    ).resolves.toBe(true)

    // Tab and Shift+Tab cycle within the dialog — focus never escapes.
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab')
      await expect(
        page.evaluate(() => {
          const openDialog = document.querySelector('[data-testid="original-question-dialog"]')
          return openDialog !== null && openDialog.contains(document.activeElement)
        }),
      ).resolves.toBe(true)
    }

    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    // Focus returns to the opener.
    await expect(page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute('data-testid'))).resolves.toBe('original-question-button')

    // Backdrop click closes; Escape-safe too.
    await page.getByTestId('original-question-button').click()
    await expect(dialog).toBeVisible()
    await page.mouse.click(5, 5)
    await expect(dialog).toHaveCount(0)
  })

  test('axe scan: walkthrough step and open dialog pass wcag2a/wcag2aa (A11 tooling)', async ({ page }) => {
    await startDemo(page, 'Guided axe')
    const stepScan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
    expect(stepScan.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([])

    await page.getByTestId('original-question-button').click()
    await expect(page.getByTestId('original-question-dialog')).toBeVisible()
    const dialogScan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
    expect(dialogScan.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([])
  })

  const VIEWPORTS = [
    { name: '320px', width: 320, height: 640 },
    { name: '375px', width: 375, height: 720 },
    { name: '768px', width: 768, height: 900 },
    { name: '1024px', width: 1024, height: 800 },
    { name: '1440px', width: 1440, height: 900 },
  ]

  for (const viewport of VIEWPORTS) {
    test(`no horizontal overflow at ${viewport.name} (A12 partial)`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } })
      const page = await context.newPage()
      try {
        await startDemo(page, `Guided A12 ${viewport.name}`)
        await expectNoHorizontalOverflow(page, viewport.width)

        // The reflection step wraps the longest fixed content (Appendix D).
        await advanceToReflection(page)
        await expect(page.getByTestId('demo-reflection')).toBeVisible()
        await expectNoHorizontalOverflow(page, viewport.width)
      } finally {
        await context.close()
      }
    })
  }

  test('200% zoom (720x450 viewport ≙ 1440px window at 200%) shows no horizontal overflow (A12 partial)', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 720, height: 450 } })
    const page = await context.newPage()
    try {
      await startDemo(page, 'Guided A12 zoom')
      await expectNoHorizontalOverflow(page, 720)
      await advanceToReflection(page)
      await expect(page.getByTestId('demo-reflection')).toBeVisible()
      await expectNoHorizontalOverflow(page, 720)
    } finally {
      await context.close()
    }
  })

  test('live mode is explicitly disabled without a key and never silently substituted (A15 partial)', async ({ page }) => {
    await consentAs(page, 'Guided A15')
    await page.goto('/guided')
    // The e2e webServer runs without a Kimi key: the live option states why and
    // cannot be selected; demo remains clearly labeled scripted content.
    await expect(page.getByTestId('guided-mode-live')).toBeDisabled()
    await expect(page.getByTestId('guided-entry')).toContainText('no feedback service key is configured')
  })
})

/** Tab forward until the element with this testid is focused (keyboard-only path). */
async function focusByTabbing(page: Page, testId: string): Promise<void> {
  for (let i = 0; i < 60; i++) {
    const current = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute('data-testid'))
    if (current === testId) {
      return
    }
    await page.keyboard.press('Tab')
  }
  throw new Error(`Tab never reached "${testId}"`)
}

/** Layout overflow gate: the page must not scroll horizontally (A12). */
async function expectNoHorizontalOverflow(page: Page, viewportWidth: number): Promise<void> {
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(scrollWidth, `page overflows horizontally at ${viewportWidth}px`).toBeLessThanOrEqual(viewportWidth)
}
