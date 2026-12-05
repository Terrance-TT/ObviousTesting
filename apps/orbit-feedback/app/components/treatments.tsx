'use client'

import type { FeedbackInput, FeedbackResult } from '@/lib/engine'

/** The four UI treatments from OD-20 spec §2. */
export const TREATMENTS = [
  'chat-bubble',
  'inline-note',
  'expandable-card',
  'passage-highlight',
] as const

export type TreatmentId = (typeof TREATMENTS)[number]

export const TREATMENT_LABELS: Record<TreatmentId, string> = {
  'chat-bubble': 'Chat bubble',
  'inline-note': 'Inline note',
  'expandable-card': 'Expandable card',
  'passage-highlight': 'Passage highlight',
}

export interface TreatmentProps {
  input: FeedbackInput
  result: FeedbackResult
}

/**
 * The passage split into before / anchor / after around the anchored
 * sentence, or null when there is nothing to anchor to. The sentence is
 * located verbatim so the surrounding text renders untouched.
 */
function passageParts(
  passage: string,
  anchorSentence: string | null | undefined,
): { before: string; anchor: string; after: string } | null {
  if (!anchorSentence) return null
  const index = passage.indexOf(anchorSentence)
  if (index === -1) return null
  return {
    before: passage.slice(0, index),
    anchor: passage.slice(index, index + anchorSentence.length),
    after: passage.slice(index + anchorSentence.length),
  }
}

/** The move tag every treatment shows above the feedback. */
function MoveTag({ result, onDark = false }: { result: FeedbackResult; onDark?: boolean }) {
  return (
    <p
      className={`text-xs font-medium uppercase tracking-wide ${onDark ? 'text-white/80' : 'text-accent'}`}
      data-testid="feedback-move"
    >
      {result.move}
      {result.fallback ? ' · general guidance' : ''}
    </p>
  )
}

/** Small "Passage" heading inside the anchored treatments' panels. */
function PassageHeading() {
  return (
    <h3 className="text-xs font-medium uppercase tracking-wide text-ink/60">Passage</h3>
  )
}

/**
 * Fallback rendering shared by the two anchored treatments: when the engine
 * cannot anchor confidently, the feedback attaches to the passage header
 * instead of a wrong sentence (OD-20 spec §5).
 */
function HeaderAttached({ result }: { result: FeedbackResult }) {
  return (
    <div className="space-y-3" data-testid="unanchored-note">
      <PassageHeading />
      <div className="rounded-md border border-accent/30 bg-accent/5 px-4 py-3">
        <MoveTag result={result} />
        <p className="mt-2 leading-relaxed" data-testid="feedback-output">
          {result.feedback}
        </p>
      </div>
      <p className="text-xs text-ink/50">
        Not attached to a specific sentence — the feedback could not be anchored
        confidently.
      </p>
    </div>
  )
}

/** Right-aligned chat card with an avatar. */
export function ChatBubble({ result }: TreatmentProps) {
  return (
    <div className="flex items-start justify-end gap-3" data-testid="treatment-chat-bubble">
      <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-accent px-4 py-3 text-white shadow-sm">
        <MoveTag result={result} onDark />
        <p className="mt-2 leading-relaxed" data-testid="feedback-output">
          {result.feedback}
        </p>
      </div>
      <div
        aria-hidden="true"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent/15 text-sm font-semibold text-accent"
      >
        O
      </div>
    </div>
  )
}

/** Margin-style annotation inserted directly after the anchored sentence. */
export function InlineNote({ input, result }: TreatmentProps) {
  const parts = passageParts(input.passage, result.anchor?.sentence)
  if (!parts) {
    return <HeaderAttached result={result} />
  }
  return (
    <div className="space-y-3" data-testid="treatment-inline-note">
      <PassageHeading />
      <p className="leading-relaxed">
        {parts.before}
        <span
          className="bg-accent/10 underline decoration-accent decoration-2 underline-offset-2"
          data-testid="inline-note-anchor"
        >
          {parts.anchor}
        </span>
      </p>
      <aside
        aria-label="Feedback note"
        className="border-l-2 border-accent bg-accent/5 px-4 py-3 text-sm"
        data-testid="inline-note"
      >
        <MoveTag result={result} />
        <p className="mt-2 leading-relaxed" data-testid="feedback-output">
          {result.feedback}
        </p>
      </aside>
      {parts.after.trim().length > 0 && <p className="leading-relaxed">{parts.after}</p>}
    </div>
  )
}

interface ExpandableCardProps extends TreatmentProps {
  expanded: boolean
  onToggle: () => void
}

/** Collapsed one-liner; click (or Enter/Space) expands the full feedback. */
export function ExpandableCard({ result, expanded, onToggle }: ExpandableCardProps) {
  return (
    <div className="rounded-lg border border-ink/10" data-testid="treatment-expandable-card">
      <button
        type="button"
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-3 rounded-lg px-4 py-3 text-left text-sm font-medium text-ink hover:bg-ink/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        data-testid="expandable-card-toggle"
        onClick={onToggle}
      >
        <span data-testid="expandable-card-summary">{result.summary}</span>
        <span aria-hidden="true" className="text-ink/50">
          {expanded ? '−' : '+'}
        </span>
      </button>
      {expanded && (
        <div className="border-t border-ink/10 px-4 py-3">
          <MoveTag result={result} />
          <p className="mt-2 leading-relaxed" data-testid="feedback-output">
            {result.feedback}
          </p>
        </div>
      )}
    </div>
  )
}

/** The anchored evidence sentence highlighted in the passage, feedback attached. */
export function PassageHighlight({ input, result }: TreatmentProps) {
  const parts = passageParts(input.passage, result.anchor?.sentence)
  if (!parts) {
    return <HeaderAttached result={result} />
  }
  return (
    <div className="space-y-3" data-testid="treatment-passage-highlight">
      <PassageHeading />
      <p className="leading-relaxed">
        {parts.before}
        <mark className="bg-accent/15 text-ink" data-testid="highlighted-sentence">
          {parts.anchor}
        </mark>
        {parts.after}
      </p>
      <div className="rounded-md border border-accent/30 bg-accent/5 px-4 py-3">
        <MoveTag result={result} />
        <p className="mt-2 leading-relaxed" data-testid="feedback-output">
          {result.feedback}
        </p>
      </div>
    </div>
  )
}
