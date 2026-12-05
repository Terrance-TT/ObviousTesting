import { afterEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createUser, getUser } from '../app/actions/consent'
import { answerAttempt, startAttempt } from '../app/actions/attempts'
import { submitReflection } from '../app/actions/reflections'
import { getRun, runAnalysis } from '../app/actions/runs'
import { FixtureAnalysisAdapter } from '../app/analysis/fixture'
import { recordFeedbackShown } from '../app/actions/feedback'
import { recordProbeTurn } from '../app/actions/probes'
import { recordOutcome } from '../app/actions/outcomes'
import { deleteAccount } from '../app/actions/account'
import { deliverFeedbackForRun } from '../app/loop/feedbackEntry'
import { answerGuidedStepAction, continueGuidedStepAction, generateGuidedFeedbackAction, saveGuidedRevisionAction } from '../app/guided/actions'
import { respondToProbe } from '../app/loop/probeRespond'
import { createDb } from '../app/db/client'
import { pinClock } from '../app/db/clock'
import { getRelease, loadItemsIntoStore } from '../app/db/items'
import { analysisRuns, attempts, feedbackShown, guidedFeedbackEvents, guidedSessions, guidedStepEvents, outcomes, probeTurns, reflections, users } from '../app/db/schema'
import { decryptAfterDeletion } from '../app/db/crypto'
import { EVIDENCE_QUOTE_REDACTED, RUN_FREE_TEXT_REDACTED } from '../app/analysis/redactEvidenceSpans'
import type { RunDraft } from '../app/analysis/types'
import type { OrbitDatabase } from '../app/db/client'
import { freshStore, seedStudent } from './helpers'
import type { Database } from 'better-sqlite3'

let sqlite: Database
let db: OrbitDatabase
let restoreClock: () => void

afterEach(() => {
  restoreClock?.()
  sqlite?.close()
})

/** Seeds: user, session, items, baseline attempt on B01 answered wrong, reflection. */
async function seedLoop(): Promise<{ userId: string; sessionId: string; attemptId: string; reflectionId: string }> {
  const { userId, sessionId } = await seedStudent('Student A')
  const release = getRelease()
  loadItemsIntoStore(release)
  const attemptId = await startAttempt({ userId, sessionId, itemId: 'B01' })
  await answerAttempt({ attemptId, selected: 'B', userId }) // wrong pick → two live hypotheses
  const reflectionId = await submitReflection({
    attemptId,
    userId,
    text: 'I picked B because Patel accepts the benefit.',
    exposures: { answer: 'SEEN', feedback: 'NOT_SEEN', instruction: 'NOT_APPLICABLE' },
  })
  return { userId, sessionId, attemptId, reflectionId }
}

describe('server actions — timestamps from the server clock only', () => {
  it('stamps consent, attempt and reflection times at write time', async () => {
    const opened = createDb(freshStore())
    sqlite = opened.sqlite
    db = opened.db
    restoreClock = pinClock(() => new Date('2026-12-02T12:00:00Z'))

    await seedLoop()

    const user = db.select().from(users).get()
    expect(user?.consentGrantedAt).toBe('2026-12-02T12:00:00.000Z')
    const attempt = db.select().from(attempts).get()
    expect(attempt?.startedAt).toBe('2026-12-02T12:00:00.000Z')
    const reflection = db.select().from(reflections).get()
    expect(reflection?.elicitedAt).toBe('2026-12-02T12:00:00.000Z')
  })

  it('rejects client-supplied timestamps instead of silently ignoring them', async () => {
    const opened = createDb(freshStore())
    sqlite = opened.sqlite
    db = opened.db
    restoreClock = pinClock(() => new Date('2026-12-02T12:00:00Z'))
    const { userId, sessionId } = await seedStudent('S')
    loadItemsIntoStore(getRelease())
    const attemptId = await startAttempt({ userId, sessionId, itemId: 'B01' })

    await expect(
      answerAttempt({ attemptId, selected: 'A', answeredAt: '1999-01-01T00:00:00Z' } as never),
    ).rejects.toThrow(/client-supplied timestamps/)
    await expect(
      createUser({ alias: 'S', ageBand: '18-plus', consentVersion: 'v1', consentGrantedAt: '1999-01-01T00:00:00Z' } as never),
    ).rejects.toThrow(/client-supplied timestamps/)
  })
})

describe('the full loop over the seed pair', () => {
  it('records run, feedback, probe, fresh attempt and matched outcome', async () => {
    const opened = createDb(freshStore())
    sqlite = opened.sqlite
    db = opened.db
    let t = 0
    const stamp = (): Date => new Date(Date.UTC(2026, 11, 2, 12, 0, t++))
    restoreClock = pinClock(stamp)

    const { userId, sessionId, attemptId, reflectionId } = await seedLoop()

    // Run the analysis; the wrong pick gates a probe. The fixture adapter is
    // pinned explicitly: these tests are deterministic and must not depend on
    // ambient env (a configured KIMI_API_KEY would otherwise make live calls).
    const runId = await runAnalysis({ reflectionId, adapter: new FixtureAnalysisAdapter() })
    const run = await getRun(runId)
    expect(run?.status).toBe('complete')
    expect(run?.modelId).toBe('fixture-deterministic-v1')
    expect(run?.supersedesRunId).toBeNull()
    const hypotheses = JSON.parse(run?.hypotheses ?? '[]') as Array<{ status: string; decisionIfSupported: string }>
    expect(hypotheses.filter((h) => h.status === 'live').length).toBe(2)

    // Feedback stored verbatim, provisional.
    const feedbackId = await recordFeedbackShown({ runId, userId })
    const shown = db.select().from(feedbackShown).where(eq(feedbackShown.id, feedbackId)).get()
    expect(shown?.provisional).toBe(1)
    expect(shown?.text).toContain('provisional')

    // Probe turn stored verbatim.
    const probeId = await recordProbeTurn({
      runId,
      probeId: 'PRB-03',
      templateUsed: 'primary',
      exactQuestion: 'When you first read the item, what relationship did you map?',
      exactResponse: 'I mapped the wrong direction.',
      responseState: 'captured',
      targetHypotheses: ['CAUSE-UNSTABLE-DIRECTION-MODEL', 'CAUSE-TRANSIENT-EXECUTION-SLIP'],
      supportsHypothesis: 'CAUSE-UNSTABLE-DIRECTION-MODEL',
      exposure: 'SEEN',
    })
    const probe = db.select().from(probeTurns).where(eq(probeTurns.id, probeId)).get()
    expect(probe?.exactResponse).toBe('I mapped the wrong direction.')
    expect(probe?.supportsHypothesis).toBe('CAUSE-UNSTABLE-DIRECTION-MODEL')

    // Fresh item from the same pair, then the outcome.
    const freshAttemptId = await startAttempt({ userId, sessionId, itemId: 'B02' })
    await answerAttempt({ attemptId: freshAttemptId, selected: 'C', userId })
    const outcomeId = await recordOutcome({ baselineAttemptId: attemptId, freshAttemptId, userId })
    const outcome = db.select().from(outcomes).where(eq(outcomes.id, outcomeId)).get()
    expect(outcome?.pairId).toBe('PAIR-VOICE-STANCE-1')
    expect(outcome?.baselineCorrect).toBe(0)
    expect(outcome?.freshCorrect).toBe(1)
    expect(outcome?.baselineElapsedMs).toBeGreaterThan(0)
  })

  it('refuses an outcome across different pairs', async () => {
    const opened = createDb(freshStore())
    sqlite = opened.sqlite
    db = opened.db
    restoreClock = pinClock(() => new Date(Date.UTC(2026, 11, 2, 12, 0, 0)))

    const { userId, sessionId } = await seedStudent('S')
    loadItemsIntoStore(getRelease())
    const baselineId = await startAttempt({ userId, sessionId, itemId: 'B01' })
    await answerAttempt({ attemptId: baselineId, selected: 'A', userId })
    const foreignId = await startAttempt({ userId, sessionId, itemId: 'B03' }) // different pair
    await answerAttempt({ attemptId: foreignId, selected: 'B', userId })

    await expect(recordOutcome({ baselineAttemptId: baselineId, freshAttemptId: foreignId, userId })).rejects.toThrow(
      /Matched-pair violation/,
    )
  })

  it('records a failed adapter as a failed run, and a superseding run points back', async () => {
    const opened = createDb(freshStore())
    sqlite = opened.sqlite
    db = opened.db
    restoreClock = pinClock(() => new Date(Date.UTC(2026, 11, 2, 12, 0, 0)))

    const { reflectionId } = await seedLoop()
    const failingRunId = await runAnalysis({
      reflectionId,
      adapter: {
        analyze: async () => {
          throw new Error('provider down')
        },
        judgeProbeSupport: async () => null,
      },
    })
    const failed = await getRun(failingRunId)
    expect(failed?.status).toBe('failed')
    expect(failed?.error).toBe('provider down')

    const rerunId = await runAnalysis({ reflectionId, supersedesRunId: failingRunId, adapter: new FixtureAnalysisAdapter() })
    const rerun = await getRun(rerunId)
    expect(rerun?.supersedesRunId).toBe(failingRunId)
    expect(await getRun(failingRunId)).toBeDefined() // original retained
  })
})

describe('deletion path', () => {
  it('encrypts identifiers, keeps the consent record, retains anonymized analyses', async () => {
    process.env.ORBIT_DELETION_KEY = 'test-deletion-key'
    const opened = createDb(freshStore())
    sqlite = opened.sqlite
    db = opened.db
    let t = 0
    restoreClock = pinClock(() => new Date(Date.UTC(2026, 11, 2, 12, 0, t++)))

    const { userId, sessionId, attemptId, reflectionId } = await seedLoop()
    const runId = await runAnalysis({ reflectionId, adapter: new FixtureAnalysisAdapter() })
    await recordFeedbackShown({ runId, userId })
    await recordProbeTurn({
      runId,
      probeId: 'PRB-02',
      templateUsed: 'primary',
      exactQuestion: 'q?',
      exactResponse: 'My name is Student A and I live at main street.',
      responseState: 'captured',
      targetHypotheses: ['CAUSE-TRANSIENT-EXECUTION-SLIP'],
      exposure: 'SEEN',
    })
    const freshId = await startAttempt({ userId, sessionId, itemId: 'B02' })
    await answerAttempt({ attemptId: freshId, selected: 'C', userId })
    await recordOutcome({ baselineAttemptId: attemptId, freshAttemptId: freshId, userId })

    await deleteAccount({ userId })

    // Identifier gone from plaintext; recoverable only as ciphertext.
    const user = await getUser(userId)
    expect(user?.alias).toBeNull()
    expect(user?.aliasEncrypted).toBeTruthy()
    expect(decryptAfterDeletion(user?.aliasEncrypted ?? '')).toBe('Student A')
    // Consent record retained (the seed's version stamp).
    expect(user?.consentVersion).toBe('test-v1')
    expect(user?.consentGrantedAt).toBe('2026-12-02T12:00:00.000Z')

    const reflection = db.select().from(reflections).get()
    expect(reflection?.text).toBeNull()
    expect(reflection?.textEncrypted).toBeTruthy()

    const probe = db.select().from(probeTurns).get()
    expect(probe?.exactResponse).toBeNull()
    expect(probe?.responseEncrypted).toBeTruthy()

    // Evidence spans no longer carry the verbatim quote: the deletion path
    // redacts every stored run that analyzed this student's reflections.
    const runRow = db.select().from(analysisRuns).get()
    const spans = JSON.parse(runRow?.evidenceSpans ?? '[]') as Array<{ id: string; quote: string; basis: string }>
    expect(spans.length).toBeGreaterThan(0)
    for (const span of spans) {
      expect(span.quote).toBe(EVIDENCE_QUOTE_REDACTED)
      // Span ids and basis survive, so steps and hypotheses still resolve.
      expect(span.id).toBe('span-1')
      expect(span.basis).toContain('verbatim from the reflection')
    }
    // No verbatim reflection text is retrievable from any stored run.
    expect(JSON.stringify(db.select().from(analysisRuns).all())).not.toContain('Patel')

    // Anonymized analyses remain queryable.
    expect(db.select().from(analysisRuns).all().length).toBe(1)
    expect(db.select().from(feedbackShown).all().length).toBe(1)
    expect(db.select().from(outcomes).all().length).toBe(1)
    expect(db.select().from(attempts).all().length).toBe(2)
  })

  it('purges echoed student phrasing from the adapter-generated free text of stored runs', async () => {
    process.env.ORBIT_DELETION_KEY = 'test-deletion-key'
    const opened = createDb(freshStore())
    sqlite = opened.sqlite
    db = opened.db
    restoreClock = pinClock(() => new Date(Date.UTC(2026, 11, 2, 12, 0, 0)))

    const { userId, reflectionId } = await seedLoop()
    // A Kimi-like draft whose generated prose echoes the reflection verbatim.
    // The stub is deliberate: redaction is storage-side, so the guarantee must
    // hold for any adapter — fixture or live — that echoes student phrasing.
    const echoDraft: RunDraft = {
      status: 'complete',
      modelId: 'kimi-k2.6-test-echo',
      promptVersion: 'kimi-analysis-1.0.0',
      evidenceSpans: [{ id: 'span-1', quote: 'I picked B because Patel accepts the benefit.', basis: 'verbatim from the reflection' }],
      steps: [{ stepId: 'step-1', description: 'The student wrote: I picked B because Patel accepts the benefit.', evidenceSpanIds: ['span-1'] }],
      hypotheses: [
        { causeId: 'CAUSE-UNSTABLE-DIRECTION-MODEL', status: 'live', evidenceSpanIds: ['span-1'], decisionIfSupported: 'Probe why the student thinks Patel accepts the benefit.' },
        { causeId: 'CAUSE-TRANSIENT-EXECUTION-SLIP', status: 'live', evidenceSpanIds: ['span-1'], decisionIfSupported: 'Run the relation probe first.' },
      ],
      feedback: {
        acknowledgement: 'You reasoned: I picked B because Patel accepts the benefit.',
        repair: 'Re-read which speaker accepts the benefit.',
        transfer: 'Watch for the same on the fresh item.',
        // OD-12: the breakdown carries the student's words and the passage verbatim —
        // exactly the content deletion must not leave behind.
        breakdown: {
          location: 'You accepted the Patel attribution without checking it.',
          why: 'The keyed answer turns on who accepts the benefit.',
          reflectionQuote: 'Patel accepts the benefit',
          passageCitation: 'passage wording quoted verbatim from the stimulus',
        },
      },
      scopeLimit: 'Could not verify why Patel accepts the benefit.',
      observedErr: null,
      error: null,
    }
    const runId = await runAnalysis({
      reflectionId,
      adapter: {
        analyze: async () => echoDraft,
        judgeProbeSupport: async () => null,
      },
    })
    await recordFeedbackShown({ runId, userId })

    await deleteAccount({ userId })

    // Full-field redaction: the generated prose IS the marker afterwards, not
    // a scrubbed version of itself — verbatim or near-verbatim phrasing is
    // unretrievable.
    const runRow = db.select().from(analysisRuns).get()
    const steps = JSON.parse(runRow?.steps ?? '[]') as Array<{ stepId: string; description: string; evidenceSpanIds: string[] }>
    for (const step of steps) {
      expect(step.description).toBe(RUN_FREE_TEXT_REDACTED)
      // Step ids and span refs survive, so the trace still resolves.
      expect(step.stepId).toBe('step-1')
      expect(step.evidenceSpanIds).toEqual(['span-1'])
    }
    const hypotheses = JSON.parse(runRow?.hypotheses ?? '[]') as Array<{ causeId: string; status: string; decisionIfSupported: string }>
    expect(hypotheses.length).toBe(2)
    for (const h of hypotheses) {
      expect(h.decisionIfSupported).toBe(RUN_FREE_TEXT_REDACTED)
      expect(h.status).toBe('live')
      expect(['CAUSE-UNSTABLE-DIRECTION-MODEL', 'CAUSE-TRANSIENT-EXECUTION-SLIP']).toContain(h.causeId)
    }
    const feedback = JSON.parse(runRow?.feedback ?? 'null') as {
      acknowledgement: string
      repair: string
      transfer: string
      breakdown: { location: string; why: string; reflectionQuote: string; passageCitation: string } | null
    }
    expect(feedback.acknowledgement).toBe(RUN_FREE_TEXT_REDACTED)
    expect(feedback.repair).toBe(RUN_FREE_TEXT_REDACTED)
    expect(feedback.transfer).toBe(RUN_FREE_TEXT_REDACTED)
    // OD-12: every breakdown sub-field is redacted — the student's words, the passage
    // citation, and the generated prose. Structure stays, so the field remains queryable.
    expect(feedback.breakdown?.location).toBe(RUN_FREE_TEXT_REDACTED)
    expect(feedback.breakdown?.why).toBe(RUN_FREE_TEXT_REDACTED)
    expect(feedback.breakdown?.reflectionQuote).toBe(EVIDENCE_QUOTE_REDACTED)
    expect(feedback.breakdown?.passageCitation).toBe(RUN_FREE_TEXT_REDACTED)
    expect(runRow?.scopeLimit).toBe(RUN_FREE_TEXT_REDACTED)
    const shown = db.select().from(feedbackShown).get()
    expect(shown?.text).toBe(RUN_FREE_TEXT_REDACTED)

    // Structure survives: ids, versions, statuses, and the span's id and basis.
    expect(runRow?.modelId).toBe('kimi-k2.6-test-echo')
    expect(runRow?.promptVersion).toBe('kimi-analysis-1.0.0')
    expect(runRow?.status).toBe('complete')
    const spans = JSON.parse(runRow?.evidenceSpans ?? '[]') as Array<{ id: string; quote: string; basis: string }>
    expect(spans[0]?.id).toBe('span-1')
    expect(spans[0]?.basis).toBe('verbatim from the reflection')

    // No verbatim or near-verbatim reflection text is retrievable from any
    // stored run or shown-feedback record (case-insensitive n-gram check).
    const dump = JSON.stringify(db.select().from(analysisRuns).all()) + JSON.stringify(db.select().from(feedbackShown).all())
    expect(dump.toLowerCase()).not.toContain('patel')
    expect(dump.toLowerCase()).not.toContain('accepts the benefit')

    // Anonymized analyses remain queryable.
    expect(db.select().from(analysisRuns).all().length).toBe(1)
    expect(db.select().from(feedbackShown).all().length).toBe(1)
  })

  it('deletion over an integrated walkthrough leaves no unredactable student prose beyond the existing guided columns (W08)', async () => {
    process.env.ORBIT_DELETION_KEY = 'test-deletion-key'
    const opened = createDb(freshStore())
    sqlite = opened.sqlite
    db = opened.db
    // An incrementing clock, not a pinned one: replay orders events by
    // (createdAt, id), so equal timestamps would order the walkthrough's
    // events by random id instead of by what happened.
    let t = 0
    restoreClock = pinClock(() => new Date(Date.UTC(2026, 11, 2, 12, 0, t++)))

    const { userId, sessionId, reflectionId } = await seedLoop()
    const runId = await runAnalysis({ reflectionId, adapter: new FixtureAnalysisAdapter() })
    const delivery = await deliverFeedbackForRun({ runId, userId, sessionId })
    if (delivery.kind !== 'walkthrough') throw new Error('expected the walkthrough branch')
    const guidedSessionId = delivery.guidedSessionId

    // Walk the integrated walkthrough: committed answers, the derived coaching
    // payloads on every step, and the revision. Each action returns the version
    // the next one must present.
    const answered = await answerGuidedStepAction({ guidedSessionId, userId, stepId: 'passage', expectedVersion: 1, choiceLabel: 'ready' })
    await generateGuidedFeedbackAction({ guidedSessionId, userId, stepId: 'passage' })
    const c1 = await continueGuidedStepAction({ guidedSessionId, userId, expectedVersion: answered.sessionVersion })
    await generateGuidedFeedbackAction({ guidedSessionId, userId, stepId: 'implication' })
    const c2 = await continueGuidedStepAction({ guidedSessionId, userId, expectedVersion: c1.sessionVersion })
    await generateGuidedFeedbackAction({ guidedSessionId, userId, stepId: 'reflection' })
    const c3 = await continueGuidedStepAction({ guidedSessionId, userId, expectedVersion: c2.sessionVersion })
    const shifted = await answerGuidedStepAction({ guidedSessionId, userId, stepId: 'shift', expectedVersion: c3.sessionVersion, choiceLabel: 'divergence' })
    await generateGuidedFeedbackAction({ guidedSessionId, userId, stepId: 'shift' })
    const c4 = await continueGuidedStepAction({ guidedSessionId, userId, expectedVersion: shifted.sessionVersion })
    await generateGuidedFeedbackAction({ guidedSessionId, userId, stepId: 'correction' })
    await saveGuidedRevisionAction({ guidedSessionId, userId, revisedOption: 'A', expectedVersion: c4.sessionVersion })

    // Before deletion the derived payloads legitimately quote the student —
    // exactly the content the deletion path must not leave behind.
    const payloadsBefore = db.select().from(guidedFeedbackEvents).all().map((entry) => entry.payload).join('\n')
    expect(payloadsBefore).toContain('Patel')

    await deleteAccount({ userId })

    // The existing guided redaction channels fire on the integrated path:
    // step events lose the answer text and carry only marker prose.
    for (const event of db.select().from(guidedStepEvents).all()) {
      expect(event.answerText).toBeNull()
      if (event.hintText !== null) expect(event.hintText).toBe(RUN_FREE_TEXT_REDACTED)
      if (event.takeawayText !== null) expect(event.takeawayText).toBe(RUN_FREE_TEXT_REDACTED)
    }
    // Feedback payloads are redacted in place — the derived coaching is gone.
    for (const feedbackEvent of db.select().from(guidedFeedbackEvents).all()) {
      expect(feedbackEvent.payload).toContain(RUN_FREE_TEXT_REDACTED)
      expect(feedbackEvent.payload).not.toContain('Patel')
    }

    // The session row is the one place a derived config could hide — and the
    // derivation is storage-free: structural columns only, no student prose.
    const row = db.select().from(guidedSessions).where(eq(guidedSessions.id, guidedSessionId)).get()
    expect(row?.runId).toBe(runId) // the link survives, as structure
    expect(row?.policyVersion).toBe('OD14-1.0')

    // Nothing anywhere in the guided records echoes the deleted reflection.
    const dump =
      JSON.stringify(db.select().from(guidedSessions).all()) +
      JSON.stringify(db.select().from(guidedStepEvents).all()) +
      JSON.stringify(db.select().from(guidedFeedbackEvents).all())
    expect(dump.toLowerCase()).not.toContain('patel')
    expect(dump.toLowerCase()).not.toContain('accepts the benefit')
  })

  it('refuses run changes outside the free-text redaction channel', async () => {
    process.env.ORBIT_DELETION_KEY = 'test-deletion-key'
    const opened = createDb(freshStore())
    sqlite = opened.sqlite
    db = opened.db
    restoreClock = pinClock(() => new Date(Date.UTC(2026, 11, 2, 12, 0, 0)))

    const { reflectionId } = await seedLoop()
    const runId = await runAnalysis({ reflectionId, adapter: new FixtureAnalysisAdapter() })

    // Immutability holds: an ordinary update to a stored run still aborts.
    expect(() => db.update(analysisRuns).set({ modelId: 'tampered' }).where(eq(analysisRuns.id, runId)).run()).toThrow(
      /immutable/,
    )
    // And a redaction bundled with any other change is refused too — the
    // carve-out covers the student-carried free-text columns alone.
    expect(() =>
      db
        .update(analysisRuns)
        .set({ steps: '[]', modelId: 'tampered' })
        .where(eq(analysisRuns.id, runId))
        .run(),
    ).toThrow(/immutable/)
    // The channel itself is open: a free-text-only change on a stored run goes
    // through — that is exactly the deletion path's redaction.
    expect(() =>
      db
        .update(analysisRuns)
        .set({ steps: RUN_FREE_TEXT_REDACTED })
        .where(eq(analysisRuns.id, runId))
        .run(),
    ).not.toThrow()
  })
})

describe('probe support attribution (OD-6 D2)', () => {
  it('stores a captured support on the probe turn and never mutates the run', async () => {
    const opened = createDb(freshStore())
    sqlite = opened.sqlite
    db = opened.db
    restoreClock = pinClock(() => new Date(Date.UTC(2026, 11, 2, 12, 0, 0)))

    const { reflectionId } = await seedLoop()
    const runId = await runAnalysis({ reflectionId, adapter: new FixtureAnalysisAdapter() })
    const runBefore = db.select().from(analysisRuns).where(eq(analysisRuns.id, runId)).get()
    const probeId = await recordProbeTurn({
      runId,
      probeId: 'PRB-03',
      templateUsed: 'primary',
      exactQuestion: 'Which explanation fits?',
      exactResponse: 'The second reading.',
      responseState: 'captured',
      targetHypotheses: ['CAUSE-UNSTABLE-DIRECTION-MODEL', 'CAUSE-TRANSIENT-EXECUTION-SLIP'],
      supportsHypothesis: 'CAUSE-TRANSIENT-EXECUTION-SLIP',
      exposure: 'SEEN',
    })
    const turn = db.select().from(probeTurns).where(eq(probeTurns.id, probeId)).get()
    expect(turn?.supportsHypothesis).toBe('CAUSE-TRANSIENT-EXECUTION-SLIP')
    // The turn is the only write: the immutable run is byte-identical.
    const runAfter = db.select().from(analysisRuns).where(eq(analysisRuns.id, runId)).get()
    expect(runAfter).toEqual(runBefore)
  })

  it('stores null (unresolved) when the support is omitted, and rejects one outside the targeted set', async () => {
    const opened = createDb(freshStore())
    sqlite = opened.sqlite
    db = opened.db
    restoreClock = pinClock(() => new Date(Date.UTC(2026, 11, 2, 12, 0, 0)))

    const { reflectionId } = await seedLoop()
    const runId = await runAnalysis({ reflectionId, adapter: new FixtureAnalysisAdapter() })
    const omitted = await recordProbeTurn({
      runId,
      probeId: 'PRB-03',
      templateUsed: 'primary',
      exactQuestion: 'Which explanation fits?',
      exactResponse: 'Not sure.',
      responseState: 'captured',
      targetHypotheses: ['CAUSE-UNSTABLE-DIRECTION-MODEL', 'CAUSE-TRANSIENT-EXECUTION-SLIP'],
      exposure: 'SEEN',
    })
    const turn = db.select().from(probeTurns).where(eq(probeTurns.id, omitted)).get()
    expect(turn?.supportsHypothesis).toBeNull()

    // A support outside the targeted set would corrupt pattern evidence —
    // the storage boundary refuses it rather than storing a guess.
    await expect(
      recordProbeTurn({
        runId,
        probeId: 'PRB-03',
        templateUsed: 'primary',
        exactQuestion: 'Which explanation fits?',
        exactResponse: 'Both seemed plausible.',
        responseState: 'captured',
        targetHypotheses: ['CAUSE-UNSTABLE-DIRECTION-MODEL', 'CAUSE-TRANSIENT-EXECUTION-SLIP'],
        supportsHypothesis: 'CAUSE-NOT-TARGETED',
        exposure: 'SEEN',
      }),
    ).rejects.toThrow(/must be one of the targeted hypotheses/)
  })
})

describe('app-judged probe support (OD-7)', () => {
  const CAPTURED_RESPONSE = 'I think I had the direction of the relationship backwards.'

  async function seedRunWithProbeGate(): Promise<{ runId: string; userId: string }> {
    const { userId, reflectionId } = await seedLoop()
    const runId = await runAnalysis({ reflectionId, adapter: new FixtureAnalysisAdapter() })
    return { runId, userId }
  }

  it('derives the target set server-side from the run and stores the adapter-judged support', async () => {
    const opened = createDb(freshStore())
    sqlite = opened.sqlite
    db = opened.db
    restoreClock = pinClock(() => new Date(Date.UTC(2026, 11, 2, 12, 0, 0)))

    const { runId, userId } = await seedRunWithProbeGate()
    const runBefore = db.select().from(analysisRuns).where(eq(analysisRuns.id, runId)).get()

    const turnId = await respondToProbe({
      runId,
      userId,
      probeId: 'PRB-03',
      exactQuestion: 'Which explanation fits?',
      skipped: false,
      exactResponse: CAPTURED_RESPONSE,
      adapter: new FixtureAnalysisAdapter(),
    })

    const turn = db.select().from(probeTurns).where(eq(probeTurns.id, turnId)).get()
    // The targeted set comes from the run's live hypotheses, not from any client field.
    expect(JSON.parse(turn?.targetHypotheses ?? '[]')).toEqual([
      'CAUSE-TRANSIENT-EXECUTION-SLIP',
      'CAUSE-UNSTABLE-DIRECTION-MODEL',
    ])
    // The fixture judgment's keyword rule: "direction" names the unstable-direction cause.
    expect(turn?.supportsHypothesis).toBe('CAUSE-UNSTABLE-DIRECTION-MODEL')
    expect(turn?.exactResponse).toBe(CAPTURED_RESPONSE)
    // The turn is the only write: the immutable run is byte-identical.
    const runAfter = db.select().from(analysisRuns).where(eq(analysisRuns.id, runId)).get()
    expect(runAfter).toEqual(runBefore)
  })

  it('a failed judgment stores unresolved while the verbatim response is still captured', async () => {
    const opened = createDb(freshStore())
    sqlite = opened.sqlite
    db = opened.db
    restoreClock = pinClock(() => new Date(Date.UTC(2026, 11, 2, 12, 0, 0)))

    const { runId, userId } = await seedRunWithProbeGate()
    const turnId = await respondToProbe({
      runId,
      userId,
      probeId: 'PRB-03',
      exactQuestion: 'Which explanation fits?',
      skipped: false,
      exactResponse: CAPTURED_RESPONSE,
      adapter: {
        analyze: async () => {
          throw new Error('not used')
        },
        judgeProbeSupport: async () => {
          throw new Error('kimi down')
        },
      },
    })

    const turn = db.select().from(probeTurns).where(eq(probeTurns.id, turnId)).get()
    expect(turn?.supportsHypothesis).toBeNull()
    expect(turn?.exactResponse).toBe(CAPTURED_RESPONSE)
    expect(turn?.responseState).toBe('captured')
  })

  it('a skipped probe stores no support and never reaches the judgment', async () => {
    const opened = createDb(freshStore())
    sqlite = opened.sqlite
    db = opened.db
    restoreClock = pinClock(() => new Date(Date.UTC(2026, 11, 2, 12, 0, 0)))

    const { runId, userId } = await seedRunWithProbeGate()
    let judged = false
    const turnId = await respondToProbe({
      runId,
      userId,
      probeId: 'PRB-03',
      exactQuestion: 'Which explanation fits?',
      skipped: true,
      adapter: {
        analyze: async () => {
          throw new Error('not used')
        },
        judgeProbeSupport: async () => {
          judged = true
          return null
        },
      },
    })

    expect(judged).toBe(false)
    const turn = db.select().from(probeTurns).where(eq(probeTurns.id, turnId)).get()
    expect(turn?.responseState).toBe('skipped')
    expect(turn?.supportsHypothesis).toBeNull()
  })

  it('account deletion over a judged turn still redacts the response and leaves the support id', async () => {
    process.env.ORBIT_DELETION_KEY = 'test-deletion-key'
    const opened = createDb(freshStore())
    sqlite = opened.sqlite
    db = opened.db
    restoreClock = pinClock(() => new Date(Date.UTC(2026, 11, 2, 12, 0, 0)))

    const { userId, reflectionId } = await seedLoop()
    const runId = await runAnalysis({ reflectionId, adapter: new FixtureAnalysisAdapter() })
    const turnId = await respondToProbe({
      runId,
      userId,
      probeId: 'PRB-03',
      exactQuestion: 'Which explanation fits?',
      skipped: false,
      exactResponse: 'My name is Student A. I had the direction of the relationship backwards.',
      adapter: new FixtureAnalysisAdapter(),
    })

    await deleteAccount({ userId })

    const turn = db.select().from(probeTurns).where(eq(probeTurns.id, turnId)).get()
    expect(turn?.exactResponse).toBeNull()
    expect(turn?.responseEncrypted).toBeTruthy()
    expect(decryptAfterDeletion(turn?.responseEncrypted ?? '')).toBe('My name is Student A. I had the direction of the relationship backwards.')
    expect(turn?.responseState).toBe('deleted')
    // The support id is a bare taxonomy id — no prose, nothing to redact.
    expect(turn?.supportsHypothesis).toBe('CAUSE-UNSTABLE-DIRECTION-MODEL')
  })
})
