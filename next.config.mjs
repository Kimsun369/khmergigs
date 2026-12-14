/** @type {import('next').NextConfig} */
const nextConfig = {
  // KG_APP_ENV is non-secret and is needed by client-side URL/Worker guards.
  env: {
    KG_APP_ENV: process.env.KG_APP_ENV ?? "",
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
}

export default nextConfig
