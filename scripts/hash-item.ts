/**
 * Computes a boundary item's contentSha256 from its fields, per the release
 * convention: sha256 over the UTF-8 bytes of the pipe-joined string
 *
 *   stimulus|stem|optA|optB|optC|optD|key
 *
 * where the options are their text without letter labels and the key is the
 * answer letter. This is the hash source of truth for authoring new items —
 * a wrong hash becomes a permanent content identity, so compute it here and
 * never by hand.
 *
 * Usage: npx tsx scripts/hash-item.ts <release.json> <itemId>
 * Prints the recomputed hash; exits 1 if it differs from the stored value.
 */
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

interface HashableItem {
  stimulus: string
  stem: string
  options: string[]
  key: string
}

export function computeItemHash(item: HashableItem): string {
  const joined = [item.stimulus, item.stem, ...item.options, item.key].join('|')
  return createHash('sha256').update(joined, 'utf8').digest('hex')
}

if (process.argv[1]?.endsWith('hash-item.ts')) {
  const [releasePath, itemId] = process.argv.slice(2)
  if (!releasePath || !itemId) {
    console.error('Usage: npx tsx scripts/hash-item.ts <release.json> <itemId>')
    process.exit(1)
  }
  const release = JSON.parse(readFileSync(releasePath, 'utf8')) as {
    boundaryItems: Array<HashableItem & { itemId: string; contentSha256: string }>
  }
  const item = release.boundaryItems.find((i) => i.itemId === itemId)
  if (!item) {
    console.error(`Item ${itemId} not found in ${releasePath}`)
    process.exit(1)
  }
  const computed = computeItemHash(item)
  if (computed !== item.contentSha256) {
    console.error(`MISMATCH for ${itemId}: stored ${item.contentSha256}, computed ${computed}`)
    process.exit(1)
  }
  console.log(computed)
}
