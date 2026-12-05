/**
 * OD-16 — the upload screen: the shared drop zone, session-guarded, behind
 * consent. OD-17 moved the zone markup into the shared UploadZone component
 * (also on the front page); this route stays for direct links and shows any
 * rejection message inline — the shared action redirects rejections here.
 */
import { requireSession } from '../loop/guards'
import { UploadZone } from '../components/UploadZone'
import SessionBadge from '../components/SessionBadge'

export const dynamic = 'force-dynamic'

export default async function Upload({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  await requireSession()
  const { error } = await searchParams

  return (
    <main className="mx-auto max-w-content p-8">
      <SessionBadge />
      <h1 className="text-2xl font-semibold">Upload a completed test</h1>
      <p className="mt-2 text-sm text-stone-600">
        Upload the JSON file your DragonPrep test page exported. Orbit grades it, shows which Reading and
        Writing questions you got wrong, and walks through each of those with you.
      </p>

      {error ? (
        <p role="alert" data-testid="upload-error" className="mt-4 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </p>
      ) : null}

      <div className="mt-6">
        <UploadZone />
      </div>
    </main>
  )
}
