/**
 * OD-14: the reusable run-chain ownership guard (W07) — run → reflection →
 * attempt → item, resolved for one user. A foreign or missing id anywhere in
 * the chain is indistinguishable from a mistyped URL: it 404s.
 */
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createDb } from '../app/db/client'
import { requireOwnedRunChain } from '../app/loop/guards'
import { analysisRuns, attempts, items, reflections } from '../app/db/schema'
import { freshStore, seedStudent } from './helpers'
import type { Database } from 'better-sqlite3'
import type { OrbitDatabase } from '../app/db/client'

let sqlite: Database
let db: OrbitDatabase
let ownerUserId: string
let otherUserId: string

beforeEach(async () => {
  const opened = createDb(freshStore())
  sqlite = opened.sqlite
  db = opened.db
  ownerUserId = (await seedStudent('Ada')).userId
  otherUserId = (await seedStudent('Grace')).userId
  db.insert(items)
    .values({
      itemId: 'B01', pairId: 'PAIR-1', boundaryTested: 'OP', stem: 's', stimulus: 't', options: '["a","b"]',
      answerKey: 'A', focusOption: null, rightsStatus: 'research-original', rightsStatusVerbatim: 'v',
      contentSha256: 'h', itemVersion: '0.3.0', codingVersion: '0.1', provisionality: 'original-unvalidated', releaseVersion: '1.0.0', uploadId: null,
    })
    .run()
  db.insert(attempts)
    .values({ id: 'a1', userId: ownerUserId, sessionId: null, itemId: 'B01', selected: 'C', startedAt: '2026-12-05T00:01:00Z', answeredAt: '2026-12-05T00:01:30Z', isCorrect: 0 })
    .run()
  db.insert(reflections)
    .values({ id: 'r1', attemptId: 'a1', text: 'I picked C because soccer.', elicitedAt: '2026-12-05T00:02:00Z', answerExposure: 'SEEN', feedbackExposure: 'NOT_SEEN', instructionExposure: 'NOT_COLLECTED' })
    .run()
  db.insert(analysisRuns)
    .values({
      id: 'run1', inputId: 'r1', taxonomyRelease: '1.0.0', modelId: 'fixture-deterministic-v1', promptVersion: 'fixture-1.1.0',
      status: 'complete', evidenceSpans: '[]', steps: '[]', hypotheses: '[]', feedback: null,
      scopeLimit: null, error: null, supersedesRunId: null, createdAt: '2026-12-05T00:03:00Z',
    })
    .run()
})

afterEach(() => {
  sqlite.close()
})

it('resolves the full chain for the run owner', () => {
  const chain = requireOwnedRunChain('run1', ownerUserId)
  expect(chain.run.id).toBe('run1')
  expect(chain.reflection.id).toBe('r1')
  expect(chain.attempt.id).toBe('a1')
  expect(chain.item.itemId).toBe('B01')
})

it('404s a foreign run id — another student has no run here', () => {
  expect(() => requireOwnedRunChain('run1', otherUserId)).toThrow(/404/)
})

it('404s an unknown run id', () => {
  expect(() => requireOwnedRunChain('missing-run', ownerUserId)).toThrow(/404/)
})

// Note: there is deliberately no "broken chain" test. Every edge of the chain
// is a declared foreign key, so a run whose reflection or attempt is missing
// cannot exist in a store with FKs enforced — the chain cannot dangle. The
// guard's notFound branches for those cases stay as defense in depth.
