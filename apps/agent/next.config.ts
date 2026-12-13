import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  async redirects() {
    const web = process.env.WORKOS_WEB_ORIGIN || "https://workos.zmzai.cloud";
    // Preserve bookmarks, query strings and public share tokens. APIs stay on this host.
    return [
      { source: "/", destination: web + "/", permanent: false },
      ...["quill", "fw"].map(prefix => ({
        source: "/" + prefix + "/:path*", destination: web + "/tasks/:path*", permanent: false,
      })),
      ...["artifacts", "audit", "automations", "connectors", "developers", "ipaas", "projects", "runs", "share", "skills", "webhooks", "tasks"].map(prefix => ({
        source: "/" + prefix + "/:path*", destination: web + "/" + prefix + "/:path*", permanent: false,
      })),
    ];
  },
  transpilePackages: ["@zmzai/db", "@zmzai/theme", "@zmzai/contracts"],
  webpack: (config) => {
    // The framework package's ESM source imports use .js extensions (NodeNext
    // style); map them back to .ts so webpack resolves the source directly.
    config.resolve.extensionAlias = {
      ...(config.resolve.extensionAlias ?? {}),
      ".js": [".ts", ".tsx", ".js"],
      ".mjs": [".mts", ".mjs"],
    };
    return config;
  },
};

export default nextConfig;
