'use client'

import { useState } from 'react'
import { generateFeedback, type FeedbackInput } from '@/lib/engine'
import { CALIBRATION_SAMPLE } from '@/lib/calibration-sample'
import TeacherForm from './components/teacher-form'
import ResultView from './components/result-view'

/**
 * One page, two states (OD-20 D2): the teacher form, then the result view.
 * Generation is a pure client-side call into lib/engine — no server
 * round-trip. The form starts prefilled with the calibrated sample so the
 * first click on Generate always works.
 */
export default function Page() {
  const [input, setInput] = useState<FeedbackInput>(CALIBRATION_SAMPLE)
  const [result, setResult] = useState<FeedbackInput | null>(null)

  const canSubmit =
    input.passage.trim().length > 0 &&
    input.reflection.trim().length > 0 &&
    input.options.length >= 2 &&
    input.options.every((o) => o.label.trim().length > 0 && o.text.trim().length > 0)

  return (
    <main className="mx-auto max-w-content px-6 py-12">
      <header>
        <h1 className="text-2xl font-semibold" data-testid="page-title">
          Orbit Feedback
        </h1>
        <p className="mt-2 text-sm text-ink/70">
          Paste a reading question and a student&apos;s reflection; get concise, warm
          feedback you can tune and share.
        </p>
      </header>

      {result === null ? (
        <div className="mt-8">
          <TeacherForm
            value={input}
            onChange={setInput}
            onSubmit={() => setResult(input)}
            canSubmit={canSubmit}
          />
        </div>
      ) : (
        <div className="mt-8">
          <ResultView
            input={input}
            result={generateFeedback(input)}
            onEdit={() => setResult(null)}
          />
        </div>
      )}
    </main>
  )
}
