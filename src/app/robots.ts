import type { MetadataRoute } from "next";

const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") || "http://localhost:3000";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/pre-book", "/call", "/privacy-policy", "/contact"],
        disallow: ["/doctor", "/admin", "/api", "/reception", "/pharmacy"],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
