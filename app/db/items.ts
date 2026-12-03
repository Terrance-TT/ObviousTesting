/**
 * Items come from a taxonomy release and from nothing else. The release file's
 * semver is the sole version authority; the workbook is never read here (a CI
 * grep check enforces that boundary).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { eq } from 'drizzle-orm'
import type { BoundaryItem, TaxonomyRelease } from '../../src/export/types'
import { getDb } from './client'
import { items, type ItemRow } from './schema'

const DEFAULT_RELEASE_PATH = 'releases/taxonomy-v1.1.0.json'

let cachedRelease: TaxonomyRelease | null = null

/** The release the app serves. Cached per process; ORBIT_TAXONOMY_RELEASE overrides the path. */
export function getRelease(): TaxonomyRelease {
  if (!cachedRelease) {
    const path = resolve(process.env.ORBIT_TAXONOMY_RELEASE ?? DEFAULT_RELEASE_PATH)
    cachedRelease = JSON.parse(readFileSync(path, 'utf8')) as TaxonomyRelease
  }
  return cachedRelease
}

/** Test-only: forget the cached release. */
export function resetReleaseCache(): void {
  cachedRelease = null
}

/** True when the item's rights status permits display to a student. */
export function canDisplay(item: ItemRow): boolean {
  return item.rightsStatus === 'research-original' || item.rightsStatus === 'user-provided'
}

/** Options as the release carried them. */
export function parseOptions(item: ItemRow): string[] {
  const parsed: unknown = JSON.parse(item.options)
  if (!Array.isArray(parsed) || parsed.some((o) => typeof o !== 'string')) {
    throw new Error(`Item ${item.itemId} has malformed options`)
  }
  return parsed
}

/** Answer letters (A, B, C, …) for an item's option list. */
export function optionLetters(options: string[]): string[] {
  return options.map((_, index) => String.fromCharCode(65 + index))
}

/**
 * Loads every boundary item of a release into the store. Refuses a release
 * whose items conflict with what is already stored (same id, different hash):
 * that means a changed item under the same id, which a new release version
 * should carry instead.
 */
export function loadItemsIntoStore(release: TaxonomyRelease): number {
  const db = getDb()
  let loaded = 0
  for (const boundaryItem of release.boundaryItems) {
    assertWellFormed(boundaryItem, release.release)
    const existing = db.select().from(items).where(eq(items.itemId, boundaryItem.itemId)).get()
    if (existing) {
      if (existing.contentSha256 !== boundaryItem.contentSha256) {
        throw new Error(
          `Item ${boundaryItem.itemId} already stored with a different content hash; ` +
            'publish a new release version instead of mutating items in place',
        )
      }
      continue
    }
    db.insert(items)
      .values(toRow(boundaryItem, release.release))
      .run()
    loaded += 1
  }
  return loaded
}

function assertWellFormed(item: BoundaryItem, releaseVersion: string): void {
  const required: Array<[unknown, string]> = [
    [item.itemId, 'itemId'],
    [item.pairId, 'pairId'],
    [item.stem, 'stem'],
    [item.contentSha256, 'contentSha256'],
    [item.itemVersion, 'itemVersion'],
  ]
  for (const [value, field] of required) {
    if (typeof value !== 'string' || value.length === 0) {
      throw new Error(`Release ${releaseVersion}: boundary item is missing ${field}`)
    }
  }
  if (!Array.isArray(item.options) || item.options.length < 2) {
    throw new Error(`Release ${releaseVersion}: item ${item.itemId} has fewer than two options`)
  }
}

function toRow(item: BoundaryItem, releaseVersion: string) {
  return {
    itemId: item.itemId,
    pairId: item.pairId,
    boundaryTested: item.boundaryTested,
    stem: item.stem,
    stimulus: item.stimulus,
    options: JSON.stringify(item.options),
    answerKey: item.key,
    focusOption: item.focusOption,
    rightsStatus: item.rightsStatus,
    rightsStatusVerbatim: item.rightsStatusVerbatim,
    contentSha256: item.contentSha256,
    itemVersion: item.itemVersion,
    codingVersion: item.codingVersion,
    provisionality: item.provisionality,
    releaseVersion,
  }
}
