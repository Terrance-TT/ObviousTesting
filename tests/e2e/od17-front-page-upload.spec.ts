/**
 * OD-17 e2e: the front page's drop zone is the product's primary action — the
 * same shared UploadZone and uploadAction as the /upload screen, no forked
 * wiring. Dropping the sample-fixture-shaped export (fl_TG7jVYbg's shape,
 * synthesized in uploadFixture) on the landing page grades it and lands on
 * the results screen; the /upload route stays for direct links.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { consentAs, fixtureExport } from './uploadFixture'

test('the front page drop zone accepts the export and lands on results', async ({ page }: { page: Page }) => {
  await consentAs(page, 'Front Page Upload E2E')
  await page.goto('/')

  // The zone is on the landing page, above the loop sections, with the
  // click-to-choose button beside it.
  await expect(page.getByTestId('upload-zone')).toBeVisible()
  await expect(page.getByTestId('upload-choose')).toBeVisible()

  // A real drop: a DataTransfer carrying the export file, dispatched at the
  // zone — the same path a browser drag takes.
  const transfer = await page.evaluateHandle((content) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File([content], 'orbit-capture-e2e.json', { type: 'application/json' }))
    return dataTransfer
  }, fixtureExport())
  await page.getByTestId('upload-zone').dispatchEvent('drop', { dataTransfer: transfer })
  await expect(page.getByTestId('upload-file-name')).toContainText('orbit-capture-e2e.json')

  await page.getByTestId('upload-submit').click()
  await expect(page).toHaveURL(/\/upload\/upld_/)
  await expect(page.getByTestId('reconciliation-line')).toContainText('26 of 27')
  await expect(page.getByTestId('wrong-5')).toBeVisible()
})

test('the click-to-choose path on /upload still works for direct links', async ({ page }: { page: Page }) => {
  await consentAs(page, 'Direct Link Upload E2E')

  await page.goto('/upload')
  const fixturePath = join('/tmp', `od17-e2e-${Date.now()}.json`)
  writeFileSync(fixturePath, fixtureExport())
  await page.getByTestId('upload-file').setInputFiles(fixturePath)
  await expect(page.getByTestId('upload-file-name')).toContainText(fixturePath.split('/').pop()!)
  await page.getByTestId('upload-submit').click()

  await expect(page).toHaveURL(/\/upload\/upld_/)
  await expect(page.getByTestId('reconciliation-line')).toContainText('26 of 27')
})
