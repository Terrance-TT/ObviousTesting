/**
 * Status page: what release the app serves and whether its items are loaded.
 * The student loop screens and the run inspector land in the next PR; this
 * page proves the stack wiring (release-only reads, server-side queries).
 */
import { getDb } from './db/client'
import { getRelease } from './db/items'
import { items } from './db/schema'

export const dynamic = 'force-dynamic'

function countItems(): number | { error: string } {
  try {
    return getDb().select().from(items).all().length
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

export default function Home() {
  const release = getRelease()
  const loaded = countItems()
  const pairCount = new Set(release.boundaryItems.map((i) => i.pairId)).size

  return (
    <main className="mx-auto max-w-content p-8">
      <h1 className="text-2xl font-semibold">Orbit</h1>
      <p className="mt-2 text-stone-600">
        Minimal validation loop — a research build. No diagnosis here is validated and no efficacy is claimed.
      </p>

      <section className="mt-8 rounded-lg border border-stone-200 bg-white p-6">
        <h2 className="font-medium">Taxonomy release</h2>
        <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
          <dt className="text-stone-500">Version</dt>
          <dd data-testid="release-version">{release.release}</dd>
          <dt className="text-stone-500">Generated</dt>
          <dd>{release.generatedAt}</dd>
          <dt className="text-stone-500">Items in release</dt>
          <dd>{release.boundaryItems.length}</dd>
          <dt className="text-stone-500">Matched pairs</dt>
          <dd>{pairCount}</dd>
          <dt className="text-stone-500">Items loaded</dt>
          <dd data-testid="items-loaded">
            {typeof loaded === 'number' ? (
              loaded
            ) : (
              <span className="text-amber-700">
                Store not initialized ({loaded.error}). Run <code>npm run seed:db</code> to load items.
              </span>
            )}
          </dd>
        </dl>
      </section>
    </main>
  )
}
