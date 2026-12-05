/**
 * U04 guided walkthrough unit tests (OD-13 S2) — DOM-free, like the
 * autoRunRetry precedent. Covers the named gates: A01 (config matches the
 * appendices and seeded item B23), A03 (hints never mark wrong or advance),
 * A08 (validator + EvidenceRegistry reject paths), A14 (fixture copy scoped
 * to the U04 config alone), plus the state-machine transitions.
 */
import { describe, expect, it } from 'vitest'
import seedItems from '../seeds/boundary-items.json'
import {
  GUIDED_POLICY_VERSION,
  U04_CORRECT_ANSWER,
  U04_ITEM_ALIAS,
  U04_ITEM_ID,
  U04_ITEM_VERSION,
  U04_OPTIONS,
  U04_PASSAGE,
  U04_SELECTED_ANSWER,
  U04_STEM,
  U04_STUDENT_REFLECTION,
  U04_WALKTHROUGH_CONFIG,
} from '../app/guided/config'
import { GUIDED_STEP_IDS } from '../app/guided/types'
import type { GuidedFeedbackStepPayload, GuidedStepId } from '../app/guided/types'
import { EvidenceRegistry, GuidedValidationError, parseGenerationRequest, parseGeneratedStepPayloadJson, validateStepPayload } from '../app/guided/validators'
import { GuidedWalkthrough, evidenceSourcesFor } from '../app/guided/walkthrough'
import type { GuidedWalkthroughConfig } from '../app/guided/walkthrough'

const seededB23 = seedItems.items.find((item) => item.itemId === 'B23')
expect(seededB23).toBeDefined()

/** A fresh machine on the U04 config, started on the passage step. */
function u04Machine(): GuidedWalkthrough {
  const machine = new GuidedWalkthrough(U04_WALKTHROUGH_CONFIG)
  machine.start()
  return machine
}

/** The demo provider: emits the config's scripted payload for the step. */
function demoPayloadFor(machine: GuidedWalkthrough, stepId: GuidedStepId): GuidedFeedbackStepPayload {
  const scripted = machine.getConfig().demoFeedback[stepId]
  if (!scripted) {
    throw new Error(`No scripted demo feedback for step "${stepId}"`)
  }
  return scripted
}

/** Drives the machine forward onto the given step via answers and demo feedback. */
function driveTo(machine: GuidedWalkthrough, target: GuidedStepId): void {
  while (machine.getState().position !== target) {
    const position = machine.getState().position
    if (position === 'completion' || position === 'correction') {
      return
    }
    if (position === 'reflection') {
      machine.continue()
      continue
    }
    const step = machine.getConfig().steps.find((entry) => entry.id === position)
    machine.answer(step?.acceptedAnswers[0] ?? '')
    machine.deliverFeedback(position, demoPayloadFor(machine, position))
    machine.continue()
  }
}

describe('A01 · golden fixture matches the appendices and seeded item B23', () => {
  it('serves seeded item B23 verbatim under the brief alias (D1)', () => {
    expect(U04_ITEM_ID).toBe('B23')
    expect(U04_ITEM_ALIAS).toBe('ORBIT-DEMO-CONCUSSION-01')
    expect(U04_ITEM_VERSION).toBe('1')
    expect(U04_PASSAGE).toBe(seededB23?.stimulus)
    expect(U04_STEM).toBe(seededB23?.stem)
    expect(U04_OPTIONS.map((option) => option.text)).toEqual(seededB23?.options)
    expect(U04_CORRECT_ANSWER).toBe(seededB23?.key)
    expect(seededB23?.rightsStatus).toBe('user-provided')
  })

  it('carries the exact Appendix A passage, stem, options, and key', () => {
    expect(U04_PASSAGE).toContain('approximately 5 per 10,000 athlete-exposures—more than 70 percent of the rate observed in tackle football')
    expect(U04_PASSAGE).toContain('girls’ soccer, though classified as a limited-contact sport')
    expect(U04_PASSAGE.endsWith('This challenges the assumption that _______')).toBe(true)
    expect(U04_STEM).toBe('Which choice most logically completes the text?')
    expect(U04_OPTIONS[0]).toEqual({ label: 'A', text: 'high-contact sports are uniquely dangerous with respect to concussion risk.' })
    expect(U04_OPTIONS[2]).toEqual({ label: 'C', text: 'limiting participation in high-contact sports negates the risk of concussion.' })
    expect(U04_CORRECT_ANSWER).toBe('A')
  })

  it('carries the Appendix D reflection verbatim, with selection C inferred from it (D3)', () => {
    expect(U04_STUDENT_REFLECTION).toContain('Tackle Football = high contact sport, high concussion rate')
    expect(U04_STUDENT_REFLECTION).toContain('Girls soccer = low contact sport, BUT high concussion rate.')
    expect(U04_STUDENT_REFLECTION).toContain(
      'This challenges the assumption that limiting participation in high contact sports negates the risk of concussions, because even in a low contact sport like girls soccer, there is still a high concussion rate',
    )
    expect(U04_SELECTED_ANSWER).toBe('C')
    expect(U04_WALKTHROUGH_CONFIG.reflection.provenance).toBe('inferred_from_reflection')
  })

  it('stamps policy version U04-1.0 (D4) and targets policy at the shift step', () => {
    expect(GUIDED_POLICY_VERSION).toBe('U04-1.0')
    expect(U04_WALKTHROUGH_CONFIG.policyVersion).toBe('U04-1.0')
    const shift = U04_WALKTHROUGH_CONFIG.steps.find((step) => step.id === 'shift')
    expect(shift?.correctTarget).toBe('policy')
    for (const step of U04_WALKTHROUGH_CONFIG.steps) {
      if (step.id !== 'shift') {
        expect(step.correctTarget).toBeNull()
      }
    }
    expect(U04_WALKTHROUGH_CONFIG.demoFeedback.shift.correct_target).toBe('policy')
  })

  it('carries the brief’s exact hint and success copy', () => {
    const passage = U04_WALKTHROUGH_CONFIG.steps.find((step) => step.id === 'passage')
    expect(passage?.prompt).toBe('So substantial concussion risk can occur outside high-contact sports. Do you agree?')
    expect(passage?.hint).toBe('Over 70% is a large fraction, even though tackle football’s rate remains higher.')
    expect(U04_WALKTHROUGH_CONFIG.demoFeedback.implication.body).toBe(
      'The evidence challenges uniqueness. It does not show that football’s risk is low—only that the concerning risk is not exclusive to high-contact sports.',
    )
    expect(U04_WALKTHROUGH_CONFIG.demoFeedback.correction.body).toContain(
      'C claims that limiting participation eliminates concussion risk. The passage does not test that policy or establish that risk falls to zero.',
    )
  })

  it('defines the five steps in walkthrough order plus completion, with internally valid demo payloads', () => {
    expect(U04_WALKTHROUGH_CONFIG.steps.map((step) => step.id)).toEqual([...GUIDED_STEP_IDS])
    const registry = new EvidenceRegistry(evidenceSourcesFor(U04_WALKTHROUGH_CONFIG))
    for (const stepId of GUIDED_STEP_IDS) {
      const scripted = U04_WALKTHROUGH_CONFIG.demoFeedback[stepId]
      expect(scripted, `demo feedback for ${stepId}`).toBeDefined()
      expect(validateStepPayload(scripted)).toEqual(scripted)
      registry.validatePayloadReferences(scripted)
    }
  })
})

describe('A03 · Not sure reveals a concrete hint, never marks wrong, never auto-advances', () => {
  const hintedSteps: GuidedStepId[] = U04_WALKTHROUGH_CONFIG.steps.filter((step) => step.hint).map((step) => step.id)

  it('every applicable step has a concrete, non-empty hint', () => {
    // Passage, implication, reflection, and shift all offer one; correction does not.
    expect(hintedSteps).toEqual(['passage', 'implication', 'reflection', 'shift'])
    for (const stepId of hintedSteps) {
      const hint = U04_WALKTHROUGH_CONFIG.steps.find((step) => step.id === stepId)?.hint
      expect(hint?.length ?? 0).toBeGreaterThan(30)
    }
  })

  it.each(hintedSteps)('not sure on "%s" reveals the hint without advancing or penalizing', (stepId) => {
    const machine = u04Machine()
    driveTo(machine, stepId)
    const before = machine.getState()

    machine.notSure()
    const after = machine.getState()

    expect(after.steps[stepId].hintServed).toBe(true)
    expect(after.position).toBe(stepId) // never auto-advances
    expect(after.steps[stepId].attempts).toBe(before.steps[stepId].attempts) // not an attempt
    // The status enum itself has no failure state — a hint never marks the
    // step wrong and nothing locks; the student still answers, skips, or retries.
    expect(after.steps[stepId].status).toBe(before.steps[stepId].status)
    expect(after.announcement).toBeTruthy()
  })

  it('a hint does not complete the step — the student still answers or skips', () => {
    const machine = u04Machine()
    machine.notSure()
    expect(machine.getState().position).toBe('passage')
    expect(() => machine.continue()).toThrow(/not ready to continue/)
  })

  it('a step without a hint rejects "Not sure" instead of pretending', () => {
    const machine = u04Machine()
    driveTo(machine, 'correction')
    expect(() => machine.notSure()).toThrow(/offers no hint/)
  })
})

describe('A08 · validators and EvidenceRegistry reject malformed generated content', () => {
  it('malformed JSON becomes a typed error, never a raw SyntaxError', () => {
    expect(() => parseGeneratedStepPayloadJson('{"id": "passage", broken')).toThrow(GuidedValidationError)
    expect(() => parseGeneratedStepPayloadJson('not json at all')).toThrow(/not valid JSON/)
  })

  it('rejects invented step ids, missing fields, and wrong shapes', () => {
    expect(() => validateStepPayload({ id: 'diagnosis', title: 'X', body: 'Y', evidence_ids: [], allowed_actions: [], correct_target: null }))
      .toThrow(/payload\.id/)
    expect(() => validateStepPayload({ id: 'passage', title: '', body: 'Y', evidence_ids: [], allowed_actions: [], correct_target: null }))
      .toThrow(/payload\.title/)
    expect(() => validateStepPayload({ id: 'passage', title: 'X', body: 'Y', evidence_ids: 'passage', allowed_actions: [], correct_target: null }))
      .toThrow(/evidence_ids/)
    expect(() => validateStepPayload('a string')).toThrow(GuidedValidationError)
  })

  it('the registry rejects invented evidence ids and mismatched quotes, and accepts verified ones', () => {
    const registry = new EvidenceRegistry(evidenceSourcesFor(U04_WALKTHROUGH_CONFIG))
    expect(() => registry.requireEvidence('option:Z')).toThrow(/Unknown evidence id/)
    expect(() => registry.requireEvidence('vibes')).toThrow(/Unknown evidence id/)
    expect(() => registry.verifyQuote('soccer causes roughly nine in ten concussions', 'passage')).toThrow(/does not verify/)
    expect(() => registry.verifyQuote('passes causality test', 'passage')).toThrow(/does not verify/)
    // Case and whitespace differences still verify.
    expect(registry.verifyQuote('  GIRLS’ SOCCER, though classified', 'passage')).toBeTruthy()
    expect(registry.verifyQuote('high contact sport, high\nconcussion rate', 'reflection')).toBeTruthy()
  })

  it('deliverFeedback rejects an unresolvable evidence reference and stores nothing', () => {
    const machine = u04Machine()
    machine.answer('agree')
    const bad = { ...demoPayloadFor(machine, 'passage'), evidence_ids: ['vibes'] }
    expect(() => machine.deliverFeedback('passage', bad)).toThrow(/Unknown evidence id/)
    expect(machine.getState().feedback.passage).toBeUndefined()
  })

  it('deliverFeedback rejects a payload for the wrong step and a fabricated id', () => {
    const machine = u04Machine()
    machine.answer('agree')
    expect(() => machine.deliverFeedback('shift', demoPayloadFor(machine, 'passage'))).toThrow(/arrived while on/)
    expect(() => machine.deliverFeedback('passage', { ...demoPayloadFor(machine, 'passage'), id: 'correction' })).toThrow(/does not match step/)
  })

  it('the generation request validator rejects invalid option keys and client timestamps', () => {
    const request = {
      schema_version: '1.0',
      item_id: U04_ITEM_ALIAS,
      item_version: U04_ITEM_VERSION,
      attempt_id: 'a1',
      passageText: U04_PASSAGE,
      stem: U04_STEM,
      options: U04_OPTIONS.map((option) => ({ ...option })),
      correctAnswer: U04_CORRECT_ANSWER,
      selectedAnswer: U04_SELECTED_ANSWER,
      selectionProvenance: 'inferred_from_reflection',
      studentReflection: U04_STUDENT_REFLECTION,
      reflectionProvenance: 'original',
      policy_version: GUIDED_POLICY_VERSION,
    }
    expect(parseGenerationRequest(request).selectedAnswer).toBe('C')
    expect(() => parseGenerationRequest({ ...request, selectedAnswer: 'E' })).toThrow(/selectedAnswer/)
    expect(() => parseGenerationRequest({ ...request, correctAnswer: 'a' })).toThrow(/correctAnswer/)
    expect(() => parseGenerationRequest({ ...request, answerExposureAt: '2026-12-04T00:00:00Z' })).toThrow(/client-supplied timestamps/)
    expect(() => parseGenerationRequest({ ...request, selectionProvenance: 'guessed' })).toThrow(/selectionProvenance/)
    expect(() => parseGenerationRequest({ ...request, options: [] })).toThrow(/options/)
  })
})

describe('state machine transitions', () => {
  it('happy path: answer → feedback → continue through all five steps → confirmed revision → completion', () => {
    const machine = u04Machine()
    machine.answer('agree')
    expect(machine.getState().position).toBe('passage') // never auto-advances
    machine.deliverFeedback('passage', demoPayloadFor(machine, 'passage'))
    machine.continue()

    machine.answer('not-uniquely')
    machine.deliverFeedback('implication', demoPayloadFor(machine, 'implication'))
    machine.continue()

    machine.continue() // reflection: keep the insight and continue

    machine.answer('relative-risk')
    expect(machine.getState().instruction).toBeTruthy() // focused clue, retry allowed
    machine.answer('policy')
    machine.deliverFeedback('shift', demoPayloadFor(machine, 'shift'))
    machine.continue()

    expect(() => machine.continue()).toThrow(/revision flow/) // correction ends through the revision
    machine.requestRevision()
    expect(machine.getState().awaitingRevisionConfirmation).toBe(true)
    machine.confirmRevision()
    const final = machine.getState()
    expect(final.position).toBe('completion')
    expect(final.revisionSaved).toBe(true)
    expect(final.visited).toEqual([...GUIDED_STEP_IDS])
  })

  it('continue is blocked until the step’s feedback has been delivered', () => {
    const machine = u04Machine()
    machine.answer('agree')
    expect(() => machine.continue()).toThrow(/feedback has not been delivered/)
  })

  it('a wrong answer permits retry and never creates a failure state', () => {
    const machine = u04Machine()
    driveTo(machine, 'implication')
    machine.answer('uniquely') // wrong
    const state = machine.getState()
    expect(state.position).toBe('implication') // never auto-advances
    expect(state.steps.implication.status).toBe('active')
    expect(state.steps.implication.attempts).toBe(1)
    expect(state.instruction).toBe(U04_WALKTHROUGH_CONFIG.steps.find((step) => step.id === 'implication')?.retryInstruction)
    machine.answer('not-uniquely') // retry
    expect(machine.getState().steps.implication.status).toBe('answered')
    expect(machine.getState().steps.implication.attempts).toBe(2)
    expect(machine.getState().instruction).toBeNull()
  })

  it('empty submit shows an inline instruction and does not advance (A04)', () => {
    const machine = u04Machine()
    machine.submitEmpty()
    const state = machine.getState()
    expect(state.instruction).toBeTruthy()
    expect(state.position).toBe('passage')
  })

  it('skip reveals the takeaway and waits; skip history survives revisiting and answering (A05)', () => {
    const machine = u04Machine()
    machine.skip()
    expect(machine.getState().steps.passage.status).toBe('skipped')
    expect(machine.getState().skipped).toEqual(['passage'])
    expect(() => machine.skip()).not.toThrow() // skip idempotent in history
    expect(machine.getState().skipped).toEqual(['passage'])

    machine.continue()
    machine.back('passage')
    // History distinct from current status: the step can be answered now.
    machine.answer('agree')
    machine.deliverFeedback('passage', demoPayloadFor(machine, 'passage'))
    const state = machine.getState()
    expect(state.steps.passage.status).toBe('answered')
    expect(state.skipped).toEqual(['passage']) // history remains
  })

  it('back retains answers and feedback; changing an earlier answer stales dependent feedback', () => {
    const machine = u04Machine()
    machine.answer('agree')
    machine.deliverFeedback('passage', demoPayloadFor(machine, 'passage'))
    machine.continue()
    machine.answer('not-uniquely')
    machine.deliverFeedback('implication', demoPayloadFor(machine, 'implication'))
    machine.continue()

    machine.back('implication')
    const revisited = machine.getState()
    expect(revisited.position).toBe('implication')
    expect(revisited.steps.implication.selectedOption).toBe('not-uniquely') // answer retained
    expect(revisited.feedback.implication).toBeDefined() // feedback retained
    machine.continue() // unchanged answer continues straight away

    machine.back('implication')
    machine.answer('uniquely') // changed answer
    const changed = machine.getState()
    expect(changed.contentVersion).toBe(2)
    expect(changed.staleFeedback).toEqual(['implication'])
    expect(changed.feedback.implication).toBeDefined() // retained but marked stale
  })

  it('restart requires nothing destructive: fresh state, no history deleted upstream', () => {
    const machine = u04Machine()
    machine.answer('agree')
    machine.deliverFeedback('passage', demoPayloadFor(machine, 'passage'))
    const priorState = machine.getState()

    expect(machine.restartConfirmationPrompt()).toContain('new practice run')
    const fresh = machine.confirmedRestart()
    expect(fresh.position).toBe('passage')
    expect(fresh.visited).toEqual(['passage'])
    expect(fresh.revisionSaved).toBe(false)
    expect(priorState.feedback.passage).toBeDefined() // the caller records the prior run; nothing overwritten here
  })

  it('a saved revision seals the flow — no going back, no re-revision', () => {
    const machine = u04Machine()
    driveTo(machine, 'correction')
    machine.requestRevision()
    machine.confirmRevision()
    expect(() => machine.back('passage')).toThrow(/revision is saved/)
    expect(() => machine.requestRevision()).toThrow(/already saved/)
  })

  it('guards reject out-of-order actions', () => {
    const machine = u04Machine()
    expect(() => machine.answer('not-uniquely')).toThrow(/not a choice on step/)
    expect(() => machine.confirmRevision()).toThrow(/must be requested/)
    expect(() => machine.skip()).not.toThrow()
    machine.answer('agree')
    machine.deliverFeedback('passage', demoPayloadFor(machine, 'passage'))
    machine.continue()
    expect(() => machine.back('shift')).toThrow(/not behind the current step|has not been visited/)
    expect(() => machine.back('reflection')).toThrow(/has not been visited/)
  })
})

describe('A14 · fixture copy is scoped to the U04 config alone', () => {
  const OTHER_PASSAGE =
    'Some plants release chemicals into the soil that slow the growth of nearby rivals. Scientists observing an invaded plot found that seedlings of the invasive species grew faster when soil fungi were absent, suggesting the chemicals work by suppressing the fungi that native seedlings depend on. This supports the hypothesis that _______'

  /** The second item's own steps — rebuilt with generic copy, never U04's. */
  const OTHER_STEPS = U04_WALKTHROUGH_CONFIG.steps.map((step) => ({
    id: step.id,
    title: `Practice ${step.id}`,
    prompt:
      step.id === 'reflection'
        ? 'Your reflection, with the part that holds: keep the insight and continue.'
        : 'Which claim does the passage actually establish?',
    hint: step.hint === null ? null : 'Reread the sentence the passage ends with — the claim it points to is the completion.',
    takeaway: step.takeaway === null ? null : 'The passage establishes only what its own data shows; keep claims within that scope.',
    choices:
      step.choices.length === 0
        ? []
        : [
            { label: 'tested-claim', text: 'The claim the passage establishes' },
            { label: 'untested-claim', text: 'A claim the passage does not establish' },
          ],
    acceptedAnswers: step.acceptedAnswers.length === 0 ? [] : ['tested-claim'],
    retryInstruction: step.retryInstruction === null ? null : 'Focus on the passage’s final sentence and what it directly supports.',
    emptySubmitInstruction: 'Choose a claim, or ask for a hint.',
    correctTarget: null,
  }))

  const OTHER_CONFIG: GuidedWalkthroughConfig = {
    policyVersion: 'U04-1.0',
    item: {
      itemId: 'B24',
      itemAlias: 'OTHER-PRACTICE-02',
      passage: OTHER_PASSAGE,
      stem: 'Which choice most logically completes the text?',
      options: [
        { label: 'A', text: 'native seedlings cannot grow in the absence of soil fungi.' },
        { label: 'B', text: 'the invasive species outcompetes native seedlings for sunlight.' },
        { label: 'C', text: 'the invasive species’ growth advantage comes from suppressing rivals’ soil fungi.' },
        { label: 'D', text: 'soil fungi slow the growth of the invasive species itself.' },
      ],
      correctAnswer: 'C',
    },
    steps: OTHER_STEPS,
    reflection: {
      text: 'Invasive plants grow faster than native ones. Maybe the soil is different in invaded areas.',
      selectedOption: 'B',
      provenance: 'inferred_from_reflection',
    },
    // A generic, evidence-grounded provider — NOT scripted U04 copy.
    demoFeedback: Object.fromEntries(
      GUIDED_STEP_IDS.map((stepId) => [
        stepId,
        {
          id: stepId,
          title: 'Practice',
          body: `Work from the passage you just read: ${OTHER_PASSAGE.slice(0, 60)}… Check each choice against that evidence.`,
          evidence_ids: ['passage'],
          allowed_actions: ['continue'],
          correct_target: null,
        },
      ]),
    ) as Readonly<Record<GuidedStepId, GuidedFeedbackStepPayload>>,
    completionMessage: 'Practice run complete. Strategy: check each choice against the passage’s own evidence.',
    revisionConfirmationPrompt: 'Save your revised answer as a new response event?',
    restartConfirmationPrompt: 'Start a new practice run? Nothing is deleted.',
  }

  it('the second item’s walkthrough contains no U04 copy, no hardcoded A, no soccer, no policy target', () => {
    const machine = new GuidedWalkthrough(OTHER_CONFIG)
    machine.start()

    // Drive the second item's full flow — the machine answers with the second
    // config's own labels, proving nothing is hardcoded to the U04 choices.
    driveTo(machine, 'correction')
    machine.requestRevision()
    machine.confirmRevision()
    expect(machine.getState().position).toBe('completion')

    // Everything the student can see in the second item's flow:
    const visible = JSON.stringify({ state: machine.getState(), config: OTHER_CONFIG })
    expect(visible).not.toContain('soccer')
    expect(visible).not.toContain('uniquely dangerous')
    expect(visible).not.toContain('negates the risk')
    expect(visible).not.toContain('ORBIT-DEMO-CONCUSSION-01')

    // The correct answer is the second item's own key, not a hardcoded A;
    // no step hands out the U04 policy target.
    expect(OTHER_CONFIG.item.correctAnswer).toBe('C')
    expect(U04_CORRECT_ANSWER).not.toBe(OTHER_CONFIG.item.correctAnswer)
    for (const payload of Object.values(OTHER_CONFIG.demoFeedback)) {
      expect(payload.correct_target).toBeNull()
    }
    for (const step of OTHER_CONFIG.steps) {
      expect(step.correctTarget).toBeNull()
    }
  })

  it('the U04 config is where the fixture copy lives — and the machine holds none of it', () => {
    expect(JSON.stringify(U04_WALKTHROUGH_CONFIG)).toContain('soccer')
    // A machine on the other config serves only that config's content.
    const otherMachine = new GuidedWalkthrough(OTHER_CONFIG)
    expect(otherMachine.getConfig().item.itemId).toBe('B24')
    expect(otherMachine.takeawayFor('passage')).not.toContain('soccer')
    expect(otherMachine.getConfig().steps[0]?.prompt).not.toContain('concussion')
  })
})

