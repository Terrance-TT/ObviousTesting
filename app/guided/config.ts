/**
 * The U04 walkthrough config (OD-13 S2) — the golden fixture and every piece
 * of scripted demo copy, scoped to this config alone (A14): a second, non-U04
 * item gets its own config and its own provider; none of this copy is in the
 * state machine, validators, or any other item's path.
 *
 * Content classes (brief §2): the passage/stem/options/key are versioned item
 * evidence served from seeded item B23 (seeds/boundary-items.json:427+) under
 * the brief's contract alias (D1) — stored verbatim, never rewritten. The
 * reflection, selection C, and provenance are demo student data supplied at
 * runtime (D3), clearly labeled as fixture. Hints, takeaways, and demo
 * feedback are fixed interface copy drawn from the brief's figures and
 * appendices; internal OP/ERR vocabulary never appears in any of it.
 */
import type { GuidedFeedbackStepPayload, GuidedStepId } from './types'
import type { GuidedWalkthroughConfig } from './walkthrough'

/** Stamped onto every guided session, step, feedback, and revision record (D4). */
export const GUIDED_POLICY_VERSION = 'U04-1.0'

/**
 * OD-14: stamped onto run-keyed walkthrough sessions — those derived from a
 * real analysis run rather than the U04 demo fixture. Distinct from the
 * demo's version so the two are never confused in the inspector or the
 * research record.
 */
export const GUIDED_RUN_KEYED_POLICY_VERSION = 'OD14-1.0'

/** The brief's contract id for the U04 demo item (D1) — an alias for stored item B23. */
export const U04_ITEM_ID = 'B23'
export const U04_ITEM_ALIAS = 'ORBIT-DEMO-CONCUSSION-01'
export const U04_ITEM_VERSION = '1'

/** Appendix A — the passage, verbatim (matches seeded item B23's stimulus). */
export const U04_PASSAGE =
  'Parents and coaches are increasingly discouraging children from participating in high-contact sports due to concerns about concussions and long-term brain health. Tackle football, for example, has experienced a steep decline in participation at the youth level. Yet data from the High School Reporting Information Online (RIO) surveillance system shows that girls’ soccer, though classified as a limited-contact sport, has a concussion rate of approximately 5 per 10,000 athlete-exposures—more than 70 percent of the rate observed in tackle football. This challenges the assumption that _______'

/** Appendix A — the stem, verbatim. */
export const U04_STEM = 'Which choice most logically completes the text?'

/** Appendix A — the answer choices, verbatim. */
export const U04_OPTIONS = [
  { label: 'A', text: 'high-contact sports are uniquely dangerous with respect to concussion risk.' },
  { label: 'B', text: 'concussion rates are higher in tackle football than in limited-contact sports.' },
  { label: 'C', text: 'limiting participation in high-contact sports negates the risk of concussion.' },
  { label: 'D', text: 'soccer poses a more significant threat to children’s brain health than tackle football does.' },
] as const

/** Appendix A — the key is A; the fixture student selected C, inferred from the reflection (D3). */
export const U04_CORRECT_ANSWER = 'A'
export const U04_SELECTED_ANSWER = 'C'

/** Appendix D — the student reflection, verbatim. */
export const U04_STUDENT_REFLECTION = [
  'Tackle Football = high contact sport, high concussion rate',
  '',
  'Girls soccer = low contact sport, BUT high concussion rate.',
  '',
  'This challenges the assumption that limiting participation in high contact sports negates the risk of concussions, because even in a low contact sport like girls soccer, there is still a high concussion rate',
].join('\n')

function payload(stepId: GuidedStepId, title: string, body: string, evidenceIds: string[], correctTarget: string | null): GuidedFeedbackStepPayload {
  return { id: stepId, title, body, evidence_ids: evidenceIds, allowed_actions: ['continue'], correct_target: correctTarget }
}

/**
 * The U04 golden-fixture walkthrough config. Demo feedback is the scripted
 * coaching the demo provider emits; the reflection and selection are runtime
 * demo data (D3), never seeded into attempts or reflections.
 */
export const U04_WALKTHROUGH_CONFIG: GuidedWalkthroughConfig = {
  policyVersion: GUIDED_POLICY_VERSION,
  item: {
    itemId: U04_ITEM_ID,
    itemAlias: U04_ITEM_ALIAS,
    passage: U04_PASSAGE,
    stem: U04_STEM,
    options: U04_OPTIONS,
    correctAnswer: U04_CORRECT_ANSWER,
  },
  steps: [
    {
      id: 'passage',
      title: 'Passage',
      prompt: 'So substantial concussion risk can occur outside high-contact sports. Do you agree?',
      hint: 'Over 70% is a large fraction, even though tackle football’s rate remains higher.',
      takeaway:
        'Girls’ soccer — a limited-contact sport — shows a concussion rate more than 70 percent of tackle football’s. Substantial risk is not confined to high-contact sports.',
      choices: [{ label: 'agree', text: 'I agree' }],
      acceptedAnswers: ['agree'],
      retryInstruction: null,
      emptySubmitInstruction: 'Choose "I agree" or ask for a hint to continue.',
      correctTarget: null,
    },
    {
      id: 'implication',
      title: 'Implication',
      prompt: 'Does the evidence show that high-contact sports are uniquely dangerous with respect to concussion risk?',
      hint:
        'The passage leaves tackle football’s rate higher than girls’ soccer’s. The question is whether the concerning risk belongs to high-contact sports alone.',
      takeaway:
        'The concerning risk is not exclusive to high-contact sports — girls’ soccer, a limited-contact sport, carries substantial risk.',
      choices: [
        { label: 'not-uniquely', text: 'No — not uniquely dangerous' },
        { label: 'uniquely', text: 'Yes — uniquely dangerous' },
      ],
      acceptedAnswers: ['not-uniquely'],
      retryInstruction:
        'Your comparison still holds — girls’ soccer’s rate is substantial. One focused clue: the evidence does not show football’s risk is low. Ask whether that risk is exclusive to high-contact sports.',
      emptySubmitInstruction: 'Choose "No — not uniquely dangerous" or "Yes — uniquely dangerous", or ask for a hint.',
      correctTarget: null,
    },
    {
      id: 'reflection',
      title: 'Reflection',
      prompt: 'Your reflection, with the part that holds: keep the insight and continue.',
      hint:
        'The supported part is your comparison: tackle football is high-contact with the higher rate, and girls’ soccer is limited-contact with a substantial rate. The source term is "limited-contact."',
      takeaway:
        'Your core comparison — substantial concussion risk in a limited-contact sport — is the sound part of your reflection. It stays with you.',
      choices: [],
      acceptedAnswers: [],
      retryInstruction: null,
      emptySubmitInstruction: 'Keep the insight and continue, or review an earlier step.',
      correctTarget: null,
    },
    {
      id: 'shift',
      title: 'Shift',
      prompt:
        'Your conclusion says limiting participation in high-contact sports negates the risk. Which claim does the passage actually test?',
      hint:
        '"Negates the risk" is a claim about what a participation policy does. Ask what the passage measures: relative concussion rates, or the effect of limiting participation?',
      takeaway:
        'The passage compares concussion rates across sport categories. It does not measure what limiting participation would do to risk.',
      choices: [
        { label: 'policy', text: 'What limiting participation in high-contact sports does to risk' },
        { label: 'relative-risk', text: 'How concussion rates compare across sport categories' },
      ],
      acceptedAnswers: ['policy'],
      retryInstruction:
        'Your soccer observation remains sound. But your conclusion moves to a participation-policy claim, and the passage does not test that policy. Try once more.',
      emptySubmitInstruction: 'Choose the claim the passage actually tests, or ask for a hint.',
      correctTarget: 'policy',
    },
    {
      id: 'correction',
      title: 'Correction',
      prompt: 'Review the corrected path, then save your revised answer.',
      hint: null,
      takeaway: null,
      choices: [],
      acceptedAnswers: [],
      retryInstruction: null,
      emptySubmitInstruction: 'Save your revised answer after review, or go back to an earlier step.',
      correctTarget: null,
    },
  ],
  reflection: {
    text: U04_STUDENT_REFLECTION,
    selectedOption: U04_SELECTED_ANSWER,
    provenance: 'inferred_from_reflection',
  },
  demoFeedback: {
    passage: payload(
      'passage',
      'Passage',
      'You agreed: substantial concussion risk can occur outside high-contact sports. Girls’ soccer — a limited-contact sport — shows a concussion rate more than 70 percent of tackle football’s.',
      ['passage'],
      null,
    ),
    implication: payload(
      'implication',
      'Implication',
      'The evidence challenges uniqueness. It does not show that football’s risk is low—only that the concerning risk is not exclusive to high-contact sports.',
      ['passage'],
      null,
    ),
    reflection: payload(
      'reflection',
      'Reflection',
      'Your core comparison is sound: girls’ soccer, a limited-contact sport, carries a substantial concussion rate. This validates your insight — it does not establish the original cause of your answer or any stable trait, and this one walkthrough is not a diagnosis.',
      ['passage', 'reflection'],
      null,
    ),
    shift: payload(
      'shift',
      'Shift',
      'The target shifts to a participation policy: your conclusion claims that limiting participation negates the risk. The passage compares relative concussion rates; it does not test that policy. That move is the repair point — your soccer comparison itself stays intact.',
      ['passage', 'reflection'],
      'policy',
    ),
    correction: payload(
      'correction',
      'Correction',
      'The corrected path: the evidence most directly challenges the assumption that high-contact sports are uniquely dangerous with respect to concussion risk — the best completion is A. Why not C? C claims that limiting participation eliminates concussion risk. The passage does not test that policy or establish that risk falls to zero.',
      ['passage'],
      null,
    ),
  },
  completionMessage:
    'Your revised answer is saved. A strategy to carry forward: before choosing an answer that changes the subject, check what the evidence actually measures — here, relative concussion rates, not the effect of a participation policy.',
  revisionConfirmationPrompt:
    'This saves your revised answer as a new response event. Your original answer and its provenance stay unchanged and visible. Save the revision?',
  restartConfirmationPrompt:
    'Start a new practice run? Your current responses and history are kept — nothing is deleted.',
}
