import path from "node:path";
import type { NextConfig } from "next";

const isVercel = Boolean(process.env.VERCEL);

const nextConfig: NextConfig = {
  // Production uses server.ts for WebSocket upgrades, not Next's generated
  // standalone server.
  // Build and dev must not share an output directory locally. `next build`
  // rewrites the chunk files a running `next dev` still holds references to,
  // and the dev server then dies with "Cannot find module './611.js'".
  // On Vercel (`VERCEL=1`), use the standard `.next` directory Vercel expects.
  distDir: process.env.NODE_ENV === "production" && !isVercel ? ".next-build" : ".next",

  // A stray package-lock.json in the home directory makes Next infer that as
  // the workspace root and trace the wrong files. Pin it to this project.
  outputFileTracingRoot: path.join(import.meta.dirname, "."),

  // `pg` opens TCP sockets, so it must stay a real Node module rather than be
  // traced and bundled into the server build.
  serverExternalPackages: ["pg"],
  typescript: { ignoreBuildErrors: false },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(self), geolocation=(self), microphone=(self), payment=(self)",
          },
          { key: "X-DNS-Prefetch-Control", value: "on" },
        ],
      },
    ];
  },
  experimental: {
    optimizePackageImports: ["lucide-react", "recharts", "motion"],
    serverActions: {
      allowedOrigins: [
        "*.onrender.com",
        "*.run.app",
        "*.vercel.app",
        "localhost:3000",
        "127.0.0.1:3000",
        ...(process.env.APP_DOMAIN ? [process.env.APP_DOMAIN] : []),
      ],
    },
  },
};

export default nextConfig;
