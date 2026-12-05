/**
 * Landing: the upload of a finished test is the primary action (OD-17), with
 * what this study is, how to begin, and how to leave below it. Plain language
 * throughout — the first participants are Adam and friends, not a panel.
 */
import { deleteDataAction } from './loop/actions'
import { getLiveSession } from './loop/session'
import { getRelease } from './db/items'
import { UploadZone } from './components/UploadZone'

export const dynamic = 'force-dynamic'

export default async function Home({ searchParams }: { searchParams: Promise<{ deleted?: string }> }) {
  const { deleted } = await searchParams
  const session = await getLiveSession()
  const release = getRelease()

  return (
    <main className="mx-auto max-w-content p-8">
      <h1 className="text-2xl font-semibold">Orbit</h1>
      <p className="mt-2 text-stone-600">
        A research study on practice questions. You answer one question, tell us how you were thinking, get feedback, and
        try a fresh question on the same skill. Nothing here is a validated diagnosis, and no claim is made that the
        practice helps.
      </p>

      {deleted === '1' && (
        <p className="mt-4 rounded-md border border-teal-700/30 bg-teal-50 p-3 text-sm text-teal-900" data-testid="deleted-confirmation">
          Your identifiers and written answers were removed. Anonymous analysis records and your consent timestamp stay,
          as described on the consent page.
        </p>
      )}

      {/* OD-17 — the upload zone sits at the top: it is the product's primary
          action. Finished a test on DragonPrep? Drop its JSON export here. */}
      <section className="mt-8 rounded-lg border border-stone-200 bg-stone-50 p-6">
        <h2 className="font-medium">Upload your test</h2>
        <p className="mt-2 text-sm text-stone-600">
          Finished a full practice test on DragonPrep? Upload its JSON export and get feedback on the questions you
          missed.
        </p>
        <div className="mt-4">
          <UploadZone />
        </div>
      </section>

      <section className="mt-6 rounded-lg border border-stone-200 bg-white p-6">
        <h2 className="font-medium">Take part</h2>
        <p className="mt-2 text-sm text-stone-600">
          About {release.boundaryItems.length} practice questions in {new Set(release.boundaryItems.map((i) => i.pairId)).size}{' '}
          matched pairs are ready. Each loop takes a few minutes.
        </p>
        <a
          href={session ? '/begin' : '/consent'}
          data-testid="begin-link"
          className="mt-4 inline-block rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90"
        >
          {session ? 'Continue to the questions' : 'Read the consent note and begin'}
        </a>
      </section>

      <section className="mt-6 rounded-lg border border-stone-200 bg-white p-6">
        <h2 className="font-medium">Your data</h2>
        <p className="mt-2 text-sm text-stone-600">
          We store a nickname, your answers, your written reasoning, and the feedback shown to you. That is all. You can
          have it deleted at any time — identifiers (including this device&apos;s session identifier) and written text are
          removed, while anonymous analysis records and the fact of your consent stay so the research stays honest.
        </p>
        {session ? (
          <form action={deleteDataAction} className="mt-4">
            <button
              type="submit"
              data-testid="delete-data"
              className="rounded-md border border-red-300 px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-50"
            >
              Delete my data
            </button>
          </form>
        ) : (
          <p className="mt-4 text-sm text-stone-500">No session on this device, so there is nothing to delete here.</p>
        )}
      </section>

      <footer className="mt-8 flex gap-4 text-sm text-stone-500">
        <a href="/inspector" className="underline hover:text-stone-700" data-testid="inspector-link">
          Researcher run inspector
        </a>
        <a href="/preview" className="underline hover:text-stone-700">
          Component preview
        </a>
      </footer>
    </main>
  )
}
