/**
 * Composes the full feedback text from a run's draft — once, at delivery.
 * Valid-reasoning acknowledgement comes before any correction, per the
 * workbook's TRACE_Feedback shape. Whatever this returns is stored verbatim
 * in feedback_shown; the student view renders the record, never a re-render.
 */
import type { FeedbackBreakdown, FeedbackDraft } from './types'

export function composeFeedbackText(feedback: FeedbackDraft): string {
  const sections = [
    `What your reasoning got right: ${feedback.acknowledgement}`,
    // OD-12 breakdown sits between the got-right and the repair; legacy drafts
    // without one render the old order unchanged.
    ...(feedback.breakdown ? breakdownSections(feedback.breakdown) : []),
    `What to repair: ${feedback.repair}`,
    `Carry this forward: ${feedback.transfer}`,
    '',
    'This feedback is provisional — it is a research interpretation, not a validated diagnosis.',
  ]
  return sections.join('\n\n')
}

/** The breakdown's lines; quotes render only when they verified against their source. */
function breakdownSections(breakdown: FeedbackBreakdown): string[] {
  return [
    `Where your reasoning started to break down: ${breakdown.location}`,
    `Why it fails: ${breakdown.why}`,
    ...(breakdown.reflectionQuote ? [`You wrote: “${breakdown.reflectionQuote}”`] : []),
    ...(breakdown.passageCitation ? [`The passage: “${breakdown.passageCitation}”`] : []),
  ]
}
