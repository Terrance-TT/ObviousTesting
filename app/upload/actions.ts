'use server'

/**
 * OD-16 — the upload screens' server actions. Thin cookie-resolving wrappers
 * (the loop actions' convention): each resolves the session, hands the
 * record-level work to uploadActions/uploadImport, and redirects. Every
 * rejection lands back on the screen that posted it, with the message inline.
 */
import { redirect } from 'next/navigation'
import { requireSession } from '../loop/guards'
import { getUpload } from './uploadImport'
import { analyzeUploadedQuestion, getReflectionForUploadItem, processUpload, reflectUploadedQuestion } from './uploadActions'

/** The upload form's action: validate, grade, and import; then show results. */
export async function uploadAction(formData: FormData): Promise<void> {
  const session = await requireSession()
  const file = formData.get('file')
  if (!(file instanceof File) || file.size === 0) {
    redirect('/upload?error=' + encodeURIComponent('Choose the JSON file your DragonPrep test page exported.'))
  }
  const bytes = Buffer.from(await file.arrayBuffer())
  const result = await processUpload({
    userId: session.userId,
    sessionId: session.sessionId,
    fileBytes: bytes,
    fileName: file.name,
  })
  if (result.kind === 'rejected') {
    redirect('/upload?error=' + encodeURIComponent(result.message))
  }
  redirect(`/upload/${result.uploadId}`)
}

/** One wrong question's reflection, posted from the results screen. */
export async function reflectUploadAction(formData: FormData): Promise<void> {
  const session = await requireSession()
  const uploadId = requireString(formData, 'uploadId')
  const itemId = requireString(formData, 'itemId')
  const text = requireString(formData, 'text')
  requireOwnedUpload(uploadId, session.userId)
  try {
    await reflectUploadedQuestion({ uploadId, itemId, userId: session.userId, text })
  } catch (error) {
    redirect(`/upload/${uploadId}?error=` + encodeURIComponent(error instanceof Error ? error.message : String(error)))
  }
  redirect(`/upload/${uploadId}`)
}

/** One wrong question's analysis, posted once every wrong question has a reflection. */
export async function analyzeUploadAction(formData: FormData): Promise<void> {
  const session = await requireSession()
  const uploadId = requireString(formData, 'uploadId')
  const itemId = requireString(formData, 'itemId')
  requireOwnedUpload(uploadId, session.userId)
  try {
    const analyzed = await analyzeUploadedQuestion({ uploadId, itemId, userId: session.userId })
    const reflectionId = getReflectionForUploadItem(itemId)
    if (!reflectionId) {
      throw new Error(`Item "${itemId}" has no reflection to analyze`)
    }
    // The existing analyze screen owns the run's lifecycle from here: AutoRun
    // minting, OD-15 retry on failure, delivery to feedback.
    redirect(`/analyze/${reflectionId}?run=${analyzed.runId}`)
  } catch (error) {
    // Next's redirect throws a special error to navigate — it must pass through.
    if (isRedirect(error)) {
      throw error
    }
    redirect(`/upload/${uploadId}?error=` + encodeURIComponent(error instanceof Error ? error.message : String(error)))
  }
}

/** Next's redirect throws a special error; it must never be swallowed by a catch. */
function isRedirect(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'digest' in error && typeof (error as { digest?: unknown }).digest === 'string'
}

function requireString(formData: FormData, name: string): string {
  const value = formData.get(name)
  if (typeof value !== 'string' || value.trim().length === 0) {
    redirect('/upload?error=' + encodeURIComponent(`Missing required field "${name}"`))
  }
  return value.trim()
}

/** The upload must belong to the session's student — the D3 page-guard rule. */
function requireOwnedUpload(uploadId: string, userId: string): void {
  const upload = getUpload(uploadId)
  if (!upload || upload.userId !== userId) {
    redirect('/upload?error=' + encodeURIComponent('That upload does not exist.'))
  }
}
