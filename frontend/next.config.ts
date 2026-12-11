import type { NextConfig } from "next";

// Where the Next.js server forwards /api/* requests. Server-side only: the browser always calls
// its own origin, so auth cookies stay first-party and the backend never needs to be public.
// Read when the config loads (dev start / build), so Docker passes it as a build argument.
const backendUrl = process.env.BACKEND_INTERNAL_URL ?? "http://localhost:4000";

const isDev = process.env.NODE_ENV === "development";

// Content Security Policy without nonces (nonces would force every page to render dynamically).
// Scripts, styles, fonts and API calls all come from this origin; nothing may frame the app.
// 'unsafe-inline' scripts are needed for Next's inline bootstrap; 'unsafe-eval' only in dev (React
// debugging). See node_modules/next/dist/docs/app/guides/content-security-policy.md.
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
];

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
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${backendUrl}/api/:path*` }];
  },
};

export default nextConfig;
