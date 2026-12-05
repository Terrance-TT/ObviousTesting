/**
 * The researcher gate's decision logic (OD-10 D5): missing env is a loud 500,
 * a wrong passphrase is a 401, the right passphrase redirects and remembers.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { NextRequest } from 'next/server'
import middleware from '../middleware'

function request(path: string, cookie?: string): NextRequest {
  const req = new NextRequest(`http://localhost:3000${path}`)
  if (cookie) {
    req.cookies.set('orbit_inspector_gate', cookie)
  }
  return req
}

const KEY = 'test-inspector-passphrase'

afterEach(() => {
  delete process.env.ORBIT_INSPECTOR_KEY
})

describe('inspector gate', () => {
  it('fails loudly when the passphrase is not configured', async () => {
    const response = await middleware(request('/inspector'))
    expect(response.status).toBe(500)
    expect(response.headers.get('content-type')).toContain('text/plain')
  })

  it('passes student routes through untouched', async () => {
    process.env.ORBIT_INSPECTOR_KEY = KEY
    expect((await middleware(request('/begin'))).status).toBe(200)
    expect((await middleware(request('/attempt/xyz'))).status).toBe(200)
  })

  it('blocks an unauthenticated inspector visit', async () => {
    process.env.ORBIT_INSPECTOR_KEY = KEY
    const response = await middleware(request('/inspector/patterns'))
    expect(response.status).toBe(401)
  })

  it('redirects a correct passphrase to the clean URL and remembers the browser', async () => {
    process.env.ORBIT_INSPECTOR_KEY = KEY
    const response = await middleware(request('/inspector/patterns?key=test-inspector-passphrase'))
    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe('http://localhost:3000/inspector/patterns')
    expect(response.cookies.get('orbit_inspector_gate')?.value).toBeTruthy()
  })

  it('admits a remembered gate cookie and rejects a forged one', async () => {
    process.env.ORBIT_INSPECTOR_KEY = KEY
    const legit = await middleware(request('/inspector/patterns?key=test-inspector-passphrase'))
    const token = legit.cookies.get('orbit_inspector_gate')?.value ?? ''
    expect((await middleware(request('/inspector', token))).status).toBe(200)
    expect((await middleware(request('/inspector', 'forged-token'))).status).toBe(401)
  })
})
