
const axios = require("axios");
const { XMLParser } = require("fast-xml-parser");

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: false,
});

const fetchText = async (url) => {
  const response = await axios.get(url, {
    timeout: 15000,
    maxRedirects: 5,
    maxContentLength: 2 * 1024 * 1024,
    responseType: "text",
    headers: {
      "User-Agent": "SIDE-DiscoveryBot/1.0",
      Accept: "text/plain, application/xml, text/xml",
    },
  });

  return response.data;
};

// 1. Discover robots.txt
const discoverRobots = async (websiteUrl) => {
  const website = new URL(websiteUrl);

  const robotsUrl = new URL("/robots.txt", website.origin).href;

  try {
    const content = await fetchText(robotsUrl);

    return {
      url: robotsUrl,
      status: "available",
      content,
      discoveredAt: new Date(),
    };
  } catch (error) {
    return {
      url: robotsUrl,
      status: "unavailable",
      content: null,
      discoveredAt: new Date(),
    };
  }
};

// 2. Find sitemap URLs
const discoverSitemapUrls = (robotsContent, websiteUrl) => {
  const sitemapUrls = new Set();

  // Sitemap declarations from robots.txt
  if (robotsContent) {
    const lines = robotsContent.split(/\r?\n/);

    for (const line of lines) {
      const match = line.match(/^Sitemap:\s*(.+)$/i);

      if (match) {
        sitemapUrls.add(match[1].trim());
      }
    }
  }

  // Conventional sitemap location
  const conventionalSitemap = new URL(
    "/sitemap.xml",
    websiteUrl
  ).href;

  sitemapUrls.add(conventionalSitemap);

  return [...sitemapUrls];
};

// 3. Inspect sitemap XML
const inspectSitemap = async (sitemapUrl) => {
  const xml = await fetchText(sitemapUrl);

  const parsed = xmlParser.parse(xml);

  if (parsed.sitemapindex) {
    return "sitemap_index";
  }

  const urlset = parsed.urlset;

  // if (urlset) {
  //   const hasNewsNamespace =
  //     Object.keys(urlset).some((key) =>
  //       key.startsWith("news:")
  //     );

  //   if (hasNewsNamespace) {
  //     return "news_sitemap";
  //   }

  //   return "urlset";
  // }

  /*=== update code if you face any conflict you can try upper code ===*/
  if (urlset) {
  const hasNewsNamespace =
    /<news:news(?:\s|>)/i.test(xml);
  if (hasNewsNamespace) {
    return "news_sitemap";
  }
  return "urlset";
}
  throw new Error("Invalid sitemap XML structure");
};

module.exports = {
  discoverRobots,
  discoverSitemapUrls,
  inspectSitemap,
};
