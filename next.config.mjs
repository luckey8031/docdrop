/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // Security Control #18: Disable public client-side source maps in production
  productionBrowserSourceMaps: false,
  images: {
    formats: ["image/webp", "image/avif"],
  },
  async redirects() {
    return [
      { source: "/book", destination: "/pre-book", statusCode: 301 },
      { source: "/triage", destination: "/call", statusCode: 301 },
      { source: "/voice", destination: "/call", statusCode: 301 },
      { source: "/dashboard", destination: "/doctor", statusCode: 301 },
      { source: "/privacy", destination: "/privacy-policy", statusCode: 301 },
    ];
  },
};

export default nextConfig;
