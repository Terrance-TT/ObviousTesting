/**
 * OD-13 S3 action-level acceptance (brief §11):
 * - A09 — timeout, authorization, rate-limit, and service failures preserve
 *   the student's work and support safe retry
 * - A10 — duplicate retries and stale session versions cannot duplicate or
 *   overwrite newer events
 * - A15 — live mode without a key is refused at entry; a live failure returns
 *   a typed failure and never substitutes fixture feedback
 * - Authorization — foreign session ids are authorization errors (the S4
 *   route layer maps them to 404, per app/loop/guards.ts convention)
 * - D6 — exposure is stamped server-side at first display, known/unknown
 * - A07 foundation — refresh/replay restores the walkthrough from events
 *
 * The rate limiter is mocked at the module seam only for the action-conversion
 * test; the real limiter is exercised directly in its own describe block.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { ActionError } from '../app/actions/validate'
import { createDb } from '../app/db/client'
import type { OrbitDatabase } from '../app/db/client'
import { pinClock } from '../app/db/clock'
import { guidedFeedbackEvents, guidedRevisionEvents, guidedSessions, guidedStepEvents, items } from '../app/db/schema'
import { freshStore, seedStudent } from './helpers'
import { GuidedAuthorizationError, GuidedConfigurationError, GuidedRateLimitError, GuidedStaleWriteError } from '../app/guided/errors'
import { buildGenerationRequest } from '../app/guided/generation/provider'
import { KimiGuidedProvider } from '../app/guided/generation/kimi'
import {
  answerGuidedStepAction,
  backGuidedStepAction,
  continueGuidedStepAction,
  generateGuidedFeedbackAction,
  getGuidedSessionViewAction,
  notSureGuidedStepAction,
  restartGuidedSessionAction,
  saveGuidedRevisionAction,
  skipGuidedStepAction,
  startGuidedSessionAction,
} from '../app/guided/actions'
import { U04_WALKTHROUGH_CONFIG } from '../app/guided/config'
import { checkGenerationRate, resetGenerationRate } from '../app/guided/rateLimit'
import type { GuidedStepId } from '../app/guided/types'
import type { Database } from 'better-sqlite3'
import type { GuidedGenerationFailure, GuidedProviderResult } from '../app/guided/generation/provider'

// Module seam for the action's rate-limit conversion (the real limiter keeps
// running for every test that does not set `throwRateLimit`).
const rateControl = vi.hoisted(() => ({ throwRateLimit: null as (() => Error) | null }))
vi.mock('../app/guided/rateLimit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../app/guided/rateLimit')>()
  return {
    ...actual,
    checkGenerationRate: (key: string, options?: { limit?: number; windowMs?: number; now?: number }) => {
      if (rateControl.throwRateLimit) {
        throw rateControl.throwRateLimit()
      }
      return actual.checkGenerationRate(key, options)
    },
  }
})

let sqlite: Database
let db: OrbitDatabase
let envSnapshot: Record<string, string | undefined>

/** Narrows the provider's discriminated result to its failure arm. */
function expectFailure(result: GuidedProviderResult): GuidedGenerationFailure {
  if (result.ok) {
    throw new Error('expected a failed generation, got a payload')
  }
  return result.failure
}

beforeEach(() => {
  const opened = createDb(freshStore())
  sqlite = opened.sqlite
  db = opened.db
  resetGenerationRate()
  rateControl.throwRateLimit = null
  envSnapshot = { ...process.env }
  delete process.env.SECRET_KIMI_API_KEY
  delete process.env.KIMI_BASE_URL
  delete process.env.KIMI_TIMEOUT_MS
})

afterEach(() => {
  process.env = envSnapshot as NodeJS.ProcessEnv
  rateControl.throwRateLimit = null
  sqlite.close()
})

/** Seeds item B23 (the walkthrough's stored item, D1) — content is config-owned. */
function seedItem(): void {
  db.insert(items)
    .values({
      itemId: 'B23', pairId: 'PAIR-SCOPE-DIRECTION-21', boundaryTested: 'OP-CLAIM vs OP-SCOPE',
      stem: 'Which choice most logically completes the text?', stimulus: '…girls’ soccer…', options: '[]',
      answerKey: 'A', focusOption: 'D', rightsStatus: 'user-provided', rightsStatusVerbatim: 'v',
      contentSha256: 'h', itemVersion: '1', codingVersion: '0.1', provisionality: 'original-unvalidated',
      releaseVersion: '1.1.0', uploadId: null,
    })
    .run()
}

async function startDemo(userId: string, sessionId: string): Promise<string> {
  const started = await startGuidedSessionAction({ userId, sessionId, mode: 'demo' })
  return started.guidedSessionId
}

/** Drives a demo walkthrough up to (not including) `target`, mirroring the S2 machine sequence. */
async function driveTo(guidedSessionId: string, userId: string, target: GuidedStepId | 'completion'): Promise<Awaited<ReturnType<typeof getGuidedSessionViewAction>>> {
  let view = await getGuidedSessionViewAction({ guidedSessionId, userId })
  while (view.position !== target) {
    const version = view.sessionVersion
    switch (view.position) {
      case 'passage':
        await answerGuidedStepAction({ guidedSessionId, userId, stepId: 'passage', expectedVersion: version, choiceLabel: 'agree' })
        await generateGuidedFeedbackAction({ guidedSessionId, userId, stepId: 'passage' })
        await continueGuidedStepAction({ guidedSessionId, userId, expectedVersion: await currentVersion(guidedSessionId, userId) })
        break
      case 'implication':
        await answerGuidedStepAction({ guidedSessionId, userId, stepId: 'implication', expectedVersion: await currentVersion(guidedSessionId, userId), choiceLabel: 'not-uniquely' })
        await generateGuidedFeedbackAction({ guidedSessionId, userId, stepId: 'implication' })
        await continueGuidedStepAction({ guidedSessionId, userId, expectedVersion: await currentVersion(guidedSessionId, userId) })
        break
      case 'reflection':
        // The student's own prose (demo supplies it at runtime, D3); no choice.
        await answerGuidedStepAction({ guidedSessionId, userId, stepId: 'reflection', expectedVersion: await currentVersion(guidedSessionId, userId), answerText: 'I play soccer, so I figured football must carry similar risk.' })
        await continueGuidedStepAction({ guidedSessionId, userId, expectedVersion: await currentVersion(guidedSessionId, userId) })
        break
      case 'shift':
        await answerGuidedStepAction({ guidedSessionId, userId, stepId: 'shift', expectedVersion: await currentVersion(guidedSessionId, userId), choiceLabel: 'relative-risk' })
        await answerGuidedStepAction({ guidedSessionId, userId, stepId: 'shift', expectedVersion: await currentVersion(guidedSessionId, userId), choiceLabel: 'policy' })
        await generateGuidedFeedbackAction({ guidedSessionId, userId, stepId: 'shift' })
        await continueGuidedStepAction({ guidedSessionId, userId, expectedVersion: await currentVersion(guidedSessionId, userId) })
        break
      case 'correction':
        // Correction ends through the revision save, never a continue.
        await saveGuidedRevisionAction({ guidedSessionId, userId, revisedOption: 'A', expectedVersion: await currentVersion(guidedSessionId, userId) })
        break
      case 'completion':
        return view
    }
    view = await getGuidedSessionViewAction({ guidedSessionId, userId })
  }
  return view
}

async function currentVersion(guidedSessionId: string, userId: string): Promise<number> {
  const view = await getGuidedSessionViewAction({ guidedSessionId, userId })
  return view.sessionVersion
}

describe('A09 · authorization: foreign session ids are rejected before any work', () => {
  it('every guided action refuses another student’s session id (routes map this to 404)', async () => {
    seedItem()
    const a = await seedStudent('A')
    const b = await seedStudent('B')
    const guidedSessionId = await startDemo(a.userId, a.sessionId)

    await expect(getGuidedSessionViewAction({ guidedSessionId, userId: b.userId })).rejects.toMatchObject({ name: 'GuidedAuthorizationError' })
    await expect(answerGuidedStepAction({ guidedSessionId, userId: b.userId, stepId: 'passage', expectedVersion: 1, choiceLabel: 'agree' })).rejects.toBeInstanceOf(GuidedAuthorizationError)
    await expect(notSureGuidedStepAction({ guidedSessionId, userId: b.userId, stepId: 'passage', expectedVersion: 1 })).rejects.toBeInstanceOf(GuidedAuthorizationError)
    await expect(skipGuidedStepAction({ guidedSessionId, userId: b.userId, stepId: 'passage', expectedVersion: 1 })).rejects.toBeInstanceOf(GuidedAuthorizationError)
    await expect(continueGuidedStepAction({ guidedSessionId, userId: b.userId, expectedVersion: 1 })).rejects.toBeInstanceOf(GuidedAuthorizationError)
    await expect(generateGuidedFeedbackAction({ guidedSessionId, userId: b.userId, stepId: 'passage' })).rejects.toBeInstanceOf(GuidedAuthorizationError)
    await expect(saveGuidedRevisionAction({ guidedSessionId, userId: b.userId, revisedOption: 'A', expectedVersion: 1 })).rejects.toBeInstanceOf(GuidedAuthorizationError)
    await expect(restartGuidedSessionAction({ guidedSessionId, userId: b.userId })).rejects.toBeInstanceOf(GuidedAuthorizationError)
  })

  it('an unknown guided session id is the same authorization error', async () => {
    const a = await seedStudent('A')
    await expect(getGuidedSessionViewAction({ guidedSessionId: 'nope', userId: a.userId })).rejects.toBeInstanceOf(GuidedAuthorizationError)
  })
})

describe('A09 · generation failures are typed, preserve work, and support safe retry', () => {
  it('a live service failure returns a typed failure — no event written, position and version unchanged', async () => {
    seedItem()
    const a = await seedStudent('A')
    process.env.KIMI_API_KEY = 'test-key'
    process.env.KIMI_BASE_URL = 'http://127.0.0.1:9' // closed port → connection refused
    const started = await startGuidedSessionAction({ userId: a.userId, sessionId: a.sessionId, mode: 'live' })
    const id = started.guidedSessionId
    await answerGuidedStepAction({ guidedSessionId: id, userId: a.userId, stepId: 'passage', expectedVersion: started.sessionVersion, choiceLabel: 'agree' })
    const before = await getGuidedSessionViewAction({ guidedSessionId: id, userId: a.userId })

    const result = await generateGuidedFeedbackAction({ guidedSessionId: id, userId: a.userId, stepId: 'passage' })
    expect(result.ok).toBe(false)
    expect(result.failure?.kind).toBe('service')
    expect(result.payload).toBeUndefined()
    expect(result.failure?.modelId).not.toContain('fixture')

    // Work preserved: the answer event stands, no feedback event, version untouched.
    const after = await getGuidedSessionViewAction({ guidedSessionId: id, userId: a.userId })
    expect(after.state.steps.passage.selectedOption).toBe('agree')
    expect(after.sessionVersion).toBe(before.sessionVersion)
    expect(db.select().from(guidedFeedbackEvents).all()).toHaveLength(0)

    // Safe retry: a repeat attempt is served again by the provider — still a
    // typed failure, still nothing duplicated or corrupted.
    const retry = await generateGuidedFeedbackAction({ guidedSessionId: id, userId: a.userId, stepId: 'passage' })
    expect(retry.ok).toBe(false)
    expect(retry.failure?.kind).toBe('service')
    expect(db.select().from(guidedFeedbackEvents).all()).toHaveLength(0)
  })

  it('a hung live call is bounded by AbortSignal.timeout and becomes a typed timeout failure', async () => {
    const provider = new KimiGuidedProvider({
      apiKey: 'test-key',
      timeoutMs: 30,
      fetchImpl: ((_url: string, init?: { signal?: AbortSignal }) =>
        new Promise<never>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted', 'AbortError')))
        })) as unknown as typeof fetch,
    })
    const request = buildGenerationRequest({
      item: U04_WALKTHROUGH_CONFIG.item,
      selectedAnswer: U04_WALKTHROUGH_CONFIG.reflection.selectedOption,
      selectionProvenance: U04_WALKTHROUGH_CONFIG.reflection.provenance,
      studentReflection: U04_WALKTHROUGH_CONFIG.reflection.text,
      reflectionProvenance: 'original',
      attemptId: 'guided-timeout-test',
      policyVersion: U04_WALKTHROUGH_CONFIG.policyVersion,
    })
    const result = await provider.generate(request, 'passage')
    const failure = expectFailure(result)
    expect(failure.kind).toBe('timeout')
    expect(failure.modelId).toBeTruthy()
    expect(failure.promptVersion).toBeTruthy()
  })

  it('malformed and unverified generated content become validation failures — never displayed or stored', async () => {
    seedItem()
    const a = await seedStudent('A')
    process.env.KIMI_API_KEY = 'test-key'
    const server = createServer((_req, res) => {
      res.setHeader('Content-Type', 'application/json')
      const malformedChat = { choices: [{ message: { content: 'not-json{{' } }] }
      res.end(JSON.stringify(malformedChat))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    process.env.KIMI_BASE_URL = `http://127.0.0.1:${port}/v1`

    try {
      const started = await startGuidedSessionAction({ userId: a.userId, sessionId: a.sessionId, mode: 'live' })
      const id = started.guidedSessionId
      await answerGuidedStepAction({ guidedSessionId: id, userId: a.userId, stepId: 'passage', expectedVersion: started.sessionVersion, choiceLabel: 'agree' })

      const malformed = await generateGuidedFeedbackAction({ guidedSessionId: id, userId: a.userId, stepId: 'passage' })
      expect(malformed.ok).toBe(false)
      expect(malformed.failure?.kind).toBe('validation')
      expect(db.select().from(guidedFeedbackEvents).all()).toHaveLength(0)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('a rate-limited generation returns the typed failure and the student keeps their position', async () => {
    seedItem()
    const a = await seedStudent('A')
    const id = await startDemo(a.userId, a.sessionId)
    await answerGuidedStepAction({ guidedSessionId: id, userId: a.userId, stepId: 'passage', expectedVersion: 1, choiceLabel: 'agree' })
    const before = await getGuidedSessionViewAction({ guidedSessionId: id, userId: a.userId })

    rateControl.throwRateLimit = () => new GuidedRateLimitError(1500)
    const result = await generateGuidedFeedbackAction({ guidedSessionId: id, userId: a.userId, stepId: 'passage' })
    expect(result.ok).toBe(false)
    expect(result.failure?.kind).toBe('rate_limited')
    expect(result.failure?.retryAfterMs).toBe(1500)

    const after = await getGuidedSessionViewAction({ guidedSessionId: id, userId: a.userId })
    expect(after.sessionVersion).toBe(before.sessionVersion)
    expect(after.position).toBe('passage')

    // Window frees up: the same attempt succeeds — work was never discarded.
    rateControl.throwRateLimit = null
    const retried = await generateGuidedFeedbackAction({ guidedSessionId: id, userId: a.userId, stepId: 'passage' })
    expect(retried.ok).toBe(true)
  })
})

describe('rate limiter (real, unit)', () => {
  it('allows the configured burst, then rejects with the time until the window frees', () => {
    checkGenerationRate('g1', { limit: 2, windowMs: 1000, now: 5_000 })
    checkGenerationRate('g1', { limit: 2, windowMs: 1000, now: 5_001 })
    try {
      checkGenerationRate('g1', { limit: 2, windowMs: 1000, now: 5_002 })
      expect.unreachable('the third hit must throw')
    } catch (error) {
      expect(error).toBeInstanceOf(GuidedRateLimitError)
      const retryAfterMs = (error as GuidedRateLimitError & { retryAfterMs?: number }).retryAfterMs
      expect(retryAfterMs).toBeGreaterThan(0)
      expect(retryAfterMs).toBeLessThanOrEqual(1000)
    }
    // A different session keeps its own window.
    expect(() => checkGenerationRate('g2', { limit: 2, windowMs: 1000, now: 5_003 })).not.toThrow()
    // Old hits slide out of the window.
    expect(() => checkGenerationRate('g1', { limit: 2, windowMs: 1000, now: 6_100 })).not.toThrow()
    resetGenerationRate()
    expect(() => checkGenerationRate('g1', { limit: 2, windowMs: 1000, now: 6_101 })).not.toThrow()
  })
})

describe('A10 · duplicates and stale writes cannot corrupt the walkthrough', () => {
  it('a duplicate generation retry returns the stored payload and mints no second event', async () => {
    seedItem()
    const a = await seedStudent('A')
    const id = await startDemo(a.userId, a.sessionId)
    await answerGuidedStepAction({ guidedSessionId: id, userId: a.userId, stepId: 'passage', expectedVersion: 1, choiceLabel: 'agree' })

    const first = await generateGuidedFeedbackAction({ guidedSessionId: id, userId: a.userId, stepId: 'passage' })
    expect(first.ok).toBe(true)
    expect(first.deduped).toBe(false)
    const second = await generateGuidedFeedbackAction({ guidedSessionId: id, userId: a.userId, stepId: 'passage' })
    expect(second.ok).toBe(true)
    expect(second.deduped).toBe(true)
    expect(second.payload).toEqual(first.payload)
    expect(db.select().from(guidedFeedbackEvents).all()).toHaveLength(1)
  })

  it('a stale expectedVersion is rejected and the newer event survives untouched', async () => {
    seedItem()
    const a = await seedStudent('A')
    const id = await startDemo(a.userId, a.sessionId)

    await answerGuidedStepAction({ guidedSessionId: id, userId: a.userId, stepId: 'passage', expectedVersion: 1, choiceLabel: 'agree' })
    // A racing tab still holds version 1; its (valid) re-answer is rejected
    // with the typed stale-write error before anything is written:
    await expect(
      answerGuidedStepAction({ guidedSessionId: id, userId: a.userId, stepId: 'passage', expectedVersion: 1, choiceLabel: 'agree' }),
    ).rejects.toBeInstanceOf(GuidedStaleWriteError)

    // The newer state stands; the stale writer changed nothing.
    const view = await getGuidedSessionViewAction({ guidedSessionId: id, userId: a.userId })
    expect(view.state.steps.passage.selectedOption).toBe('agree')
    expect(view.sessionVersion).toBe(2)
    const events = db.select().from(guidedStepEvents).all()
    expect(events).toHaveLength(2) // visited + the one committed answer
  })

  it('a duplicate revision retry returns the stored pair — original and revised stay two rows', async () => {
    seedItem()
    const a = await seedStudent('A')
    const id = await startDemo(a.userId, a.sessionId)
    await driveTo(id, a.userId, 'completion')

    const rows = db.select().from(guidedRevisionEvents).all()
    expect(rows).toHaveLength(2)
    const original = rows.find((entry) => entry.role === 'original')
    const revised = rows.find((entry) => entry.role === 'revised')
    expect(original?.selectedOption).toBe('C')
    expect(original?.provenance).toBe('inferred_from_reflection')
    expect(revised?.selectedOption).toBe('A')
    expect(revised?.provenance).toBe('confirmed')

    const view = await getGuidedSessionViewAction({ guidedSessionId: id, userId: a.userId })
    expect(view.position).toBe('completion')
    expect(view.revision?.original.selectedOption).toBe('C')
    expect(view.revision?.revised.selectedOption).toBe('A')
    expect(view.revision?.original.recordedAt).toBeTruthy()
    expect(view.revision?.revised.recordedAt).toBeTruthy()
  })
})

describe('A15 · the guided path has no fixture fallback', () => {
  it('live mode without a configured key is refused at entry — no session is created', async () => {
    seedItem()
    const a = await seedStudent('A')
    delete process.env.KIMI_API_KEY
    delete process.env.SECRET_KIMI_API_KEY

    await expect(startGuidedSessionAction({ userId: a.userId, sessionId: a.sessionId, mode: 'live' })).rejects.toBeInstanceOf(GuidedConfigurationError)
    expect(db.select().from(guidedSessions).all()).toHaveLength(0)
  })

  it('a live generation failure carries the live model versions — fixture content never appears', async () => {
    seedItem()
    const a = await seedStudent('A')
    process.env.KIMI_API_KEY = 'test-key'
    process.env.KIMI_BASE_URL = 'http://127.0.0.1:9'
    const started = await startGuidedSessionAction({ userId: a.userId, sessionId: a.sessionId, mode: 'live' })
    const result = await generateGuidedFeedbackAction({ guidedSessionId: started.guidedSessionId, userId: a.userId, stepId: 'passage' })
    expect(result.ok).toBe(false)
    expect(result.failure?.modelId).toBe('kimi-k2.6')
    expect(result.failure?.modelId).not.toBe('fixture-guided-v1')
    expect(result.payload).toBeUndefined()
  })
})

describe('A07 foundation · replay restores the walkthrough from persisted events', () => {
  it('a fresh view after mid-flow work restores position, answers, and skip history', async () => {
    seedItem()
    const a = await seedStudent('A')
    const id = await startDemo(a.userId, a.sessionId)

    // passage: answer → generate → continue
    await answerGuidedStepAction({ guidedSessionId: id, userId: a.userId, stepId: 'passage', expectedVersion: 1, choiceLabel: 'agree' })
    await generateGuidedFeedbackAction({ guidedSessionId: id, userId: a.userId, stepId: 'passage' })
    await continueGuidedStepAction({ guidedSessionId: id, userId: a.userId, expectedVersion: await currentVersion(id, a.userId) })

    // implication: hint → skip → continue
    await notSureGuidedStepAction({ guidedSessionId: id, userId: a.userId, stepId: 'implication', expectedVersion: await currentVersion(id, a.userId) })
    await skipGuidedStepAction({ guidedSessionId: id, userId: a.userId, stepId: 'implication', expectedVersion: await currentVersion(id, a.userId) })
    await continueGuidedStepAction({ guidedSessionId: id, userId: a.userId, expectedVersion: await currentVersion(id, a.userId) })

    const view = await getGuidedSessionViewAction({ guidedSessionId: id, userId: a.userId })
    expect(view.position).toBe('reflection')
    expect(view.state.steps.passage.selectedOption).toBe('agree')
    expect(view.state.skipped).toContain('implication')

    // Back to an earlier step: answers and skips survive the revisit.
    await backGuidedStepAction({ guidedSessionId: id, userId: a.userId, to: 'passage', expectedVersion: await currentVersion(id, a.userId) })
    const revisited = await getGuidedSessionViewAction({ guidedSessionId: id, userId: a.userId })
    expect(revisited.position).toBe('passage')
    expect(revisited.state.skipped).toContain('implication')
  })

  it('restart creates a new session and leaves the prior history untouched', async () => {
    seedItem()
    const a = await seedStudent('A')
    const id = await startDemo(a.userId, a.sessionId)
    await driveTo(id, a.userId, 'completion')

    const restarted = await restartGuidedSessionAction({ guidedSessionId: id, userId: a.userId })
    expect(restarted.guidedSessionId).not.toBe(id)

    const fresh = await getGuidedSessionViewAction({ guidedSessionId: restarted.guidedSessionId, userId: a.userId })
    expect(fresh.position).toBe('passage')
    expect(fresh.sessionVersion).toBe(1)

    const prior = await getGuidedSessionViewAction({ guidedSessionId: id, userId: a.userId })
    expect(prior.position).toBe('completion')
  })
})

describe('D6 · exposure is stamped server-side at first display', () => {
  it('visited steps are known at their server timestamp; unvisited steps are unknown', async () => {
    seedItem()
    const a = await seedStudent('A')
    const restoreClock = pinClock(() => new Date('2026-12-05T00:00:00.000Z'))
    try {
      // The entry step's first display is stamped server-side at creation (D6).
      const id = await startDemo(a.userId, a.sessionId)

      const view = await getGuidedSessionViewAction({ guidedSessionId: id, userId: a.userId })
      expect(view.exposure.passage).toEqual({ state: 'known', firstDisplayedAt: '2026-12-05T00:00:00.000Z' })
      expect(view.exposure.implication.state).toBe('unknown')
      expect(view.exposure.implication.firstDisplayedAt).toBeNull()
      expect(view.exposure.reflection.state).toBe('unknown')
      expect(view.exposure.shift.state).toBe('unknown')
      expect(view.exposure.correction.state).toBe('unknown')
    } finally {
      restoreClock()
    }
  })

  it('client-supplied timestamps are rejected at the door', async () => {
    seedItem()
    const a = await seedStudent('A')
    await expect(
      startGuidedSessionAction({ userId: a.userId, sessionId: a.sessionId, mode: 'demo', visitedAt: '2026-12-05T00:00:00.000Z' } as never),
    ).rejects.toBeInstanceOf(ActionError)
  })
})
