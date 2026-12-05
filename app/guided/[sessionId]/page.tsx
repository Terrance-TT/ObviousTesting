/**
 * The guided walkthrough session page (OD-13 S4): one step rendered at a time
 * from persisted state. A refresh or reopen re-reads the session row and its
 * event history — the latest committed state, never a stale client cache
 * (A07). A foreign or unknown guided session id is a 404, exactly like the
 * loop guards' foreign records.
 */
import { notFound, redirect } from 'next/navigation'
import { GuidedRun } from '../../guided/GuidedRun'
import { getGuidedSessionViewAction } from '../../guided/actions'
import { GuidedAuthorizationError } from '../../guided/errors'
import { getItem } from '../../loop/queries'
import { getLiveSession } from '../../loop/session'

export const dynamic = 'force-dynamic'

export default async function GuidedSessionPage({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params
  const session = await getLiveSession()
  if (!session) {
    redirect('/consent')
  }

  let view
  try {
    view = await getGuidedSessionViewAction({ guidedSessionId: sessionId, userId: session.userId })
  } catch (error) {
    // Ownership first: another student's session is indistinguishable from a
    // mistyped URL (A13). Anything else is a server fault, not a 404.
    if (error instanceof GuidedAuthorizationError) {
      notFound()
    }
    throw error
  }

  // Stored-release provenance for the dialog footer (D1: B23, never rewritten).
  const item = getItem(view.item.itemId)

  return (
    <GuidedRun
      initialView={view}
      itemProvenance={{
        itemVersion: item.itemVersion,
        rightsStatus: item.rightsStatus,
        rightsStatusVerbatim: item.rightsStatusVerbatim,
      }}
    />
  )
}
