/** Shared test helper: an isolated store in a temp file, wired to the app. */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeDb } from '../app/db/client'

/** Opens a fresh store in a temp file and points the app at it. */
export function freshStore(): string {
  closeDb()
  const dir = mkdtempSync(join(tmpdir(), 'orbit-test-'))
  const path = join(dir, 'orbit.db')
  process.env.ORBIT_DB_PATH = path
  return path
}
