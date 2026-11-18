
const cheerio = require("cheerio");
const { safeHttpGet } = require("../utils/safeHttpRequest");
const { isHtmlMediaType } = require("../utils/normalize");

const discoverAssets = async (websiteUrl) => {
  const response = await safeHttpGet(websiteUrl, {
    timeout: 15000,
    maxRedirects: 5,
    maxContentLength: 8 * 1024 * 1024,
    headers: {
      "User-Agent": "SIDE-DiscoveryBot/1.0",
      Accept: "text/html",
    },
  });

  const contentType = response.headers?.["content-type"];
  if (contentType && !isHtmlMediaType(contentType)) {
    const error = new Error("Asset discovery did not return HTML");
    error.code = "DISCOVERY_INVALID_ASSET_PAGE";
    throw error;
  }

  const $ = cheerio.load(response.data);

  const baseUrl = response.finalUrl;
  const resolveAssetUrl = (value) => {
    if (typeof value !== "string" || !value.trim()) return null;
    try {
      const url = new URL(value, baseUrl);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
        return null;
      }
      url.hash = "";
      return url.href;
    } catch {
      return null;
    }
  };

  // Favicon discovery
  const faviconHref =
    $('link[rel~="icon"]').first().attr("href") ||
    $('link[rel~="shortcut"]').first().attr("href") ||
    "/favicon.ico";

  const faviconUrl = resolveAssetUrl(faviconHref);

  // Logo discovery
  let logoUrl =
    $('meta[property="og:logo"]').attr("content") ||
    $('meta[name="og:logo"]').attr("content") ||
    null;

  let logoDiscoveredFrom = logoUrl ? "og:logo" : null;

  // Organization structured data
  if (!logoUrl) {
    $('script[type="application/ld+json"]').each((index, element) => {
      try {
        const data = JSON.parse($(element).html());

        const organizationTypes = [
          "Organization",
          "NewsMediaOrganization",
        ];

        const isOrganization =
          organizationTypes.includes(data["@type"]) ||
          (Array.isArray(data["@type"]) &&
            data["@type"].some((type) =>
              organizationTypes.includes(type)
            ));

        if (isOrganization && data.logo) {
          const logo = typeof data.logo === "string"
            ? data.logo
            : data.logo.url;

          if (logo) {
            logoUrl = resolveAssetUrl(logo);
            logoDiscoveredFrom = "structured_data";
          }
        }
      } catch (error) {
        // Ignore invalid JSON-LD.
      }
    });
  }

  return {
    favicon: {
      url: faviconUrl,
      discoveredFrom: faviconHref === "/favicon.ico"
        ? "fallback"
        : "html",
      discoveredAt: new Date(),
    },

    logo: {
      url: resolveAssetUrl(logoUrl),
      discoveredFrom: logoDiscoveredFrom,
      discoveredAt: new Date(),
    },
  };
};

module.exports = { discoverAssets };
