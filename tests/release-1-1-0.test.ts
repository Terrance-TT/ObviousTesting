/**
 * Release 1.1.0 validation: the 9 real-SAT pair expansion. Checks the whole
 * file — hash convention (via the hash helper), pair integrity, byte-identity
 * of the carried-over v1.0.0 items, and the regenerated seed's agreement with
 * the release.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { BoundaryItem, TaxonomyRelease } from '../src/export/types'
import { canDisplay } from '../app/db/items'
import { computeItemHash } from '../scripts/hash-item'

const V1 = JSON.parse(readFileSync('releases/taxonomy-v1.0.0.json', 'utf8')) as TaxonomyRelease
const V2 = JSON.parse(readFileSync('releases/taxonomy-v1.1.0.json', 'utf8')) as TaxonomyRelease

function byId(release: TaxonomyRelease): Map<string, BoundaryItem> {
  return new Map(release.boundaryItems.map((i) => [i.itemId, i]))
}

describe('release 1.1.0 shape', () => {
  it('carries 36 items across 18 pairs', () => {
    expect(V2.release).toBe('1.1.0')
    expect(V2.boundaryItems).toHaveLength(36)
    const pairIds = new Set(V2.boundaryItems.map((i) => i.pairId))
    expect(pairIds.size).toBe(18)
    for (const pairId of pairIds) {
      expect(V2.boundaryItems.filter((i) => i.pairId === pairId)).toHaveLength(2)
    }
  })

  it('keeps every v1.0.0 item byte-identical', () => {
    const v1 = byId(V1)
    for (const item of V2.boundaryItems.slice(0, 18)) {
      expect(item).toEqual(v1.get(item.itemId))
    }
  })

  it('numbers the new items B19–B36 in nine new pairs', () => {
    const v1PairIds = new Set(V1.boundaryItems.map((i) => i.pairId))
    const newItems = V2.boundaryItems.slice(18)
    expect(newItems.map((i) => i.itemId)).toEqual(
      Array.from({ length: 18 }, (_, n) => `B${String(n + 19).padStart(2, '0')}`),
    )
    for (const item of newItems) {
      expect(v1PairIds.has(item.pairId)).toBe(false)
    }
  })

  it('tests a contrasting boundary on each side of every new pair', () => {
    const pairs = new Map<string, BoundaryItem[]>()
    for (const item of V2.boundaryItems.slice(18)) {
      const side = pairs.get(item.pairId) ?? []
      side.push(item)
      pairs.set(item.pairId, side)
    }
    for (const [, [a, b]] of pairs) {
      expect(a).toBeDefined()
      expect(b).toBeDefined()
      expect(a!.boundaryTested).toBe(b!.boundaryTested)
      const [left, right] = a!.boundaryTested.split(' vs ')
      expect(left).not.toBe(right)
      // The two items of a pair share the stimulus unchanged.
      expect(a!.stimulus).toBe(b!.stimulus)
    }
  })

  it('marks captured items user-provided and companions research-original', () => {
    const newItems = V2.boundaryItems.slice(18)
    for (let n = 0; n < 9; n++) {
      const captured = newItems[2 * n]
      const companion = newItems[2 * n + 1]
      expect(captured?.rightsStatus).toBe('user-provided')
      expect(captured?.rightsStatusVerbatim).toBe(
        'Verbatim question captured from the Dragon Prep practice assessment of 2026-11-11 (sat.dragonprep.com); displayed as user-provided test-bank content.',
      )
      expect(companion?.rightsStatus).toBe('research-original')
      expect(captured?.provisionality).toBe('original-unvalidated')
      expect(companion?.provisionality).toBe('original-unvalidated')
    }
  })
})

describe('content hashes (convention: stimulus|stem|A|B|C|D|key, UTF-8)', () => {
  it('recomputes the stored hash of a known seeded item (canary)', () => {
    const b01 = byId(V2).get('B01')
    expect(b01).toBeDefined()
    expect(computeItemHash(b01!)).toBe('5b024cc0941dadb49256d4006700b6d65eff03d987ff67a5fda4829a1fc8d14f')
  })

  it('recomputes every stored hash in release 1.1.0', () => {
    for (const item of V2.boundaryItems) {
      expect(computeItemHash(item), item.itemId).toBe(item.contentSha256)
    }
  })
})

describe('canDisplay truth table', () => {
  const row = (rightsStatus: string) =>
    ({
      itemId: 'X',
      pairId: 'P',
      boundaryTested: 'B',
      stem: 's',
      stimulus: 't',
      options: '["a","b"]',
      answerKey: 'A',
      focusOption: null,
      rightsStatus,
      rightsStatusVerbatim: 'v',
      contentSha256: 'h',
      itemVersion: '1',
      codingVersion: 'c',
      provisionality: 'original-unvalidated',
      releaseVersion: '1.1.0',
      uploadId: null,
    }) as const

  it('displays research-original and user-provided only', () => {
    expect(canDisplay(row('research-original'))).toBe(true)
    expect(canDisplay(row('user-provided'))).toBe(true)
    expect(canDisplay(row('restricted'))).toBe(false)
    expect(canDisplay(row('unknown'))).toBe(false)
  })
})

describe('seed regeneration for 1.1.0', () => {
  it('carries all 36 items with hashes matching the release', () => {
    const seed = JSON.parse(readFileSync('seeds/boundary-items.json', 'utf8')) as {
      sourceRelease: string
      items: Array<{ itemId: string; contentSha256: string; rightsStatus: string }>
    }
    expect(seed.sourceRelease).toBe('1.1.0')
    expect(seed.items).toHaveLength(36)
    const release = byId(V2)
    for (const item of seed.items) {
      expect(item.contentSha256, item.itemId).toBe(release.get(item.itemId)?.contentSha256)
    }
    expect(seed.items.filter((i) => i.rightsStatus === 'user-provided')).toHaveLength(9)
  })
})
