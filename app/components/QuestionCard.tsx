/**
 * Stem, options, and a provenance footer. What the student saw is always a
 * release-loaded item: the footer shows item version, rights status, and the
 * provisional marker, so question provenance is visible at the point of use.
 * The options form is the parent's — this component renders fields only.
 */
import { ProvisionalBadge } from './ProvisionalBadge'

export interface QuestionCardProps {
  stem: string
  stimulus: string
  options: string[]
  /** Render radio inputs for answering (omitted on preview screens). */
  answerFieldName?: string
  namePrefix?: string
  /** OD-12 read-only mode: mark this letter as the student's selection (no radios). */
  selectedLetter?: string
  /** U04 (S4): label shown on the read-only selection — provenance for the walkthrough dialog. */
  selectionNote?: string
  /** U04 (S4): the saved revision's letter, marked alongside the original (brief §5 completion). */
  revisedLetter?: string
  revisedNote?: string
  /** OD-17: the correct key's letter, marked read-only (results-screen context). */
  correctLetter?: string
  correctNote?: string
  /** Prefix for option testids (e.g. "item-context" → item-context-option-A). Default is the answer screen's option-*. */
  testIdPrefix?: string
  provenance: {
    itemVersion: string
    rightsStatus: string
    rightsStatusVerbatim: string
  }
}

export function QuestionCard({
  stem,
  stimulus,
  options,
  answerFieldName,
  namePrefix = 'q',
  selectedLetter,
  selectionNote,
  revisedLetter,
  revisedNote,
  correctLetter,
  correctNote,
  testIdPrefix = '',
  provenance,
}: QuestionCardProps) {
  return (
    <article className="rounded-lg border border-stone-200 bg-white p-6" data-testid="question-card">
      <p className="text-sm leading-relaxed text-stone-700" data-testid="question-stimulus">
        {stimulus}
      </p>
      <h2 className="mt-4 text-lg font-medium" data-testid="question-stem">
        {stem}
      </h2>
      <div className="mt-4 space-y-2">
        {options.map((option, index) => {
          const letter = String.fromCharCode(65 + index)
          const id = `${namePrefix}-option-${letter}`
          const isInteractive = answerFieldName !== undefined
          const isSelected = letter === selectedLetter
          const isRevised = letter === revisedLetter
          const isKey = letter === correctLetter
          const optionTestId = `${testIdPrefix}option-${letter}`
          if (!isInteractive) {
            // Read-only reference (OD-12): no inputs; the student's selection is marked.
            return (
              <div
                key={letter}
                data-testid={optionTestId}
                data-selected={isSelected || undefined}
                data-correct={isKey || undefined}
                className={`flex items-start gap-3 rounded-md border p-3 text-sm ${
                  isSelected ? 'border-accent bg-accent/5' : isKey ? 'border-pine bg-pine/5' : isRevised ? 'border-pine bg-pine/5' : 'border-stone-200'
                }`}
              >
                <span>
                  <span className="font-medium">{letter}.</span> {option}
                </span>
                {isSelected && <span className="ml-auto text-xs font-medium text-accent">{selectionNote ?? 'Your answer'}</span>}
                {isKey && <span className={`text-xs font-medium text-pine ${isSelected ? '' : 'ml-auto'}`}>{correctNote ?? 'Correct answer'}</span>}
                {isRevised && !isSelected && !isKey && (
                  <span className="ml-auto text-xs font-medium text-pine">{revisedNote ?? 'Saved revision'}</span>
                )}
              </div>
            )
          }
          return (
            <label
              key={letter}
              htmlFor={id}
              className="flex cursor-pointer items-start gap-3 rounded-md border border-stone-200 p-3 text-sm hover:bg-stone-50"
            >
              <input
                type="radio"
                id={id}
                name={answerFieldName}
                value={letter}
                required
                className="mt-0.5 accent-[#0f766e]"
                data-testid={optionTestId}
              />
              <span>
                <span className="font-medium">{letter}.</span> {option}
              </span>
            </label>
          )
        })}
      </div>
      <footer className="mt-5 border-t border-stone-100 pt-3 text-xs text-stone-500" data-testid="question-provenance">
        <span className="font-medium">Provenance:</span> item v{provenance.itemVersion} · rights: {provenance.rightsStatus} ·{' '}
        <ProvisionalBadge
          label={provenance.rightsStatus === 'user-provided' ? 'User-provided test-bank item' : 'Original, unvalidated item'}
        />{' '}
        <span className="mt-1 block italic">{provenance.rightsStatusVerbatim}</span>
      </footer>
    </article>
  )
}
