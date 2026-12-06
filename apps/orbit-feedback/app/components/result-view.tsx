'use client'

import { useState } from 'react'
import type { FeedbackInput, FeedbackResult } from '@/lib/engine'
import {
  ChatBubble,
  ExpandableCard,
  InlineNote,
  PassageHighlight,
  TREATMENTS,
  TREATMENT_LABELS,
  type TreatmentId,
} from './treatments'

export interface ResultViewProps {
  input: FeedbackInput
  result: FeedbackResult
  onEdit: () => void
}

function optionFor(input: FeedbackInput, label: string) {
  return input.options.find((o) => o.label === label)
}

/**
 * The result state (OD-20 D2/D3): the passage with the student's
 * selected-answer context, then the four treatments rendering the same
 * FeedbackResult. Treatment and expand state live here so both persist
 * across toggles within the session — the panels never regenerate.
 */
export default function ResultView({ input, result, onEdit }: ResultViewProps) {
  const [treatment, setTreatment] = useState<TreatmentId>('chat-bubble')
  const [expanded, setExpanded] = useState(false)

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
              aria-controls="treatment-panel"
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
          id="treatment-panel"
          role="tabpanel"
          aria-label={`Feedback: ${TREATMENT_LABELS[treatment]}`}
          className="mt-4 rounded-lg border border-ink/10 bg-white p-6"
        >
          <div data-testid={`treatment-panel-${treatment}`}>
            {treatment === 'chat-bubble' && <ChatBubble input={input} result={result} />}
            {treatment === 'inline-note' && <InlineNote input={input} result={result} />}
            {treatment === 'expandable-card' && (
              <ExpandableCard
                input={input}
                result={result}
                expanded={expanded}
                onToggle={() => setExpanded((open) => !open)}
              />
            )}
            {treatment === 'passage-highlight' && (
              <PassageHighlight input={input} result={result} />
            )}
          </div>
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
