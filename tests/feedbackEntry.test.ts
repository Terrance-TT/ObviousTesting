/**
 * OD-14 S2 — the loop rewiring's action-level verifications:
 *  - feedback_shown is written exactly once, verbatim, before display (W04);
 *  - entry creates a run-keyed guided session (run_id at insert, OD14 policy) (W07);
 *  - a no-breakdown run skips straight to the feedback gate (W06);
 *  - double-submit/refresh cannot mint a second session or delivery (W04/W07);
 *  - a foreign run id 404s before any write (D3);
 *  - the integrated walkthrough serves the DERIVED coaching on every step and
 *    never resolves a generation provider (W02).
 *
 * The provider resolver is mocked to throw: any call — demo or live — fails
 * the test, which is the point. The walkthrough's own machinery (replay, CAS,
 * validation) runs for real against a fresh store.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'

vi.mock('../app/guided/generation/resolve', () => ({
  resolveGuidedStepProvider: vi.fn(() => {
    throw new Error('W02: the integrated walkthrough must never resolve a generation provider')
  }),
}))

import { createDb } from '../app/db/client'
import { pinClock } from '../app/db/clock'
import { getRelease, loadItemsIntoStore } from '../app/db/items'
import { startAttempt, answerAttempt } from '../app/actions/attempts'
import { submitReflection } from '../app/actions/reflections'
import { runAnalysis } from '../app/actions/runs'
import { FixtureAnalysisAdapter } from '../app/analysis/fixture'
import { composeFeedbackText } from '../app/analysis/composeFeedback'
import { deliverFeedbackForRun } from '../app/loop/feedbackEntry'
import { getRunById, runDraftFromRow } from '../app/loop/queries'
import { getGuidedSessionViewAction, answerGuidedStepAction, continueGuidedStepAction, generateGuidedFeedbackAction, saveGuidedRevisionAction } from '../app/guided/actions'
import { deriveRunWalkthroughConfig, itemContentFromRow } from '../app/guided/derive/deriveConfig'
import { GUIDED_RUN_KEYED_POLICY_VERSION } from '../app/guided/config'
import { feedbackShown, guidedSessions } from '../app/db/schema'
import { requireOwnedRunChain } from '../app/loop/guards'
import { GuidedStaleWriteError } from '../app/guided/errors'
import { freshStore, seedStudent } from './helpers'
import { resolveGuidedStepProvider } from '../app/guided/generation/resolve'
import type { Database } from 'better-sqlite3'
import type { OrbitDatabase } from '../app/db/client'

let sqlite: Database
let db: OrbitDatabase
let restoreClock: () => void

afterEach(() => {
  restoreClock?.()
  sqlite?.close()
})

beforeEach(() => {
  const opened = createDb(freshStore())
  sqlite = opened.sqlite
  db = opened.db
  let t = 0
  restoreClock = pinClock(() => new Date(Date.UTC(2026, 11, 5, 12, 0, t++)))
  loadItemsIntoStore(getRelease())
})

/** Seeds the loop through a complete fixture run. Wrong pick → breakdown; correct pick → none. */
async function seedRunThrough(selected: 'A' | 'B') {
  const { userId, sessionId } = await seedStudent('Ada')
  const attemptId = await startAttempt({ userId, sessionId, itemId: 'B01' })
  await answerAttempt({ attemptId, selected, userId })
  const reflectionId = await submitReflection({
    attemptId,
    userId,
    text: 'I picked B because Patel accepts the benefit.',
    exposures: { answer: 'SEEN', feedback: 'NOT_SEEN', instruction: 'NOT_APPLICABLE' },
  })
  const runId = await runAnalysis({ reflectionId, adapter: new FixtureAnalysisAdapter() })
  return { userId, sessionId, runId }
}

it('routes a breakdown run into a run-keyed walkthrough, feedback_shown written exactly once first (W04/W07)', async () => {
  const { userId, sessionId, runId } = await seedRunThrough('B')

  const delivery = await deliverFeedbackForRun({ runId, userId, sessionId })

  expect(delivery).toEqual({ kind: 'walkthrough', guidedSessionId: expect.any(String) })
  if (delivery.kind !== 'walkthrough') return

  // The link and the policy version, set at insert (W07).
  const row = db.select().from(guidedSessions).where(eq(guidedSessions.id, delivery.guidedSessionId)).get()
  expect(row?.runId).toBe(runId)
  expect(row?.policyVersion).toBe(GUIDED_RUN_KEYED_POLICY_VERSION)
  // The mode follows the run (fixture → demo); the item is the attempt's own.
  expect(row?.mode).toBe('demo')
  expect(row?.itemId).toBe('B01')

  // Delivered exactly once, verbatim composed text, before anything is shown.
  const deliveries = db.select().from(feedbackShown).where(eq(feedbackShown.runId, runId)).all()
  expect(deliveries).toHaveLength(1)
  const runRow = getRunById(runId)!
  const composed = composeFeedbackText(runDraftFromRow(runRow).feedback!)
  expect(deliveries[0]?.text).toBe(composed)
})

it('a double-submit/refresh rejoins the same walkthrough — no second session row, no second delivery (W04)', async () => {
  const { userId, sessionId, runId } = await seedRunThrough('B')

  const first = await deliverFeedbackForRun({ runId, userId, sessionId })
  const second = await deliverFeedbackForRun({ runId, userId, sessionId })

  expect(first.kind).toBe('walkthrough')
  expect(second).toEqual(first)
  expect(db.select().from(feedbackShown).where(eq(feedbackShown.runId, runId)).all()).toHaveLength(1)
  expect(db.select().from(guidedSessions).where(eq(guidedSessions.runId, runId)).all()).toHaveLength(1)
})

it('routes a no-breakdown run straight to the feedback gate — no walkthrough row (W06)', async () => {
  const { userId, sessionId, runId } = await seedRunThrough('A')

  const delivery = await deliverFeedbackForRun({ runId, userId, sessionId })

  expect(delivery).toEqual({ kind: 'feedback' })
  // Delivery still happened exactly once — the gate anchors on it.
  const deliveries = db.select().from(feedbackShown).where(eq(feedbackShown.runId, runId)).all()
  expect(deliveries).toHaveLength(1)
  expect(db.select().from(guidedSessions).where(eq(guidedSessions.runId, runId)).all()).toHaveLength(0)
})

it('a foreign run id 404s before any write (D3)', async () => {
  const owner = await seedRunThrough('B')
  const { userId: otherUserId, sessionId: otherSessionId } = await seedStudent('Grace')

  await expect(deliverFeedbackForRun({ runId: owner.runId, userId: otherUserId, sessionId: otherSessionId })).rejects.toThrow(/404/)

  // Nothing was written for the foreign entry — not the delivery, not the session.
  expect(db.select().from(feedbackShown).where(eq(feedbackShown.runId, owner.runId)).all()).toHaveLength(0)
  expect(db.select().from(guidedSessions).where(eq(guidedSessions.runId, owner.runId)).all()).toHaveLength(0)
})

it('every walkthrough step serves the derived coaching and never resolves a provider (W02)', async () => {
  const { userId, sessionId, runId } = await seedRunThrough('B')
  const delivery = await deliverFeedbackForRun({ runId, userId, sessionId })
  if (delivery.kind !== 'walkthrough') throw new Error('expected the walkthrough branch')

  // The derivation the action re-derives on every call, computed here for the
  // verbatim-payload assertion.
  const chain = requireOwnedRunChain(runId, userId)
  const expectedConfig = deriveRunWalkthroughConfig({
    run: runDraftFromRow(chain.run),
    item: itemContentFromRow(chain.item),
    reflectionText: chain.reflection.text!,
    selectedOption: chain.attempt.selected!,
  })
  if (!expectedConfig) throw new Error('expected a derivable config')

  let view = await getGuidedSessionViewAction({ guidedSessionId: delivery.guidedSessionId, userId })
  const servedBodies: string[] = []

  while (view.position !== 'completion') {
    const step = view.steps.find((entry) => entry.id === view.position)
    if (!step) throw new Error(`no step definition for position ${view.position}`)

    if (step.choices.length > 0) {
      await answerGuidedStepAction({
        guidedSessionId: delivery.guidedSessionId,
        userId,
        stepId: step.id,
        expectedVersion: view.sessionVersion,
        choiceLabel: step.acceptedAnswers[0],
      })
      view = await getGuidedSessionViewAction({ guidedSessionId: delivery.guidedSessionId, userId })
    }

    const generated = await generateGuidedFeedbackAction({ guidedSessionId: delivery.guidedSessionId, userId, stepId: step.id })
    expect(generated.ok).toBe(true)
    if (generated.ok && generated.payload !== undefined) {
      // The payload IS the derived templated coaching, verbatim (W02/W03).
      expect(generated.payload).toEqual(expectedConfig.demoFeedback[step.id])
      servedBodies.push(generated.payload.body)
    }
    view = await getGuidedSessionViewAction({ guidedSessionId: delivery.guidedSessionId, userId })

    if (step.id === 'correction') {
      await saveGuidedRevisionAction({
        guidedSessionId: delivery.guidedSessionId,
        userId,
        revisedOption: 'A',
        expectedVersion: view.sessionVersion,
      })
    } else {
      await continueGuidedStepAction({ guidedSessionId: delivery.guidedSessionId, userId, expectedVersion: view.sessionVersion })
    }
    view = await getGuidedSessionViewAction({ guidedSessionId: delivery.guidedSessionId, userId })
  }

  expect(view.position).toBe('completion')
  expect(view.completionMessage).toContain(expectedConfig.completionMessage)
  // The delivery step's summary IS the composed text feedback_shown stores (W04).
  expect(view.deliverySummary).toBe(composeFeedbackText(runDraftFromRow(getRunById(runId)!).feedback!))
  // All five steps were served, and not one of them touched a provider.
  expect(servedBodies).toHaveLength(5)
  expect(vi.mocked(resolveGuidedStepProvider)).not.toHaveBeenCalled()
})

it('a stale writer on the run-keyed walkthrough is rejected and the newer view stands (W08)', async () => {
  const { userId, sessionId, runId } = await seedRunThrough('B')
  const delivery = await deliverFeedbackForRun({ runId, userId, sessionId })
  if (delivery.kind !== 'walkthrough') throw new Error('expected the walkthrough branch')

  // One committed answer advances the row to version 2.
  await answerGuidedStepAction({
    guidedSessionId: delivery.guidedSessionId,
    userId,
    stepId: 'passage',
    expectedVersion: 1,
    choiceLabel: 'ready',
  })

  // A racing tab still holds version 1; its (valid) re-answer is rejected
  // with the typed stale-write error before anything is written.
  await expect(
    answerGuidedStepAction({
      guidedSessionId: delivery.guidedSessionId,
      userId,
      stepId: 'passage',
      expectedVersion: 1,
      choiceLabel: 'ready',
    }),
  ).rejects.toBeInstanceOf(GuidedStaleWriteError)

  // A fresh read returns the newer view — nothing was discarded or overwritten.
  const view = await getGuidedSessionViewAction({ guidedSessionId: delivery.guidedSessionId, userId })
  expect(view.sessionVersion).toBe(2)
  expect(view.state.steps.passage.selectedOption).toBe('ready')
})

it('the entry door refuses client-supplied timestamps before any write (W08)', async () => {
  const { userId, sessionId, runId } = await seedRunThrough('B')
  const sneaky = { runId, userId, sessionId, deliveredAt: '2026-12-05T00:00:00.000Z' }

  await expect(
    deliverFeedbackForRun(sneaky as { runId: string; userId: string; sessionId: string }),
  ).rejects.toThrow(/client-supplied timestamps/)

  // The door fires first: no delivery, no walkthrough session.
  expect(db.select().from(feedbackShown).where(eq(feedbackShown.runId, runId)).all()).toHaveLength(0)
  expect(db.select().from(guidedSessions).where(eq(guidedSessions.runId, runId)).all()).toHaveLength(0)
})
