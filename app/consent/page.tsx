/**
 * Consent, in plain language: what is stored, that feedback is provisional,
 * and how to delete. Consent version and timestamp are recorded with the user
 * row by the consent action, using the server clock.
 */
import { consentAction } from '../loop/actions'
import { CONSENT_VERSION } from '../loop/constants'
import { AGE_BANDS } from '../db/enums'

export const dynamic = 'force-dynamic'

const AGE_BAND_LABELS: Record<(typeof AGE_BANDS)[number], string> = {
  'under-13': 'Under 13',
  '13-17': '13–17',
  '18-plus': '18 or older',
}

export default function Consent() {
  return (
    <main className="mx-auto max-w-content p-8">
      <h1 className="text-2xl font-semibold">Before you begin</h1>

      <section className="mt-6 rounded-lg border border-stone-200 bg-white p-6 text-sm leading-relaxed text-stone-700">
        <p>
          This is a research study, not a product. Adam and a few friends are trying it first. You will answer a short
          practice question, write a sentence or two about how you were thinking, read some feedback, possibly answer one
          extra question, and then try a fresh question on the same skill.
        </p>
        <p className="mt-3">
          <span className="font-medium">What we store:</span> a nickname you pick, your answers, your written reasoning,
          any extra question answer you give, and the feedback the study showed you. No accounts, no email, no cookies
          beyond a session marker.
        </p>
        <p className="mt-3">
          <span className="font-medium">The feedback is a research interpretation</span>, not a validated diagnosis. Treat
          it as a prompt to think, not a verdict. Nothing here claims to raise your score.
        </p>
        <p className="mt-3">
          <span className="font-medium">Deleting your data:</span> ask on the home page, and your nickname and written
          text are removed (kept only as unreadable cipher text). Anonymous analysis records and the record that you
          consented — with its date — stay, so the research stays honest.
        </p>
      </section>

      <form action={consentAction} className="mt-6 space-y-4" data-testid="consent-form">
        <div>
          <label htmlFor="alias" className="block text-sm font-medium">
            Nickname
          </label>
          <input
            id="alias"
            name="alias"
            required
            data-testid="consent-alias"
            className="mt-1 w-full rounded-md border border-stone-300 p-2 text-sm"
            placeholder="What should we call you?"
          />
        </div>
        <fieldset>
          <legend className="text-sm font-medium">Your age</legend>
          <div className="mt-2 space-y-2">
            {AGE_BANDS.map((band) => (
              <label key={band} htmlFor={`age-${band}`} className="flex items-center gap-2 text-sm">
                <input type="radio" id={`age-${band}`} name="ageBand" value={band} required data-testid={`age-${band}`} />
                {AGE_BAND_LABELS[band]}
              </label>
            ))}
          </div>
        </fieldset>
        <label htmlFor="consent" className="flex items-start gap-2 text-sm">
          <input type="checkbox" id="consent" name="consent" value="granted" required data-testid="consent-checkbox" />
          <span>
            I understand this is a research study, that the feedback is provisional, and what is stored about me
            (consent version {CONSENT_VERSION}).
          </span>
        </label>
        <button
          type="submit"
          data-testid="consent-submit"
          className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90"
        >
          I understand — begin
        </button>
      </form>
    </main>
  )
}
