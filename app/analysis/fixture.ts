/**
 * Deterministic fixture adapter: pre-computed run drafts keyed to how the
 * student answered. Exists so the whole loop builds, tests, and demos without
 * an API key — the live provider later slots in behind AnalysisAdapter.
 *
 * Determinism contract: same input, same draft, every time. The seed pair
 * exercises both branches of the probe gate — a correct pick leaves one live
 * hypothesis (no probe), a wrong pick leaves two live hypotheses with
 * different next actions (probe shows).
 *
 * The observed ERR comes from this adapter's own deterministic option→ERR
 * mapping (the release carries no option→ERR mapping of its own — OD-6 D1).
 */
import type { AnalysisAdapter, AnalyzeInput, RunDraft, ObservedErrDraft, FeedbackBreakdown, ProbeJudgmentInput, ProbeJudgmentResult } from './types'

const MODEL_ID = 'fixture-deterministic-v1'
const PROMPT_VERSION = 'fixture-1.1.0'
/** Exported for OD-14: a run's modelId distinguishes the fixture adapter's
 * analysis from a live one — the run-keyed walkthrough's mode follows it. */
export const FIXTURE_MODEL_ID = MODEL_ID
/** The probe judgment has its own version constant — bumping it is a human act, like PROMPT_VERSION.
 * OD-9 added the hedge-cue rule below, changing the judgment the fixture computes. */
export const FIXTURE_PROBE_JUDGMENT_VERSION = 'fixture-probe-1.1.1'

/** Next actions for the two live-hypothesis case — deliberately different, to gate the probe. */
const RELATION_PROBE_ACTION = 'Run the relation probe to separate the two readings before any practice.'
const RECALL_CHECK_ACTION = 'Rerun an immediate recall check before any practice.'
const PROCEED_ACTION = 'Proceed to the matched fresh item.'

export class FixtureAnalysisAdapter implements AnalysisAdapter {
  async analyze(input: AnalyzeInput): Promise<RunDraft> {
    const causeIds = input.release.ontology.causes.map((c) => c.id)

    if (input.isCorrect) {
      return completeDraft(input, {
        live: [causeId(causeIds, 0, 'CAUSE-TRANSIENT-EXECUTION-SLIP')],
        eliminated: [...causeIds],
        liveNextAction: PROCEED_ACTION,
        acknowledgedReasoning: 'Your reasoning matched the item’s key distinction before the correction.',
        repair: 'Nothing to repair here — your reading of the two positions was sound.',
        transfer: 'On the fresh item, watch for the same voice-versus-stance distinction.',
        // A correct pick has no divergence point to name — the section skips in compose.
        breakdown: null,
        observedErr: null,
      })
    }

    // Wrong pick: keep two competing explanations open (the workbook's Q8 shape),
    // eliminate the rest, and let the differing next actions gate a probe.
    const first = causeId(causeIds, 0, 'CAUSE-UNSTABLE-DIRECTION-MODEL')
    const second = causeId(causeIds, 1, 'CAUSE-TRANSIENT-EXECUTION-SLIP')
    return completeDraft(input, {
      live: [first, second],
      eliminated: [...causeIds],
      liveNextAction: RELATION_PROBE_ACTION,
      secondLiveNextAction: RECALL_CHECK_ACTION,
      acknowledgedReasoning:
        'Part of your reasoning was valid: you tracked who claimed what, even though the choice came out wrong.',
      repair: 'Re-read the stimulus and mark which speaker’s claim the wrong option actually describes.',
      transfer: 'On the fresh item, separate what each speaker accepts from what they attribute it to.',
      breakdown: {
        location: 'Your reasoning diverged when you took the second speaker’s agreement as unconditional.',
        why: 'The keyed answer turns on what the second speaker attributes the benefit to, which the option you chose does not carry.',
      },
      observedErr: fixtureObservedErr(input),
    })
  }

  async judgeProbeSupport(input: ProbeJudgmentInput): Promise<ProbeJudgmentResult> {
    return fixtureProbeJudgment(input)
  }
}

/** Generic words excluded from the judgment's keyword rule — every cause id carries "CAUSE". */
const GENERIC_WORDS = new Set(['cause', 'with', 'that', 'this', 'when', 'what'])

/**
 * Hedge cues (OD-9): markers that the response speculates or retreats into
 * uncertainty rather than committing. Mirrors the live prompt's HEDGE RULE.
 */
const HEDGE_CUES = [
  'i think', "i don't think", 'i guess', 'i suppose', 'i feel like',
  'probably', 'maybe', 'perhaps', 'possibly', 'may have', 'might have',
  'not sure', 'not certain', "don't remember", 'do not remember',
  "don't know", 'do not know',
]

/**
 * Committed-reasoning cues (OD-9): markers of owned, definite reasoning.
 * Students hedge inside genuine reasoning too, so a committed cue anywhere in
 * the response defeats the hedge rule — the rule only rejects responses that
 * are hedge plus vocabulary with no commitment anywhere. Naming a targeted
 * cause by its literal id also counts as commitment: identifying the exact
 * hypothesis is an explicit act, not topical vocabulary.
 */
const COMMITTED_REASONING_CUES = [
  'i know', 'i had', 'i realized', 'i actually', 'i clearly', 'i figured', 'i assumed',
  'i mixed up', 'i confused', 'i flipped', 'i picked', 'i selected',
  'i went with', 'i skipped', 'i never', 'it keeps happening', 'every time',
  'what happened was', 'my mistake', 'i sat with',
]

/**
 * Negated-aside markers (fixture-probe-1.1.1): a targeted keyword immediately
 * preceded by one of these describes an absence inside reasoning whose claimed
 * mechanism is something else ("…the rise itself was the demonstration — no
 * comparison entered my answer"), not a committed self-attribution of that
 * mistake. Mirrors the live prompt's MECHANISM-MATCH RULE. Deliberately
 * narrow: "I never made the comparison" — a committed self-report of the
 * mistake — is not an aside and still counts as support.
 */
const NEGATED_ASIDE_MARKERS = ['no ', 'not part of', 'absent from']

/** True when the keyword occurrence at keywordIndex sits in a negated aside
 * rather than a committed mention of the mistake. */
function isNegatedAside(text: string, keywordIndex: number): boolean {
  const window = text.slice(Math.max(0, keywordIndex - 12), keywordIndex)
  return NEGATED_ASIDE_MARKERS.some((marker) => window.includes(marker))
}

/** True when at least one occurrence of the keyword lies outside a negated aside. */
function hasCommittedOccurrence(text: string, keyword: string): boolean {
  let index = text.indexOf(keyword)
  while (index !== -1) {
    if (!isNegatedAside(text, index)) return true
    index = text.indexOf(keyword, index + 1)
  }
  return false
}

/**
 * The fixture's probe judgment: a designed deterministic rule, the judgment
 * analogue of the run-level branch on correctness. A response that names one
 * of the targeted explanations — by its cause id or a distinctive word from
 * its student-facing label — supports that cause (the competing targeted
 * cause then reads as eliminated in aggregation); anything else, including an
 * empty response, stays unresolved. Same input, same judgment, every time.
 *
 * OD-9 hedge-cue rule: when the response carries a hedge cue and no
 * committed-reasoning cue, it stays unresolved even if it matches a targeted
 * cause's vocabulary — topical keyword matching inside a hedge is not
 * support. Without this rule the fixture is itself a known-hedged
 * false-support generator (OD8-20 in the OD-8 fixture run).
 *
 * fixture-probe-1.1.1 negated-aside rule: a targeted keyword that appears
 * only inside a negated aside (an absence note inside reasoning whose
 * committed mechanism is a different, non-targeted cause — the OD9-29 shape)
 * does not count as support; the response stays unresolved.
 */
export function fixtureProbeJudgment(input: ProbeJudgmentInput): ProbeJudgmentResult {
  const text = input.verbatimResponse.trim().toLowerCase()
  if (text === '') {
    return null
  }
  const hedged = HEDGE_CUES.some((cue) => text.includes(cue))
  const namesTargetId = input.targetHypotheses.some((t) => text.includes(t.causeId.toLowerCase()))
  const committed = namesTargetId || COMMITTED_REASONING_CUES.some((cue) => text.includes(cue))
  if (hedged && !committed) {
    return null
  }
  for (const target of input.targetHypotheses) {
    if (judgmentKeywords(target).some((keyword) => hasCommittedOccurrence(text, keyword))) {
      return target.causeId
    }
  }
  return null
}

/** Distinctive words of a targeted cause: its student-facing label and cause id, lowercased. */
function judgmentKeywords(target: { causeId: string; label: string }): string[] {
  return `${target.causeId} ${target.label}`
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 4 && !GENERIC_WORDS.has(word))
}

interface DraftOptions {
  live: string[]
  eliminated: string[]
  liveNextAction: string
  secondLiveNextAction?: string
  acknowledgedReasoning: string
  repair: string
  transfer: string
  /** Prose only — completeDraft fills the quotes from input, so they verify by construction. */
  breakdown: { location: string; why: string } | null
  observedErr: ObservedErrDraft | null
}

/** The fixture's own option→ERR mapping: one deterministic mismatch type per wrong pick. */
const OPTION_TO_ERR: Record<string, string> = {
  B: 'ERR-TONE-MISMATCH',
  C: 'ERR-SPAN-LEAK',
  D: 'ERR-TARGET-SHIFT',
  E: 'ERR-DIRECTION-REVERSAL',
}

/**
 * Deterministic ERR observation for a wrong pick. The mapped id is validated
 * against the release's ERR codebook — the release is the version authority,
 * so a mapped id the release does not carry falls back to the codebook's
 * first entry rather than emitting an id the release never had.
 */
function fixtureObservedErr(input: AnalyzeInput): ObservedErrDraft | null {
  const errs = input.release.ontology.errs
  if (errs.length === 0) {
    return null
  }
  const mapped: string = input.selected in OPTION_TO_ERR ? OPTION_TO_ERR[input.selected]! : errs[0]!.id
  const errId = errs.some((e) => e.id === mapped) ? mapped : errs[0]!.id
  return { errId, evidenceSpanIds: ['span-1'] }
}

function causeId(causeIds: string[], index: number, fallback: string): string {
  return causeIds[index] ?? fallback
}

function completeDraft(input: AnalyzeInput, options: DraftOptions): RunDraft {
  const spanId = 'span-1'
  const quote = firstSentence(input.reflectionText)
  const evidenceSpans = [
    {
      id: spanId,
      quote,
      basis: 'Student’s stated reason, quoted verbatim from the reflection.',
    },
  ]
  const liveSet = new Set(options.live)
  return {
    status: 'complete',
    modelId: MODEL_ID,
    promptVersion: PROMPT_VERSION,
    evidenceSpans,
    steps: [
      { stepId: 'step-1', description: 'Read the reflection and quote the stated reason.', evidenceSpanIds: [spanId] },
      { stepId: 'step-2', description: `Map the selected option (${input.selected}) onto the item's error taxonomy.`, evidenceSpanIds: [spanId] },
      { stepId: 'step-3', description: 'Evaluate cause hypotheses from the release ontology against the evidence.', evidenceSpanIds: [spanId] },
    ],
    hypotheses: options.eliminated.map((causeId) => ({
      causeId,
      status: liveSet.has(causeId) ? ('live' as const) : ('eliminated' as const),
      evidenceSpanIds: [spanId],
      decisionIfSupported:
        causeId === options.live[0]
          ? options.liveNextAction
          : causeId === options.live[1]
            ? (options.secondLiveNextAction ?? options.liveNextAction)
            : 'No action — hypothesis not supported by the evidence.',
    })),
    observedErr: options.observedErr,
    feedback: {
      acknowledgement: options.acknowledgedReasoning,
      repair: options.repair,
      transfer: options.transfer,
      breakdown: fixtureBreakdown(input, options.breakdown),
    },
    scopeLimit: 'Fixture run: pre-computed for seed items, not model-generated.',
    error: null,
  }
}

function firstSentence(text: string): string {
  const sentenceEnd = text.search(/[.!?](\s|$)/)
  return sentenceEnd === -1 ? text : text.slice(0, sentenceEnd + 1)
}

/** OD-12: the fixture's deterministic breakdown. Both quotes come verbatim from
 * their sources by construction (first-sentence patterns), so fixture output
 * always passes quote verification — the reference case for a verified breakdown. */
function fixtureBreakdown(input: AnalyzeInput, prose: { location: string; why: string } | null): FeedbackBreakdown | null {
  if (!prose) {
    return null
  }
  return {
    ...prose,
    reflectionQuote: firstSentence(input.reflectionText),
    passageCitation: firstCitableSpan(input.item.stimulus),
  }
}

/** The passage's opening span: the first sentence, extended past any abbreviation-period
 * fragment ("Dr.") so the citation cites something a reader can actually weigh. */
function firstCitableSpan(text: string): string {
  let end = sentenceEnd(text, 0)
  while (end !== -1 && text.slice(0, end).trim().length < 20) {
    end = sentenceEnd(text, end)
  }
  return end === -1 ? text : text.slice(0, end)
}

/** Index just past the next sentence-ending period at or after `from`, or -1. */
function sentenceEnd(text: string, from: number): number {
  const match = text.slice(from).search(/[.!?](\s|$)/)
  return match === -1 ? -1 : from + match + 1
}
