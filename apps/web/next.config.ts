import { readWebConfig } from "@repo/config";
import type { NextConfig } from "next";

const { API_ORIGIN } = readWebConfig(process.env);

const config: NextConfig = {
  devIndicators: false,
  experimental: { proxyTimeout: 115_000 },
  logging: {
    incomingRequests: {
      ignore: [
        /^\/api\/auth\//,
        /^\/api\/v1\/github\/(callback|installed)/,
        /^\/api\/v1\/workspaces\/[^/]+\/projects\/[^/]+\/business-context\/callback/,
        /^\/start\?.*handoff=/,
        /^\/api\/oauth\//,
        /^\/agents\/consent/,
        /^\/api\/integrations\/(google|slack)\/callback/,
      ],
    },
  },
  async headers() {
    return [
      {
        source: "/agents/consent",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: "/.well-known/oauth-authorization-server",
        destination: `${API_ORIGIN}/.well-known/oauth-authorization-server`,
      },
      {
        source: "/.well-known/oauth-protected-resource/:path*",
        destination: `${API_ORIGIN}/.well-known/oauth-protected-resource/:path*`,
      },
      { source: "/api/:path*", destination: `${API_ORIGIN}/api/:path*` },
    ];
  },
};

export default config;
