'use client'

import { useState } from 'react'
import type { FeedbackInput, FeedbackResult } from '@/lib/engine'

/** The four UI treatments from OD-20 spec §2. Rendering lands in D3. */
export const TREATMENTS = [
  'chat-bubble',
  'inline-note',
  'expandable-card',
  'passage-highlight',
] as const

export type TreatmentId = (typeof TREATMENTS)[number]

const TREATMENT_LABELS: Record<TreatmentId, string> = {
  'chat-bubble': 'Chat bubble',
  'inline-note': 'Inline note',
  'expandable-card': 'Expandable card',
  'passage-highlight': 'Passage highlight',
}

export interface ResultViewProps {
  input: FeedbackInput
  result: FeedbackResult
  onEdit: () => void
}

function optionFor(input: FeedbackInput, label: string) {
  return input.options.find((o) => o.label === label)
}

/**
 * The result state (OD-20 D2): the passage with the student's selected-answer
 * context, the generated feedback, and the treatment switcher. D3 replaces
 * the plain feedback panel with the four keyed treatments; the switcher and
 * its state are already the single source of truth they will render from.
 */
export default function ResultView({ input, result, onEdit }: ResultViewProps) {
  const [treatment, setTreatment] = useState<TreatmentId>('chat-bubble')

  const selected = optionFor(input, input.selectedLabel)
  const correct = optionFor(input, input.correctLabel)

  return (
    <div className="space-y-8" data-testid="result-view">
      <section className="rounded-lg border border-ink/10 bg-white p-6">
        <h2 className="text-xs font-medium uppercase tracking-wide text-ink/60">Passage</h2>
        <p className="mt-3 leading-relaxed" data-testid="result-passage">
          {input.passage}
        </p>
        <dl className="mt-4 space-y-1 border-t border-ink/10 pt-4 text-sm" data-testid="selected-answer-context">
          <div className="flex gap-2">
            <dt className="shrink-0 font-medium">Student selected:</dt>
            <dd data-testid="selected-option">
              {input.selectedLabel} — {selected ? selected.text : 'unknown option'}
            </dd>
          </div>
          <div className="flex gap-2">
            <dt className="shrink-0 font-medium">Correct answer:</dt>
            <dd data-testid="correct-option">
              {input.correctLabel} — {correct ? correct.text : 'unknown option'}
            </dd>
          </div>
        </dl>
      </section>

      <section aria-label="Feedback treatment">
        <div
          className="flex flex-wrap gap-1 rounded-lg border border-ink/10 bg-white p-1"
          role="tablist"
          aria-label="Feedback treatment"
          data-testid="treatment-switcher"
        >
          {TREATMENTS.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={treatment === id}
              className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                treatment === id ? 'bg-accent text-white' : 'text-ink/70 hover:bg-ink/5'
              }`}
              data-testid={`treatment-tab-${id}`}
              onClick={() => setTreatment(id)}
            >
              {TREATMENT_LABELS[id]}
            </button>
          ))}
        </div>

        <div
          className="mt-4 rounded-lg border border-ink/10 bg-white p-6"
          data-testid={`treatment-panel-${treatment}`}
        >
          <p className="text-xs font-medium uppercase tracking-wide text-accent" data-testid="feedback-move">
            {result.move}
            {result.fallback ? ' · general guidance' : ''}
          </p>
          <p className="mt-3 leading-relaxed" data-testid="feedback-output">
            {result.feedback}
          </p>
        </div>
      </section>

      <button
        type="button"
        className="rounded-md border border-ink/20 px-4 py-2 text-sm font-medium text-ink hover:bg-ink/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        data-testid="edit-button"
        onClick={onEdit}
      >
        ← Edit question
      </button>
    </div>
  )
}
