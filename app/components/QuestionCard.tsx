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
  provenance: {
    itemVersion: string
    rightsStatus: string
    rightsStatusVerbatim: string
  }
}

export function QuestionCard({ stem, stimulus, options, answerFieldName, namePrefix = 'q', provenance }: QuestionCardProps) {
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
                data-testid={`option-${letter}`}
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
