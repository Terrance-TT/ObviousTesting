/**
 * Verbatim feedback with the valid-reasoning acknowledgment before any
 * correction, per TRACE_Feedback's shape. The parent passes the exact text
 * from the feedback_shown record — the view renders the record, it never
 * recomposes it.
 */
import { ProvisionalBadge } from './ProvisionalBadge'

export function FeedbackCard({ text }: { text: string }) {
  return (
    <article className="rounded-lg border border-stone-200 bg-white p-6" data-testid="feedback-card">
      <header className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-medium">Feedback on your attempt</h2>
        <ProvisionalBadge />
      </header>
      <div className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-stone-800" data-testid="feedback-text">
        {text}
      </div>
    </article>
  )
}
