/**
 * Origins Next.js Server Actions may be invoked from.
 *
 * The CSRF origin check compares the browser origin against this list, so
 * requests routed through a reverse proxy need every hostname the proxy
 * serves. `ORBIT_ALLOWED_ORIGINS` is a comma-separated list whose entries may
 * carry a scheme — stripped here, because Next compares bare hostnames.
 * On Railway, `RAILWAY_PUBLIC_DOMAIN` is honored automatically so a fresh
 * deployment needs no manual origin configuration.
 *
 * @param {{ orbitAllowedOrigins?: string, railwayPublicDomain?: string }} env
 * @returns {string[]} bare hostnames (possibly with port), deduplicated
 */
export function parseAllowedOrigins(env) {
  const origins = new Set()
  for (const raw of [env.orbitAllowedOrigins, env.railwayPublicDomain]) {
    for (const candidate of (raw ?? '').split(',')) {
      const origin = candidate.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
      if (origin) origins.add(origin)
    }
  }
  return [...origins]
}
