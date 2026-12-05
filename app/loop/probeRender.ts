/**
 * Deterministic probe rendering. The stored probe's text comes from a
 * PROBE_Templates release entry, slot-filled by fixed rules — the model (and
 * any other component) never rewrites probe text. This module is the single
 * place those rules live, so the rule can be tested and cannot drift into
 * paraphrase.
 *
 * Slot conventions (provisional for the MVP, deliberately deterministic):
 *   - Option slots ([selected option], [selected option phrase]) take the
 *     text of the option the student picked.
 *   - Student-reported slots ([student-reported statement N], [student
 *     premise], [student conclusion], [student-mentioned proposition],
 *     [exact student span]) take the first evidence span's quote — the run's
 *     own verbatim quotation of the reflection — or, when there are several
 *     statements, the reflection's sentences in order.
 *   - Passage slots ([exact term], [exact neutral span], [neutral locator])
 *     take the item's first stimulus sentence, quoted; the item is the only
 *     passage context the loop has at probe time.
 */
import type { ProbeTemplate } from '../../src/export/types'
import type { RunDraft } from '../analysis/types'

/** Everything the slot filler may draw on, all of it already captured data. */
export interface ProbeSlotContext {
  itemStimulus: string
  selectedOptionText: string
  /** Verbatim quotes the run grounded its steps in (from the reflection). */
  evidenceQuotes: string[]
}

/** Which template the gate shows, by the mode the run's next actions name. */
const MODE_KEYWORDS: Array<{ keyword: string; mode: ProbeTemplate['mode'] }> = [
  { keyword: 'recall', mode: 'recall_first' },
  { keyword: 'relation', mode: 'relation' },
  { keyword: 'warrant', mode: 'warrant' },
  { keyword: 'retrospective', mode: 'retrospective_then_current' },
  { keyword: 'mapping', mode: 'mapping' },
  { keyword: 'clarif', mode: 'clarify' },
  { keyword: 'task', mode: 'task' },
]

/**
 * Picks the probe template the run's live hypotheses call for. The next
 * actions name the probe type ("run the relation probe…"); when none names a
 * mode, the first retrospective_then_current template is the neutral default.
 */
export function selectProbeTemplate(
  run: Pick<RunDraft, 'hypotheses'>,
  probeTemplates: ProbeTemplate[],
): ProbeTemplate | null {
  if (probeTemplates.length === 0) {
    return null
  }
  // The run's first live hypothesis that names a mode decides: the primary
  // explanation drives the probe, not whichever mode ranks highest globally.
  const actions = run.hypotheses.filter((h) => h.status === 'live').map((h) => h.decisionIfSupported)
  for (const action of actions) {
    for (const { keyword, mode } of MODE_KEYWORDS) {
      if (action.toLowerCase().includes(keyword)) {
        const match = probeTemplates.find((t) => t.mode === mode)
        if (match) {
          return match
        }
      }
    }
  }
  return probeTemplates.find((t) => t.mode === 'retrospective_then_current') ?? null
}

/** A single [slot] occurrence: `[` + lowercase slot name + `]`. */
const SLOT_PATTERN = /\[([a-z0-9][a-z0-9 -]*)\]/g

/**
 * Fills a template's slots from the captured context. Unknown slot names are
 * an error, not an empty string — a silent blank would read as captured data.
 */
export function fillSlots(template: string, context: ProbeSlotContext): string {
  const reflectionSentences = splitSentences(context.evidenceQuotes.join(' '))
  return template.replace(SLOT_PATTERN, (whole, slotName: string): string => {
    const slot = slotName.trim()
    if (slot.startsWith('selected option')) {
      return context.selectedOptionText
    }
    if (slot === 'neutral locator' || slot === 'exact term' || slot === 'exact neutral span') {
      return `“${firstSentence(context.itemStimulus)}”`
    }
    if (slot.startsWith('student-reported statement')) {
      const index = Number(slot.split('statement ')[1] ?? '1') - 1
      const sentence = reflectionSentences[index] ?? reflectionSentences[0]
      if (!sentence) {
        throw new Error(`Probe slot [${slot}] has no reflection sentence to fill it`)
      }
      return `“${sentence}”`
    }
    if (slot === 'student premise' || slot === 'student conclusion' || slot === 'student-mentioned proposition' || slot === 'exact student span') {
      const quote = context.evidenceQuotes[0]
      if (!quote) {
        throw new Error(`Probe slot [${slot}] has no evidence quote to fill it`)
      }
      return slot === 'student conclusion' ? `“${context.selectedOptionText}”` : `“${quote}”`
    }
    throw new Error(`Unknown probe slot [${whole}] — add a deterministic fill rule or fix the template`)
  })
}

/** Convenience: the exact question the student will be asked and it must be stored verbatim. */
export function renderProbeQuestion(template: ProbeTemplate, context: ProbeSlotContext): string {
  return fillSlots(template.primaryTemplate, context)
}

/** Titles and abbreviations whose dot is not a sentence end ("Dr. Lee …"). */
const ABBREVIATIONS = /\b(Dr|Mr|Mrs|Ms|Prof|St|Jr|Sr|vs|etc|e\.g|i\.e)\./g
const DOT_MASK = '\u0001'

function maskAbbreviationDots(text: string): string {
  return text.replace(ABBREVIATIONS, (_, abbr: string) => abbr.replace(/\./g, '') + DOT_MASK)
}

function unmaskDots(text: string): string {
  return text.replaceAll(DOT_MASK, '.')
}

function firstSentence(text: string): string {
  const masked = maskAbbreviationDots(text)
  const end = masked.search(/[.!?](\s|$)/)
  return end === -1 ? text.trim() : unmaskDots(masked.slice(0, end + 1)).trim()
}

function splitSentences(text: string): string[] {
  return maskAbbreviationDots(text)
    .split(/(?<=[.!?])\s+/)
    .map((s) => unmaskDots(s).trim())
    .filter(Boolean)
}
