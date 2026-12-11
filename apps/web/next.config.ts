import type { NextConfig } from 'next';

const apiPort = process.env.API_PORT ?? '4000';

const nextConfig: NextConfig = {
  // The shared package ships TypeScript source; let Next compile it.
  transpilePackages: ['@cwd/shared'],
  // The browser only ever talks to this origin. /api/* is proxied to Express, so the auth
  // cookie is first-party and SameSite=Lax just works, with no CORS in the browser.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `http://localhost:${apiPort}/api/:path*` }];
  },
  // Basic browser hardening for the pages: no framing (clickjacking), no MIME sniffing,
  // no referrer leaking document ids to other sites.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'same-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
  poweredByHeader: false,
  experimental: {
    // Answering waits for retrieval + LLM + verification; give the proxy room.
    proxyTimeout: 120_000,
    // Uploads are up to 20 MB; never truncate them if a proxy is added later.
    proxyClientMaxBodySize: '21mb',
  },
};

export default nextConfig;
