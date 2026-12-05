/**
 * Guided walkthrough entry (OD-13 S4): the explicit mode choice (D2) —
 * "Demo (scripted)" or "Live AI (Kimi)" — never inferred from key presence,
 * and live is refused at entry when no key is configured (A15: a silent
 * fixture substitution never happens). A resume link restores the latest
 * committed session without touching history (A07).
 */
import { redirect } from 'next/navigation'
import { kimiApiKeyFromEnv } from '../analysis/kimi'
import { startGuided } from '../guided/loopActions'
import { getLatestGuidedSessionForUser } from '../guided/sessionStore'
import { getLiveSession } from '../loop/session'

export const dynamic = 'force-dynamic'

export default async function GuidedEntryPage() {
  const session = await getLiveSession()
  if (!session) {
    redirect('/consent')
  }
  const latest = getLatestGuidedSessionForUser(session.userId)
  const liveAvailable = Boolean(kimiApiKeyFromEnv(process.env))
  const resumeStep = latest && latest.currentStep !== 'completion' ? latest.currentStep : null

  return (
    <main className="mx-auto max-w-content p-4 sm:p-8" data-testid="guided-entry">
      <h1 className="text-2xl font-medium text-pine">Guided feedback walkthrough</h1>
      <p className="mt-3 text-base leading-relaxed text-stone-800">
        Five short steps, one screen at a time: read the evidence, think through the implication, revisit
        your reflection, find where the reasoning shifts, and decide what to change. Your original answer
        and any revision are both kept.
      </p>

      {latest && resumeStep && (
        <div className="mt-6 rounded-lg border border-stone-200 bg-white p-4" data-testid="guided-resume">
          <p className="text-base font-medium text-stone-900">You have a walkthrough in progress.</p>
          <a
            href={`/guided/${latest.id}`}
            data-testid="guided-continue"
            className="mt-2 inline-flex min-h-[44px] items-center rounded-md bg-accent px-4 py-2 text-base font-medium text-white hover:opacity-90"
          >
            Continue where you left off
          </a>
        </div>
      )}

      <form action={startGuided} className="mt-6" data-testid="guided-mode-form">
        <fieldset>
          <legend className="text-base font-medium text-stone-900">Choose how this walkthrough&apos;s feedback is produced</legend>
          <div className="mt-3 space-y-2">
            <label className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-md border border-stone-200 p-3 text-base hover:bg-stone-50">
              <input
                type="radio"
                name="mode"
                value="demo"
                required
                data-testid="guided-mode-demo"
                className="mt-1 h-5 w-5 accent-[#0f766e]"
              />
              <span>
                <span className="font-medium">Demo (scripted)</span>
                <span className="mt-1 block text-sm text-stone-600">
                  A scripted reflection and example feedback — everything shown is fixed demo content.
                </span>
              </span>
            </label>
            <label
              className={`flex min-h-[44px] items-start gap-3 rounded-md border border-stone-200 p-3 text-base ${
                liveAvailable ? 'cursor-pointer hover:bg-stone-50' : 'opacity-60'
              }`}
            >
              <input
                type="radio"
                name="mode"
                value="live"
                required
                disabled={!liveAvailable}
                data-testid="guided-mode-live"
                className="mt-1 h-5 w-5 accent-[#0f766e]"
              />
              <span>
                <span className="font-medium">Live AI (Kimi)</span>
                <span className="mt-1 block text-sm text-stone-600">
                  {liveAvailable
                    ? 'Feedback is generated live for your reflection. Nothing scripted is substituted if it fails — you can retry.'
                    : 'Unavailable: no feedback service key is configured for this deployment. Choose Demo, or ask a researcher.'}
                </span>
              </span>
            </label>
          </div>
        </fieldset>
        <button
          type="submit"
          data-testid="guided-start"
          className="mt-4 min-h-[44px] rounded-md bg-accent px-4 py-2 text-base font-medium text-white hover:opacity-90"
        >
          Start the walkthrough
        </button>
      </form>
    </main>
  )
}
