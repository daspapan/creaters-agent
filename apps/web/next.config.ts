import type { NextConfig } from "next";

/**
 * The browser only ever talks to the Next.js server (port 3000).
 * Requests to /api/* are forwarded to the TypeScript API (port 4000), so the
 * session cookie belongs to one origin and we avoid CORS problems.
 */
const apiUrl = process.env.API_URL ?? "http://localhost:4000";

const nextConfig: NextConfig = {
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiUrl}/:path*` }];
  },
};

export default nextConfig;
