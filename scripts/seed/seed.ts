/**
 * Seed data: loads the original question pairs from the taxonomy release into
 * the operational store's seed file. The pair modeled on PAIR-VOICE-STANCE-1
 * (B01/B02) is the minimum; the script loads every validated pair the release
 * carries. Content is original, workbook-modeled material marked provisional.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { TaxonomyRelease } from '../../src/export/types.ts'

// Paths may be overridden for testing; defaults are the repo's own locations.
const RELEASE_PATH = resolve(process.argv[2] ?? 'releases/taxonomy-v1.0.0.json')
const SEED_PATH = resolve(process.argv[3] ?? 'seeds/boundary-items.json')

interface SeedItem {
  itemId: string
  pairId: string
  boundaryTested: string
  stem: string
  stimulus: string
  options: string[]
  key: string
  focusOption: string | null
  rightsStatus: string
  contentSha256: string
  itemVersion: string
  provisionality: 'original-unvalidated'
}

interface SeedFile {
  sourceRelease: string
  items: SeedItem[]
}

const release: TaxonomyRelease = JSON.parse(readFileSync(RELEASE_PATH, 'utf8'))

// The seed derives from a validated release only: refuse to run against a file
// whose own shape is not a taxonomy release.
if (!release.release || !Array.isArray(release.boundaryItems)) {
  console.error(`Refusing to seed: ${RELEASE_PATH} is not a taxonomy release file.`)
  process.exit(1)
}

const items: SeedItem[] = release.boundaryItems.map((item) => ({
  itemId: item.itemId,
  pairId: item.pairId,
  boundaryTested: item.boundaryTested,
  stem: item.stem,
  stimulus: item.stimulus,
  options: item.options,
  key: item.key,
  focusOption: item.focusOption,
  rightsStatus: item.rightsStatus,
  contentSha256: item.contentSha256,
  itemVersion: item.itemVersion,
  provisionality: 'original-unvalidated',
}))

const seed: SeedFile = { sourceRelease: release.release, items }
mkdirSync(resolve(SEED_PATH, '..'), { recursive: true })
writeFileSync(SEED_PATH, JSON.stringify(seed, null, 2) + '\n')

console.log(`Seed written: ${SEED_PATH}`)
console.log(`  sourceRelease: ${seed.sourceRelease}`)
console.log(`  items: ${items.length}`)
console.log(`  pairs: ${new Set(items.map((i) => i.pairId)).size}`)
