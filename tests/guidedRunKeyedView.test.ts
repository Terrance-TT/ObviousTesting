/**
 * OD-14 S3 — the run-keyed walkthrough UI renders from the DERIVED config:
 *  - the walkthrough screen's view carries the run link, so a run-keyed
 *    session is visibly the analysis's walkthrough ("From your reflection
 *    analysis"), never the demo's scripted label (W09);
 *  - the item, prompt, and reflection at each step come from the derived
 *    config — the stored item, the real selection, the real reflection;
 *  - the reflection step renders the student's own reflection read-only;
 *  - completion's loop path forward is the continue CTA to /feedback/{runId};
 *  - demo sessions render exactly as today (W09).
 *
 * The component renders statically with the REAL action-layer view (built
 * through the loop and the guided machinery against a fresh store) — only
 * Next's runtime seams (router, client action wrappers) are stubbed, because
 * a static render never invokes them.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  redirect: (url: string) => {
    throw new Error(`redirect: ${url}`)
  },
  notFound: () => {
    throw new Error('404')
  },
}))
// Client action wrappers are never invoked in a static render — the component
// only renders the persisted view the real actions return.
vi.mock('../app/guided/loopActions', () => ({
  answerGuidedStep: () => {},
  backGuidedStep: () => {},
  continueGuidedStep: () => {},
  generateGuidedFeedback: () => {},
  notSureGuidedStep: () => {},
  restartGuidedSession: () => {},
  saveGuidedRevision: () => {},
  skipGuidedStep: () => {},
}))

import { createDb } from '../app/db/client'
import { pinClock } from '../app/db/clock'
import { getRelease, loadItemsIntoStore } from '../app/db/items'
import { startAttempt, answerAttempt } from '../app/actions/attempts'
import { submitReflection } from '../app/actions/reflections'
import { runAnalysis } from '../app/actions/runs'
import { FixtureAnalysisAdapter } from '../app/analysis/fixture'
import { deliverFeedbackForRun } from '../app/loop/feedbackEntry'
import {
  answerGuidedStepAction,
  continueGuidedStepAction,
  generateGuidedFeedbackAction,
  getGuidedSessionViewAction,
  saveGuidedRevisionAction,
  startGuidedSessionAction,
  type GuidedSessionView,
} from '../app/guided/actions'
import { GuidedRun } from '../app/guided/GuidedRun'
import { GUIDED_POLICY_VERSION, GUIDED_RUN_KEYED_POLICY_VERSION } from '../app/guided/config'
import { freshStore, seedStudent } from './helpers'
import type { Database } from 'better-sqlite3'

let sqlite: Database
let restoreClock: () => void

afterEach(() => {
  restoreClock?.()
  sqlite?.close()
})

beforeEach(() => {
  const opened = createDb(freshStore())
  sqlite = opened.sqlite
  let t = 0
  restoreClock = pinClock(() => new Date(Date.UTC(2026, 11, 5, 12, 0, t++)))
  loadItemsIntoStore(getRelease())
})

/** Seeds the loop through a complete fixture run. Wrong pick → breakdown. */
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

function renderView(view: GuidedSessionView): string {
  return renderToStaticMarkup(
    createElement(GuidedRun, {
      initialView: view,
      itemProvenance: { itemVersion: '1.1.0', rightsStatus: 'research-original', rightsStatusVerbatim: 'v' },
    }),
  )
}

/** Drives a run-keyed walkthrough from entry to `target`, one mutation at a
 * time with the persisted view re-read between calls — the same re-read the
 * client's every render performs, and the only honest way to keep the CAS
 * versions current. */
async function driveRunKeyedTo(target: GuidedSessionView['position']) {
  const { userId, sessionId, runId } = await seedRunThrough('B')
  const delivery = await deliverFeedbackForRun({ runId, userId, sessionId })
  if (delivery.kind !== 'walkthrough') throw new Error('expected the walkthrough branch')
  const guidedSessionId = delivery.guidedSessionId

  const latest = () => getGuidedSessionViewAction({ guidedSessionId, userId })
  let view = await latest()
  for (let guard = 0; guard < 30; guard += 1) {
    if (view.position === target) return { userId, runId, guidedSessionId, view }
    const version = view.sessionVersion
    switch (view.position) {
      case 'passage':
        await answerGuidedStepAction({ guidedSessionId, userId, stepId: 'passage', expectedVersion: version, choiceLabel: 'ready' })
        await generateGuidedFeedbackAction({ guidedSessionId, userId, stepId: 'passage' })
        await continueGuidedStepAction({ guidedSessionId, userId, expectedVersion: (await latest()).sessionVersion })
        break
      case 'implication':
      case 'reflection':
        await generateGuidedFeedbackAction({ guidedSessionId, userId, stepId: view.position })
        await continueGuidedStepAction({ guidedSessionId, userId, expectedVersion: (await latest()).sessionVersion })
        break
      case 'shift':
        await answerGuidedStepAction({ guidedSessionId, userId, stepId: 'shift', expectedVersion: version, choiceLabel: 'divergence' })
        await generateGuidedFeedbackAction({ guidedSessionId, userId, stepId: 'shift' })
        await continueGuidedStepAction({ guidedSessionId, userId, expectedVersion: (await latest()).sessionVersion })
        break
      case 'correction':
        await generateGuidedFeedbackAction({ guidedSessionId, userId, stepId: 'correction' })
        await saveGuidedRevisionAction({ guidedSessionId, userId, revisedOption: view.item.correctAnswer, expectedVersion: (await latest()).sessionVersion })
        break
      default:
        throw new Error(`no driver for position ${view.position}`)
    }
    view = await latest()
  }
  throw new Error(`walkthrough never reached ${target}`)
}

describe('run-keyed walkthrough rendering (OD-14 S3)', () => {
  it('the view carries the run link and the OD14 policy version (W07)', async () => {
    const { userId, runId, view } = await driveRunKeyedTo('passage')
    expect(view.guidedSessionId).toBeTruthy()
    expect(view.runId).toBe(runId)
    expect(view.policyVersion).toBe(GUIDED_RUN_KEYED_POLICY_VERSION)
    expect(view.mode).toBe('demo') // the fixture run's provenance — not a student choice
    expect(view.studentReflection.source).toBe('student')
    expect(userId).toBeTruthy()
  })

  it('renders the derived passage step: stored item content, real selection, no demo label', async () => {
    const { view } = await driveRunKeyedTo('passage')
    // The item content is the stored item the run analyzed — read from the
    // store the same way the derivation does.
    const chain = view.item
    expect(chain.itemId).toBe('B01')

    const markup = renderView(view)
    expect(markup).toContain('From your reflection analysis')
    expect(markup).not.toContain('Demo (scripted)')
    expect(markup).not.toContain('data-testid="demo-reflection"')
    expect(markup).toContain('Step 1: Passage')
    expect(markup).toContain('You selected B')
    // The walkthrough content is the run's own item stimulus.
    expect(markup).toContain(chain.passage.slice(0, 40))
  })

  it('renders the reflection step read-only with the student’s real reflection', async () => {
    const { view } = await driveRunKeyedTo('reflection')
    const markup = renderView(view)
    expect(markup).toContain('data-testid="run-reflection"')
    expect(markup).toContain('Your reflection')
    expect(markup).toContain('I picked B because Patel accepts the benefit.')
    // Nothing to type at this step — the reflection already happened.
    expect(markup).not.toContain('data-testid="reflection-textarea"')
    expect(markup).not.toContain('Demo reflection')
  })

  it('completion continues to the run’s feedback gate (Decision 1)', async () => {
    const { runId, view } = await driveRunKeyedTo('completion')
    expect(view.position).toBe('completion')
    expect(view.revision).not.toBeNull()

    const markup = renderView(view)
    expect(markup).toContain(`href="/feedback/${runId}"`)
    expect(markup).toContain('data-testid="continue-to-feedback"')
    expect(markup).toContain('Continue to feedback')
    // A run-keyed restart redoes THIS walkthrough — the demo's standalone
    // "Start a new practice run" label stays demo-only (W09).
    expect(markup).toContain('Redo this walkthrough')
    expect(markup).not.toContain('Start a new practice run')
    // The derived completion message carries the transfer + scope limit.
    expect(markup).toContain(view.completionMessage ?? 'MISSING')
  })
})

describe('demo walkthrough rendering is unchanged (W09)', () => {
  it('renders the demo label and no run link or continue CTA', async () => {
    // B23 ships in the loaded release, so a demo session starts directly.
    const { userId, sessionId } = await seedStudent('Grace')
    const started = await startGuidedSessionAction({ userId, sessionId, mode: 'demo' })
    const view = await getGuidedSessionViewAction({ guidedSessionId: started.guidedSessionId, userId })

    expect(view.runId).toBeNull()
    expect(view.policyVersion).toBe(GUIDED_POLICY_VERSION)

    const markup = renderView(view)
    expect(markup).toContain('Demo (scripted)')
    expect(markup).not.toContain('From your reflection analysis')
    expect(markup).not.toContain('continue-to-feedback')
  })
})
