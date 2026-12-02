import { parseAllowedOrigins } from './allowedOrigins.mjs'

const allowedOrigins = parseAllowedOrigins({
  orbitAllowedOrigins: process.env.ORBIT_ALLOWED_ORIGINS,
  railwayPublicDomain: process.env.RAILWAY_PUBLIC_DOMAIN,
})

/** @type {import('next').NextConfig} */
const nextConfig = {
  allowedDevOrigins: allowedOrigins,
  experimental: {
    serverActions: {
      allowedOrigins,
    },
  },
}

export default nextConfig
