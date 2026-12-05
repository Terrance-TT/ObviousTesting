/**
 * OD-16 — the upload screen: one file input, session-guarded, behind consent.
 * Rejections (non-JSON, oversize, missing fields — each named) land back here
 * as an inline message and the student retries; nothing is imported on reject.
 */
import { requireSession } from '../loop/guards'
import { uploadAction } from './actions'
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

      <form action={uploadAction} className="mt-6 space-y-4">
        <input
          type="file"
          name="file"
          accept=".json,application/json"
          required
          data-testid="upload-file"
          className="block w-full rounded-md border border-stone-300 bg-white p-2 text-sm file:mr-3 file:rounded file:border-0 file:bg-stone-100 file:px-3 file:py-1"
        />
        <button
          type="submit"
          data-testid="upload-submit"
          className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90"
        >
          Upload and grade
        </button>
      </form>
    </main>
  )
}
