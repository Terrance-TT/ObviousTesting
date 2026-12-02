/**
 * Composes the full feedback text from a run's draft — once, at delivery.
 * Valid-reasoning acknowledgement comes before any correction, per the
 * workbook's TRACE_Feedback shape. Whatever this returns is stored verbatim
 * in feedback_shown; the student view renders the record, never a re-render.
 */
import type { FeedbackDraft } from './types'

export function composeFeedbackText(feedback: FeedbackDraft): string {
  return [
    `What your reasoning got right: ${feedback.acknowledgement}`,
    `What to repair: ${feedback.repair}`,
    `Carry this forward: ${feedback.transfer}`,
    '',
    'This feedback is provisional — it is a research interpretation, not a validated diagnosis.',
  ].join('\n\n')
}
