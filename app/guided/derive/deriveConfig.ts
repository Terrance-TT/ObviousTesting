/**
 * OD-14: deterministic derivation of a run-keyed walkthrough config from one
 * stored analysis run. Pure and total — no database, no clock, and above all
 * no provider call anywhere in this module (W02 is a property of this file):
 * every step's copy is composed from the run's own fields, the stored item,
 * and the real reflection. The derived config is never stored; it is
 * re-derived from the immutable run on every render, so reproducibility
 * follows from run immutability and no new generated-prose column exists.
 *
 * Returns null when the walkthrough is skipped: a run without feedback
 * (failed — unreachable by design, the entry action never routes here) or
 * without a breakdown (nothing broke; there is no coaching to fabricate —
 * the loop sends the student straight to the feedback screen instead).
 */
import { GUIDED_RUN_KEYED_POLICY_VERSION } from '../config'
import type { GuidedFeedbackStepPayload, GuidedMode, GuidedStepId } from '../types'
import type { GuidedItemContent, GuidedStepDefinition, GuidedWalkthroughConfig } from '../walkthrough'
import { FIXTURE_MODEL_ID } from '../../analysis/fixture'
import { optionLetters, parseOptions } from '../../db/items'
import type { ItemRow } from '../../db/schema'
import type { RunDraftView } from '../../loop/queries'

/**
 * The stored item row as read-only walkthrough content — options as the
 * release carried them, lettered A, B, C…; the item's own id as alias (a
 * run-keyed session has no contract alias to stamp).
 */
export function itemContentFromRow(item: ItemRow): GuidedItemContent {
  const optionTexts = parseOptions(item)
  return {
    itemId: item.itemId,
    itemAlias: item.itemId,
    passage: item.stimulus,
    stem: item.stem,
    options: optionLetters(optionTexts).map((label, index) => ({ label, text: optionTexts[index] ?? '' })),
    correctAnswer: item.answerKey,
  }
}

export interface DeriveRunWalkthroughInput {
  run: RunDraftView
  /** The stored item the run's reflection's attempt answered — read-only content. */
  item: GuidedItemContent
  /** The student's own reflection text, verbatim. */
  reflectionText: string
  /** The option the student actually selected on the attempt. */
  selectedOption: string
}

function stepPayload(id: GuidedStepId, title: string, body: string, evidenceIds: string[], correctTarget: string | null): GuidedFeedbackStepPayload {
  return { id, title, body, evidence_ids: evidenceIds, allowed_actions: ['continue'], correct_target: correctTarget }
}

function quoted(text: string): string {
  return `“${text}”`
}

/**
 * Decision 3: the mode follows the run, not a student choice. A run the
 * fixture adapter produced walks through as a demo-stamped session; a live
 * run stamps live. There is no generation behind either — the mode column
 * records provenance only. No-fallback stays intact: a live analysis that
 * failed is a failed run, so there is no run and no walkthrough at all.
 */
export function guidedModeForRun(run: Pick<RunDraftView, 'modelId'>): GuidedMode {
  return run.modelId === FIXTURE_MODEL_ID ? 'demo' : 'live'
}

/**
 * The pure run → config derivation (W03): deterministic, covered by unit
 * tests, and side-effect free. Every field of every step comes from the
 * stored run, the item, or the reflection.
 */
export function deriveRunWalkthroughConfig(input: DeriveRunWalkthroughInput): GuidedWalkthroughConfig | null {
  const { run, item, reflectionText, selectedOption } = input
  const feedback = run.feedback
  // `breakdown` is optional on legacy drafts written before OD-12.
  const breakdown = feedback?.breakdown ?? null
  if (run.status !== 'complete' || !feedback || !breakdown) {
    // Failed runs are unreachable by design (no run, no walkthrough); a
    // complete run without a breakdown skips the walkthrough entirely.
    return null
  }

  // Verified quotes render only when the run stored them — a stored non-null
  // quote is already substring-verified at adapter parse time; null renders
  // the step without it (same rule composeFeedbackText applies).
  const quoteLines = [
    ...(breakdown.reflectionQuote ? [`You wrote: ${quoted(breakdown.reflectionQuote)}`] : []),
    ...(breakdown.passageCitation ? [`The passage: ${quoted(breakdown.passageCitation)}`] : []),
  ]
  const soundPart = `What your reasoning got right: ${feedback.acknowledgement}`

  const steps: readonly GuidedStepDefinition[] = [
    {
      id: 'passage',
      title: 'Passage',
      prompt: `You selected ${selectedOption}. Re-read the passage and the answer you gave, and keep both in view.`,
      hint: null,
      takeaway: `You selected ${selectedOption} on this question. The walkthrough looks at how your reasoning held up.`,
      choices: [{ label: 'ready', text: 'I have the question and my answer in view' }],
      acceptedAnswers: ['ready'],
      retryInstruction: null,
      emptySubmitInstruction: 'Choose "I have the question and my answer in view" to continue.',
      correctTarget: null,
    },
    {
      // Step 2 carries the analysis's acknowledgement — the part that held,
      // in the analysis's own words.
      id: 'implication',
      title: 'Implication',
      prompt: `${soundPart} Keep that insight and continue.`,
      hint: null,
      takeaway: feedback.acknowledgement,
      choices: [],
      acceptedAnswers: [],
      retryInstruction: null,
      emptySubmitInstruction: 'Keep the insight and continue, or review an earlier step.',
      correctTarget: null,
    },
    {
      // Step 3 puts the student's own verified quote beside the passage line.
      // With neither quote verified the step renders without them.
      id: 'reflection',
      title: 'Reflection',
      prompt: quoteLines.length > 0 ? `${quoteLines.join(' ')} Keep the part that held and continue.` : 'Keep the part of your reasoning that held and continue.',
      hint: null,
      takeaway: quoteLines.length > 0 ? `${quoteLines.join(' ')} This is the part that held.` : null,
      choices: [],
      acceptedAnswers: [],
      retryInstruction: null,
      emptySubmitInstruction: 'Keep the insight and continue, or review an earlier step.',
      correctTarget: null,
    },
    {
      // Step 4 is the one graded step: its target is the analysis's located
      // breakdown. Retry shows what remains sound plus one focused clue.
      id: 'shift',
      title: 'Shift',
      prompt: 'Where did your reasoning start to break down? Choose the step the analysis located.',
      hint: `One focused clue: ${breakdown.why}`,
      takeaway: `Where it broke down: ${breakdown.location} Why it fails: ${breakdown.why}`,
      choices: [
        { label: 'divergence', text: breakdown.location },
        { label: 'held', text: 'Where my reasoning stayed sound' },
      ],
      acceptedAnswers: ['divergence'],
      retryInstruction: `What remains sound: ${feedback.acknowledgement} One focused clue: ${breakdown.why}`,
      emptySubmitInstruction: 'Choose where the reasoning started to break down, or ask for a hint.',
      correctTarget: 'divergence',
    },
    {
      // The code-side merge of repair_prompt/corrected_path is kept: repair
      // IS the corrected path, presented here as the correction.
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
  ]

  return {
    policyVersion: GUIDED_RUN_KEYED_POLICY_VERSION,
    item,
    steps,
    reflection: {
      // The real student data this time, not a fixture: the provenance label
      // becomes literal — the original answer is inferred from the reflection.
      text: reflectionText,
      selectedOption,
      provenance: 'inferred_from_reflection',
    },
    // Templated per-step coaching, composed from the run's own fields — the
    // same payload shape the demo path generates live (A08 validation applies
    // to it unchanged).
    demoFeedback: {
      passage: stepPayload('passage', 'Passage', `You selected ${selectedOption}. The walkthrough looks at how your reasoning held up — your work is preserved throughout.`, ['passage'], null),
      implication: stepPayload('implication', 'Implication', soundPart, ['reflection'], null),
      reflection: stepPayload(
        'reflection',
        'Reflection',
        quoteLines.length > 0 ? `${quoteLines.join(' ')} This is the part that held.` : soundPart,
        quoteLines.length > 0 ? ['reflection', 'passage'] : ['reflection'],
        null,
      ),
      shift: stepPayload('shift', 'Shift', `Where it broke down: ${breakdown.location} Why it fails: ${breakdown.why}`, ['passage', 'reflection'], 'divergence'),
      // The correction payload carries the repair — the concrete corrected path.
      correction: stepPayload('correction', 'Correction', feedback.repair, ['passage'], null),
    },
    // Transferable strategy plus the honest scope-limit line, when the run
    // stated one.
    completionMessage: `Your revised answer is saved. A strategy to carry forward: ${feedback.transfer}${run.scopeLimit ? ` ${run.scopeLimit}` : ''}`,
    revisionConfirmationPrompt: 'This saves your revised answer as a new response event. Your original answer and its provenance stay unchanged and visible. Save the revision?',
    restartConfirmationPrompt: 'Start a new practice run? Your current responses and history are kept — nothing is deleted.',
  }
}
