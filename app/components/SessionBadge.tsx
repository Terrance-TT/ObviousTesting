/**
 * The loop header's identity line: the alias the student picked at consent,
 * shown on every loop screen so a shared-device student always knows whose
 * session they are in (OD-10). Renders nothing without a live session.
 */
import { getLiveSession } from '../loop/session'

export default async function SessionBadge() {
  const session = await getLiveSession()
  if (!session) {
    return null
  }
  return (
    <p className="text-xs text-stone-500" data-testid="session-alias">
      Session: {session.aliasDisplay}
    </p>
  )
}
