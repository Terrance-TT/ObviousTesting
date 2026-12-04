/**
 * The researcher gate (OD-10 D5): /inspector/* is blocked without the
 * passphrase and renders with it. Each test gets its own browser context, so
 * the remember cookie from one test never leaks into another.
 */
import { expect, test } from '@playwright/test'

const INSPECTOR_KEY = process.env.ORBIT_INSPECTOR_KEY ?? 'e2e-inspector-passphrase'

test.describe('the researcher gate', () => {
  test('blocks /inspector without the passphrase', async ({ page }) => {
    const response = await page.request.get('/inspector')
    expect(response.status()).toBe(401)
    expect(await response.text()).toContain('Researcher area')
  })

  test('blocks a wrong passphrase', async ({ page }) => {
    const response = await page.request.get('/inspector/patterns?key=not-the-passphrase')
    expect(response.status()).toBe(401)
  })

  test('renders /inspector with the passphrase and remembers the browser', async ({ page }) => {
    await page.goto(`/inspector/patterns?key=${INSPECTOR_KEY}`)
    // The gate redirects to the clean URL and sets the remember cookie.
    await expect(page).toHaveURL(/\/inspector\/patterns$/)
    await expect(page.getByTestId('pattern-student-list')).toBeVisible()

    // A later navigation in the same context passes without the key again.
    await page.goto('/inspector')
    await expect(page).not.toHaveURL(/key=/)
    const response = await page.request.get('/inspector/patterns')
    expect(response.status()).toBe(200)
  })
})
