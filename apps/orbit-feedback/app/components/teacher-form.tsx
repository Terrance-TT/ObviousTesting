'use client'

import type { FeedbackInput } from '@/lib/engine'

export interface TeacherFormProps {
  value: FeedbackInput
  onChange: (next: FeedbackInput) => void
  onSubmit: () => void
  canSubmit: boolean
}

const inputClasses =
  'rounded-md border border-ink/20 bg-white px-3 py-2 text-sm text-ink ' +
  'placeholder:text-ink/40 focus-visible:outline-none focus-visible:ring-2 ' +
  'focus-visible:ring-accent'

const labelClasses = 'block text-xs font-medium uppercase tracking-wide text-ink/60'

/**
 * The teacher-facing input form (OD-20 D2). Every field maps onto one
 * `FeedbackInput` slot; option rows are repeatable so a teacher can build
 * any number of answer choices from scratch or edit the calibrated prefill.
 */
export default function TeacherForm({ value, onChange, onSubmit, canSubmit }: TeacherFormProps) {
  const patch = (partial: Partial<FeedbackInput>) => onChange({ ...value, ...partial })

  const setOption = (index: number, partial: Partial<{ label: string; text: string }>) => {
    const old = value.options[index]
    if (!old) return
    const next = { ...old, ...partial }
    const options = value.options.map((o, i) => (i === index ? next : o))
    // Keep the label selects honest: a renamed option cannot keep leaving
    // them pointed at a label that no longer exists.
    const remapped = { ...value, options }
    if (partial.label !== undefined && partial.label !== old.label) {
      if (remapped.correctLabel === old.label) remapped.correctLabel = partial.label
      if (remapped.selectedLabel === old.label) remapped.selectedLabel = partial.label
    }
    onChange(remapped)
  }

  const addOption = () => {
    const labels = value.options.map((o) => o.label)
    let letter = 65 // 'A'
    while (labels.includes(String.fromCharCode(letter))) letter++
    patch({ options: [...value.options, { label: String.fromCharCode(letter), text: '' }] })
  }

  const removeOption = (index: number) => {
    if (value.options.length <= 2) return
    patch({ options: value.options.filter((_, i) => i !== index) })
  }

  const labels = value.options.map((o) => o.label)

  return (
    <form
      className="space-y-6"
      data-testid="teacher-form"
      onSubmit={(e) => {
        e.preventDefault()
        if (canSubmit) onSubmit()
      }}
    >
      <div>
        <label className={labelClasses} htmlFor="passage">
          Passage
        </label>
        <textarea
          id="passage"
          className={`${inputClasses} mt-1 min-h-32 w-full`}
          data-testid="passage-input"
          value={value.passage}
          onChange={(e) => patch({ passage: e.target.value })}
        />
      </div>

      <fieldset>
        <legend className={labelClasses}>Answer options</legend>
        <div className="mt-1 space-y-2">
          {value.options.map((option, index) => (
            <div
              key={index}
              className="flex items-start gap-2"
              data-testid={`option-row-${index}`}
            >
              <input
                aria-label={`Label for option ${index + 1}`}
                className={`${inputClasses} w-16 shrink-0`}
                data-testid={`option-label-input-${index}`}
                maxLength={3}
                value={option.label}
                onChange={(e) => setOption(index, { label: e.target.value })}
              />
              <input
                aria-label={`Text for option ${index + 1}`}
                className={`${inputClasses} w-full`}
                data-testid={`option-text-input-${index}`}
                placeholder="Option text"
                value={option.text}
                onChange={(e) => setOption(index, { text: e.target.value })}
              />
              <button
                type="button"
                className="shrink-0 rounded-md border border-ink/20 px-2 py-2 text-sm text-ink/70 hover:bg-ink/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-40"
                data-testid={`remove-option-${index}`}
                aria-label={`Remove option ${option.label || index + 1}`}
                disabled={value.options.length <= 2}
                onClick={() => removeOption(index)}
              >
                ✕
              </button>
            </div>
          ))}
        </div>
        <button
          type="button"
          className="mt-2 rounded-md border border-accent/40 px-3 py-1.5 text-sm font-medium text-accent hover:bg-accent/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          data-testid="add-option"
          onClick={addOption}
        >
          + Add option
        </button>
      </fieldset>

      <div>
        <label className={labelClasses} htmlFor="rationale">
          Correct-answer rationale
        </label>
        <textarea
          id="rationale"
          className={`${inputClasses} mt-1 min-h-24 w-full`}
          data-testid="rationale-input"
          value={value.rationale}
          onChange={(e) => patch({ rationale: e.target.value })}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className={labelClasses} htmlFor="correct-label">
            Correct-answer label
          </label>
          <select
            id="correct-label"
            className={`${inputClasses} mt-1 w-full`}
            data-testid="correct-answer-select"
            value={value.correctLabel}
            onChange={(e) => patch({ correctLabel: e.target.value })}
          >
            {labels.map((label) => (
              <option key={label} value={label}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelClasses} htmlFor="selected-label">
            Student's selected label
          </label>
          <select
            id="selected-label"
            className={`${inputClasses} mt-1 w-full`}
            data-testid="selected-answer-select"
            value={value.selectedLabel}
            onChange={(e) => patch({ selectedLabel: e.target.value })}
          >
            {labels.map((label) => (
              <option key={label} value={label}>
                {label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <label className={labelClasses} htmlFor="reflection">
          Student reflection
        </label>
        <textarea
          id="reflection"
          className={`${inputClasses} mt-1 min-h-24 w-full`}
          data-testid="reflection-input"
          value={value.reflection}
          onChange={(e) => patch({ reflection: e.target.value })}
        />
      </div>

      <button
        type="submit"
        className="w-full rounded-md bg-accent px-4 py-2.5 text-sm font-semibold text-white hover:bg-accent/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
        data-testid="generate-button"
        disabled={!canSubmit}
      >
        Generate feedback
      </button>
    </form>
  )
}
