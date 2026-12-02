/**
 * Identifier encryption for the deletion path. Identifiers (alias, reflection
 * text, probe responses) survive deletion only as AES-256-GCM ciphertext under
 * ORBIT_DELETION_KEY; the plaintext columns are nulled. Anonymized analysis
 * rows stay queryable.
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'

const KEY_LENGTH = 32

function deletionKey(): Buffer {
  const passphrase = process.env.ORBIT_DELETION_KEY
  if (!passphrase) {
    throw new Error('ORBIT_DELETION_KEY is not set; refusing to store identifiers without a deletion key')
  }
  return scryptSync(passphrase, 'orbit-deletion-path', KEY_LENGTH)
}

export function encryptForDeletion(plaintext: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', deletionKey(), iv)
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return [iv.toString('base64'), tag.toString('base64'), encrypted.toString('base64')].join(':')
}

export function decryptAfterDeletion(ciphertext: string): string {
  const [ivB64, tagB64, dataB64] = ciphertext.split(':')
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error('Malformed deletion ciphertext')
  }
  const decipher = createDecipheriv('aes-256-gcm', deletionKey(), Buffer.from(ivB64, 'base64'))
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8')
}
