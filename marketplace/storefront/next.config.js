const path = require("path")
const checkEnvVariables = require("./check-env-variables")

checkEnvVariables()

/**
 * Product image bucket (S3 / R2 / MinIO). Build-time args (BUILD_PLAN.md §7.2,
 * starter change 4; the starter read MEDUSA_CLOUD_S3_* instead).
 */
const S3_HOSTNAME = process.env.S3_IMAGE_HOSTNAME
const S3_PATHNAME = process.env.S3_IMAGE_PATHNAME

/**
 * @type {import('next').NextConfig}
 */
const nextConfig = {
  // Self-contained server for the Docker runtime stage (starter change 3).
  output: "standalone",
  // Trace from this app only, so .next/standalone/server.js sits at the
  // standalone root even if a parent folder holds another lockfile.
  outputFileTracingRoot: __dirname,
  // The client-safe place list (packages/kh-locations, BUILD_PLAN.md §4.6) is
  // a workspace link outside this app; Turbopack follows that one link only
  // (Next 16.4 docs: turbopack "Additional roots"). Its code is bundled, so
  // the standalone output still needs nothing outside this folder.
  experimental: {
    turbopackAdditionalRoots: {
      khLocations: { path: path.join(__dirname, "../../packages/kh-locations") },
    },
  },
  reactStrictMode: true,
  // No X-Powered-By header (pre-deploy audit E-A2).
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // No framing by other sites (clickjacking), no MIME sniffing, and
          // only the origin in the Referer sent to other sites (TASKS P1-30).
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ]
  },
  logging: {
    fetches: {
      fullUrl: true,
    },
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
    remotePatterns: [
      {
        protocol: "http",
        hostname: "localhost",
      },
      {
        protocol: "https",
        hostname: "*.s3.*.amazonaws.com",
      },
      {
        protocol: "https",
        hostname: "*.s3.amazonaws.com",
      },
      ...(S3_HOSTNAME && S3_PATHNAME
        ? [
            {
              protocol: "https",
              hostname: S3_HOSTNAME,
              pathname: S3_PATHNAME,
            },
          ]
        : []),
    ],
  },
}

module.exports = nextConfig
