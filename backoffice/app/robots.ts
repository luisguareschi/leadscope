import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/login",
        "/auth/",
        "/threads",
        "/knowledge",
        "/settings",
        "/billing",
        "/probar",
        "/admin",
        "/companies",
        "/metrics",
        "/integrations",
      ],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
