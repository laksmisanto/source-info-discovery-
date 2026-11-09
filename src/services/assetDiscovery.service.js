
const axios = require("axios");
const cheerio = require("cheerio");

const discoverAssets = async (websiteUrl) => {
  const response = await axios.get(websiteUrl, {
    timeout: 15000,
    maxRedirects: 5,
    maxContentLength: 2 * 1024 * 1024,
    headers: {
      "User-Agent": "SIDE-DiscoveryBot/1.0",
      Accept: "text/html",
    },
  });

  const $ = cheerio.load(response.data);

  const baseUrl =
    response.request?.res?.responseUrl || websiteUrl;

  // Favicon discovery
  const faviconHref =
    $('link[rel~="icon"]').first().attr("href") ||
    $('link[rel~="shortcut"]').first().attr("href") ||
    "/favicon.ico";

  const faviconUrl = new URL(faviconHref, baseUrl).href;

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
            logoUrl = logo;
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
      url: logoUrl ? new URL(logoUrl, baseUrl).href : null,
      discoveredFrom: logoDiscoveredFrom,
      discoveredAt: new Date(),
    },
  };
};

module.exports = { discoverAssets };
