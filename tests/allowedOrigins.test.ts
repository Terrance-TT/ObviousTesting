import { describe, expect, it } from 'vitest'
import { parseAllowedOrigins } from '../allowedOrigins.mjs'

describe('parseAllowedOrigins', () => {
  it('strips a scheme', () => {
    expect(parseAllowedOrigins({ orbitAllowedOrigins: 'https://foo.com' })).toEqual(['foo.com'])
    expect(parseAllowedOrigins({ orbitAllowedOrigins: 'http://foo.com' })).toEqual(['foo.com'])
  })

  it('keeps a bare host as-is', () => {
    expect(parseAllowedOrigins({ orbitAllowedOrigins: 'foo.com' })).toEqual(['foo.com'])
    expect(parseAllowedOrigins({ orbitAllowedOrigins: 'localhost:3000' })).toEqual(['localhost:3000'])
  })

  it('returns an empty list for empty or undefined input', () => {
    expect(parseAllowedOrigins({})).toEqual([])
    expect(parseAllowedOrigins({ orbitAllowedOrigins: '' })).toEqual([])
    expect(parseAllowedOrigins({ orbitAllowedOrigins: '  ,  ' })).toEqual([])
  })

  it('splits a comma list and trims each entry', () => {
    expect(parseAllowedOrigins({ orbitAllowedOrigins: 'https://a.com, b.com ,http://c.com' })).toEqual([
      'a.com',
      'b.com',
      'c.com',
    ])
  })

  it('includes RAILWAY_PUBLIC_DOMAIN and deduplicates', () => {
    expect(parseAllowedOrigins({ railwayPublicDomain: 'app.up.railway.app' })).toEqual(['app.up.railway.app'])
    expect(
      parseAllowedOrigins({
        orbitAllowedOrigins: 'https://app.up.railway.app',
        railwayPublicDomain: 'app.up.railway.app',
      }),
    ).toEqual(['app.up.railway.app'])
  })
})
