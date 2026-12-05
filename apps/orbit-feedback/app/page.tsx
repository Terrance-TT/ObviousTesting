import { generateFeedback } from '@/lib/engine'
import { CALIBRATION_SAMPLE } from '@/lib/calibration-sample'

/**
 * D1 scaffold page: proves the app builds, serves, and the engine is wired.
 * The teacher input flow (D2) and the four treatments (D3) replace this.
 */
export default function Page() {
  const result = generateFeedback(CALIBRATION_SAMPLE)

  return (
    <main className="mx-auto max-w-content px-6 py-16">
      <h1 className="text-2xl font-semibold" data-testid="page-title">
        Orbit Feedback
      </h1>
      <p className="mt-2 text-sm text-ink/70">
        Scaffold preview — the teacher input flow and treatments land in D2/D3.
      </p>
      <section
        className="mt-8 rounded-lg border border-ink/10 bg-white p-6"
        data-testid="scaffold-preview"
      >
        <h2 className="text-xs font-medium uppercase tracking-wide text-ink/60">
          Engine check — move: {result.move}
        </h2>
        <p className="mt-3 leading-relaxed">{result.feedback}</p>
      </section>
    </main>
  )
}
