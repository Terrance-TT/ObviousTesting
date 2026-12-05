/**
 * OD-14 W03: the run → walkthrough derivation is pure, total, and deterministic.
 * The config is never stored — these tests pin exactly what a stored run
 * derives into, for every branch the entry action can meet: full breakdown,
 * null breakdown (skip), null verified quotes (step renders without them),
 * and a failed run (unreachable by design).
 */
import { describe, expect, it } from 'vitest'
import { deriveRunWalkthroughConfig, guidedModeForRun } from '../app/guided/derive/deriveConfig'
import { GUIDED_RUN_KEYED_POLICY_VERSION } from '../app/guided/config'
import type { RunDraftView } from '../app/loop/queries'
import type { FeedbackDraft } from '../app/analysis/types'

const ITEM = {
  itemId: 'B01',
  itemAlias: 'B01',
  passage: 'The passage text with a decisive sentence.',
  stem: 'Which choice most logically completes the text?',
  options: [
    { label: 'A', text: 'first option' },
    { label: 'B', text: 'second option' },
    { label: 'C', text: 'third option' },
  ],
  correctAnswer: 'A',
}

const REFLECTION_TEXT = 'I picked C because the passage mentions soccer.'
const SELECTED = 'C'

function feedbackWith(breakdown: FeedbackDraft['breakdown']): FeedbackDraft {
  return {
    acknowledgement: 'Your soccer–football comparison read the evidence closely.',
    repair: 'The corrected path: the evidence challenges the uniqueness assumption, so A.',
    transfer: 'Before changing the subject, check what the evidence actually measures.',
    breakdown,
  }
}

function runView(overrides: Partial<RunDraftView> = {}): RunDraftView {
  return {
    status: 'complete',
    modelId: 'kimi-k2.6',
    promptVersion: 'kimi-1.1.0',
    evidenceSpans: [],
    steps: [],
    hypotheses: [],
    observedErr: null,
    feedback: feedbackWith({
      location: 'Your conclusion moved from comparing rates to a participation-policy claim.',
      why: 'The passage measures relative concussion rates; it does not test what limiting participation would do.',
      reflectionQuote: 'the passage mentions soccer',
      passageCitation: 'The passage text',
    }),
    scopeLimit: 'This analysis covers only the one reflection.',
    error: null,
    ...overrides,
  }
}

function derive(run: RunDraftView) {
  return deriveRunWalkthroughConfig({ run, item: ITEM, reflectionText: REFLECTION_TEXT, selectedOption: SELECTED })
}

describe('deriveRunWalkthroughConfig — full breakdown', () => {
  const config = derive(runView())!

  it('derives a full config stamped with the OD14 policy version and the real item', () => {
    expect(config.policyVersion).toBe(GUIDED_RUN_KEYED_POLICY_VERSION)
    expect(config.item).toEqual(ITEM)
    expect(config.reflection).toEqual({
      text: REFLECTION_TEXT,
      selectedOption: SELECTED,
      provenance: 'inferred_from_reflection',
    })
  })

  it('maps the acknowledgement onto the implication step, in the analysis’s own words', () => {
    const implication = config.steps.find((step) => step.id === 'implication')!
    expect(implication.prompt).toContain('Your soccer–football comparison read the evidence closely.')
    expect(config.demoFeedback.implication.body).toContain('Your soccer–football comparison read the evidence closely.')
  })

  it('maps the verified quotes onto the reflection step, beside each other', () => {
    const reflection = config.steps.find((step) => step.id === 'reflection')!
    expect(reflection.prompt).toContain('You wrote: “the passage mentions soccer”')
    expect(reflection.prompt).toContain('The passage: “The passage text”')
  })

  it('maps location and why onto the shift step — the one graded step', () => {
    const shift = config.steps.find((step) => step.id === 'shift')!
    expect(shift.correctTarget).toBe('divergence')
    expect(shift.choices.find((choice) => choice.label === 'divergence')?.text).toBe(
      'Your conclusion moved from comparing rates to a participation-policy claim.',
    )
    expect(shift.retryInstruction).toContain('What remains sound: Your soccer–football comparison read the evidence closely.')
    expect(shift.retryInstruction).toContain('One focused clue: The passage measures relative concussion rates')
  })

  it('maps the repair onto the correction step as the corrected path', () => {
    const correction = config.steps.find((step) => step.id === 'correction')!
    expect(config.demoFeedback.correction.body).toBe('The corrected path: the evidence challenges the uniqueness assumption, so A.')
    expect(correction.correctTarget).toBeNull()
  })

  it('composes the completion from transfer plus the scope limit', () => {
    expect(config.completionMessage).toContain('Before changing the subject, check what the evidence actually measures.')
    expect(config.completionMessage).toContain('This analysis covers only the one reflection.')
  })

  it('is deterministic — the same run derives a deep-equal config, twice', () => {
    expect(derive(runView())).toEqual(config)
  })
})

describe('deriveRunWalkthroughConfig — skip and degenerate branches', () => {
  it('returns null for a complete run without a breakdown (walkthrough skipped, nothing to coach)', () => {
    expect(derive(runView({ feedback: feedbackWith(null) }))).toBeNull()
  })

  it('returns null for a legacy draft whose breakdown key is absent', () => {
    const legacy = runView()
    legacy.feedback = { ...feedbackWith(null), breakdown: undefined }
    expect(derive(legacy)).toBeNull()
  })

  it('returns null for a failed run — unreachable by design, honest null', () => {
    expect(
      derive(runView({ status: 'failed', feedback: null, error: 'adapter timeout' })),
    ).toBeNull()
  })

  it('renders the reflection step without the quote lines when neither quote verified', () => {
    const breakdown = runView().feedback!.breakdown!
    const config = derive(
      runView({ feedback: feedbackWith({ ...breakdown, reflectionQuote: null, passageCitation: null }) }),
    )!
    const reflection = config.steps.find((step) => step.id === 'reflection')!
    expect(reflection.prompt).not.toContain('You wrote:')
    expect(reflection.prompt).not.toContain('The passage:')
    expect(reflection.prompt).toContain('Keep the part of your reasoning that held')
    // Skip is not offered when there is no takeaway to reveal.
    expect(reflection.takeaway).toBeNull()
    // The templated reflection payload cites only the reflection source.
    expect(config.demoFeedback.reflection.evidence_ids).toEqual(['reflection'])
  })

  it('renders one quote line when only one quote verified', () => {
    const breakdown = runView().feedback!.breakdown!
    const config = derive(
      runView({ feedback: feedbackWith({ ...breakdown, passageCitation: null }) }),
    )!
    const reflection = config.steps.find((step) => step.id === 'reflection')!
    expect(reflection.prompt).toContain('You wrote: “the passage mentions soccer”')
    expect(reflection.prompt).not.toContain('The passage:')
  })

  it('omits the scope-limit line when the run stated none', () => {
    const config = derive(runView({ scopeLimit: null }))!
    expect(config.completionMessage).not.toContain('This analysis covers')
    expect(config.completionMessage).toContain('Before changing the subject')
  })
})

describe('guidedModeForRun — the mode follows the run (Decision 3)', () => {
  it('stamps demo for a run the fixture adapter produced', () => {
    expect(guidedModeForRun({ modelId: 'fixture-deterministic-v1' })).toBe('demo')
  })

  it('stamps live for a run a live adapter produced', () => {
    expect(guidedModeForRun({ modelId: 'kimi-k2.6' })).toBe('live')
  })
})
