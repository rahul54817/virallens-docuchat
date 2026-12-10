import type { NextConfig } from "next";

// Where the Next.js server forwards /api/* requests. Server-side only: the browser always calls
// its own origin, so auth cookies stay first-party and the backend never needs to be public.
// Read when the config loads (dev start / build), so Docker passes it as a build argument.
const backendUrl = process.env.BACKEND_INTERNAL_URL ?? "http://localhost:4000";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Self-contained server bundle for a small production Docker image.
  output: "standalone",
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${backendUrl}/api/:path*` }];
  },
};

export default nextConfig;
