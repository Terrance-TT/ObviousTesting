'use client'

/**
 * The walkthrough's original-question dialog (OD-13 S4, brief §5/§6) — net-new
 * component: the repo's only prior "dialog" is a native <details> element, so
 * the brief's contract ships here in full. Trap and restore focus, Escape and
 * backdrop close, a visible Close, a full-width mobile Return, and the
 * selection's provenance stays visible while the source scrolls (the controls
 * and the provenance line live in a fixed footer, the passage scrolls above).
 */
import { useCallback, useEffect, useRef } from 'react'
import { focusStepHeading, handleTrapTab, isEscapeKey } from '../a11y'
import { QuestionCard } from '../../components/QuestionCard'

export interface OriginalQuestionDialogProps {
  open: boolean
  onClose: () => void
  /** The walkthrough item (config), rendered read-only through QuestionCard. */
  item: {
    itemId: string
    passage: string
    stem: string
    options: readonly { label: string; text: string }[]
    correctAnswer: string
  }
  /** The stored original selection provenance — visible with the dialog (D3). */
  selectedLetter: string
  selectionProvenanceLabel: string
  /** The saved revision, marked alongside the original at completion (brief §5). */
  revisedLetter?: string
  revisedNote?: string
  /** Stored-release provenance for the question card footer. */
  provenance: {
    itemVersion: string
    rightsStatus: string
    rightsStatusVerbatim: string
  }
  testIdPrefix?: string
}

export function OriginalQuestionDialog({
  open,
  onClose,
  item,
  selectedLetter,
  selectionProvenanceLabel,
  revisedLetter,
  revisedNote,
  provenance,
  testIdPrefix = 'dialog-option-',
}: OriginalQuestionDialogProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  const openerRef = useRef<Element | null>(null)

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (isEscapeKey(event)) {
        event.stopPropagation()
        onClose()
        return
      }
      if (panelRef.current) {
        handleTrapTab(event.nativeEvent, panelRef.current)
      }
    },
    [onClose],
  )

  // Focus enters the panel on open and returns to the opener on close
  // (brief §7: return dialog focus to its opener).
  useEffect(() => {
    if (!open) {
      return
    }
    openerRef.current = document.activeElement
    const first = panelRef.current?.querySelector<HTMLElement>('[data-dialog-initial-focus]') ?? null
    focusStepHeading(first)
    const previouslyOverflowed = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previouslyOverflowed
      if (openerRef.current instanceof HTMLElement) {
        openerRef.current.focus()
      }
    }
  }, [open])

  if (!open) {
    return null
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center"
      data-testid="original-question-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="Original question"
      onKeyDown={onKeyDown}
    >
      {/* Backdrop: click closes (brief §6); it is aria-hidden and holds no focusables. */}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-stone-900/50"
        data-testid="dialog-backdrop"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        className="relative flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-xl border border-stone-200 bg-white shadow-xl sm:max-w-2xl sm:rounded-xl"
        data-testid="dialog-panel"
      >
        {/* Keyboard-scrollable: a scrollable region must be focusable (axe
            scrollable-region-focusable). */}
        <div className="overflow-y-auto p-6" tabIndex={0} aria-label="Original question source">
          <h2 tabIndex={-1} data-dialog-initial-focus className="text-base font-medium text-pine" data-testid="dialog-heading">
            Original question
          </h2>
          <div className="mt-4">
            <QuestionCard
              stem={item.stem}
              stimulus={item.passage}
              options={item.options.map((option) => option.text)}
              selectedLetter={selectedLetter}
              selectionNote={selectionProvenanceLabel}
              revisedLetter={revisedLetter}
              revisedNote={revisedNote}
              testIdPrefix={testIdPrefix}
              provenance={provenance}
            />
          </div>
        </div>
        {/* Pinned footer: provenance and both controls stay reachable while the
            source scrolls (brief §6 dialog behavior). */}
        <div className="border-t border-stone-200 bg-white p-4">
          <p className="text-xs text-stone-600" data-testid="dialog-provenance">
            Original response: <strong data-testid="dialog-original-selection">{selectedLetter}</strong> — {selectionProvenanceLabel}
          </p>
          <button
            type="button"
            onClick={onClose}
            data-testid="dialog-close"
            className="mt-3 w-full rounded-md border border-stone-300 bg-white px-4 py-2.5 text-base font-medium text-stone-800 hover:bg-stone-50 sm:w-auto"
          >
            Return to the walkthrough
          </button>
        </div>
      </div>
    </div>
  )
}
