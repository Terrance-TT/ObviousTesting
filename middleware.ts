/**
 * The researcher gate (OD-10 D5): /inspector/* requires the ORBIT_INSPECTOR_KEY
 * passphrase, checked server-side; a correct passphrase is remembered in a
 * signed cookie so the researcher is asked once per browser. Missing
 * configuration is a loud error (HTTP 500 with instructions), never a silent
 * 404 that would lock Adam out of his own deployment.
 *
 * Edge runtime: only Web Crypto is available here — no node:crypto.
 */
import { NextRequest, NextResponse } from 'next/server'

const GATE_COOKIE = 'orbit_inspector_gate'
const encoder = new TextEncoder()

/** Signed remember-me value: the key itself is never stored, only its MAC. */
async function gateTokenValue(passphrase: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(`orbit-inspector-gate:${passphrase}`),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  // The salt keeps the token unusable across deployments with different keys.
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode('remembered'))
  return Array.from(new Uint8Array(signature))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

/** Constant-time hex comparison, independent of node:crypto. */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false
  }
  let diff = 0
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

function isGateRequest(pathname: string): boolean {
  return pathname === '/inspector' || pathname.startsWith('/inspector/')
}

function secretMissingResponse(): NextResponse {
  console.error('ORBIT_INSPECTOR_KEY is not set — researcher views are locked (set it in the deployment environment)')
  return new NextResponse(
    'Researcher views are not configured: ORBIT_INSPECTOR_KEY is missing from the environment. '
      + 'Set it in the deployment settings, then reload. (Students are unaffected.)',
    { status: 500 },
  )
}

export default async function middleware(request: NextRequest): Promise<NextResponse> {
  const { pathname, searchParams } = request.nextUrl
  if (!isGateRequest(pathname)) {
    return NextResponse.next()
  }

  const secret = process.env.ORBIT_INSPECTOR_KEY
  if (!secret) {
    return secretMissingResponse()
  }

  const remembered = request.cookies.get(GATE_COOKIE)?.value
  if (remembered && safeEqual(remembered, await gateTokenValue(secret))) {
    return NextResponse.next()
  }

  const supplied = searchParams.get('key')
  if (supplied !== null && safeEqual(supplied, secret)) {
    const url = request.nextUrl.clone()
    url.searchParams.delete('key')
    const response = NextResponse.redirect(url)
    response.cookies.set(GATE_COOKIE, await gateTokenValue(secret), {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 60 * 60 * 24 * 30,
      secure: process.env.NODE_ENV === 'production',
      path: '/',
    })
    return response
  }

  const body = [
    '<!doctype html><html lang="en"><body style="font-family: system-ui; max-width: 24rem; margin: 4rem auto">',
    '<h1>Researcher area</h1>',
    '<p>This view is gated. Enter the inspector passphrase.</p>',
    `<form method="GET" action="${request.nextUrl.pathname}">`,
    '<input type="password" name="key" autofocus /> <button type="submit">Enter</button>',
    '</form></body></html>',
  ].join('')
  return new NextResponse(body, {
    status: 401,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })
}
