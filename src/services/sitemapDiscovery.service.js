
const { XMLParser } = require("fast-xml-parser");
const { safeHttpGet } = require("../utils/safeHttpRequest");

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: false,
});
const SITEMAP_SIZE_LIMIT = 20 * 1024 * 1024;
const SITEMAP_REQUEST_TIMEOUT = 30000;
const networkFailureCodes = {
  ECONNABORTED: "REQUEST_TIMEOUT",
  ETIMEDOUT: "REQUEST_TIMEOUT",
  ENOTFOUND: "DNS_FAILURE",
  EAI_AGAIN: "DNS_FAILURE",
  ECONNREFUSED: "UPSTREAM_CONNECTION_FAILED",
  ECONNRESET: "UPSTREAM_CONNECTION_FAILED",
  EHOSTUNREACH: "UPSTREAM_CONNECTION_FAILED",
  ENETUNREACH: "UPSTREAM_CONNECTION_FAILED",
  EPIPE: "UPSTREAM_CONNECTION_FAILED",
  ERR_TLS_CERT_ALTNAME_INVALID: "TLS_VALIDATION_FAILED",
  CERT_HAS_EXPIRED: "TLS_VALIDATION_FAILED",
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: "TLS_VALIDATION_FAILED",
};

const getUpstreamFailureCode = (error) => {
  if (error.code === "DISCOVERY_INVALID_SITEMAP") {
    return "INVALID_SITEMAP";
  }

  if (error.code === "ERR_SSRF_BLOCKED") {
    return "DESTINATION_BLOCKED";
  }

  if (error.code === "ERR_OUTBOUND_DNS") {
    return "DNS_FAILURE";
  }

  if (error.code === "RESPONSE_SIZE_LIMIT_EXCEEDED") {
    return "RESPONSE_SIZE_LIMIT_EXCEEDED";
  }

  if (Object.hasOwn(networkFailureCodes, error.code)) {
    return networkFailureCodes[error.code];
  }

  if (error.code === "ERR_FR_TOO_MANY_REDIRECTS") {
    return "REDIRECT_LIMIT";
  }

  if (error.code === "ECONNABORTED" || error.code === "ETIMEDOUT") {
    return "REQUEST_TIMEOUT";
  }

  if (error.isAxiosError && error.response) {
    const status = error.response.status;
    if (status === 404) return "SITEMAP_NOT_FOUND";
    if (status === 410) return "SITEMAP_GONE";
    if (status === 403) return "SITEMAP_FORBIDDEN";
    if (status === 429) return "SITEMAP_RATE_LIMITED";
    if (status >= 500) return "SITEMAP_UPSTREAM_ERROR";
    return "UPSTREAM_HTTP_ERROR";
  }

  if (error.isAxiosError && error.code === "ERR_BAD_RESPONSE") {
    return "INVALID_UPSTREAM_RESPONSE";
  }

  if (error.isAxiosError && error.code === "ERR_NETWORK") {
    return "UPSTREAM_REQUEST_FAILED";
  }

  return null;
};

const fetchText = async (url) => {
  const response = await safeHttpGet(url, {
    timeout: SITEMAP_REQUEST_TIMEOUT,
    maxRedirects: 5,
    maxContentLength: SITEMAP_SIZE_LIMIT,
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
    const failureCode = getUpstreamFailureCode(error);

    if (!failureCode) {
      throw error;
    }

    return {
      url: robotsUrl,
      status: "unavailable",
      content: null,
      discoveredAt: new Date(),
      failureCode,
    };
  }
};

// 2. Find sitemap URLs
const discoverSitemapUrls = (robotsContent, websiteUrl, robotsUrl) => {
  const sitemapUrls = new Set();
  const declarationBaseUrl = robotsUrl || websiteUrl;
  let hasDeclaration = false;

  // Sitemap declarations from robots.txt
  if (robotsContent) {
    const lines = robotsContent.split(/\r?\n/);

    for (const line of lines) {
      const match = line.match(/^Sitemap:\s*(\S(?:.*\S)?)\s*$/i);

      if (match) {
        const declaredUrl = match[1].trim();
        if (/\s/.test(declaredUrl)) {
          continue;
        }
        try {
          const url = new URL(declaredUrl, declarationBaseUrl);
          if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) {
            sitemapUrls.add(url.href);
            hasDeclaration = true;
          }
        } catch {
          // Ignore malformed Sitemap declarations.
        }
      }
    }
  }

  // Conventional sitemap location
  const conventionalSitemap = new URL(
    "/sitemap.xml",
    websiteUrl
  ).href;

  if (!hasDeclaration) {
    sitemapUrls.add(conventionalSitemap);
  }

  return [...sitemapUrls];
};

const asArray = (value) => (value === undefined ? [] : Array.isArray(value) ? value : [value]);

const normalizeSitemapUrl = (value, baseUrl) => {
  if (typeof value !== "string") return null;
  try {
    let url;
    if (baseUrl) {
      url = new URL(value, baseUrl);
    } else {
      url = new URL(value);
    }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      return null;
    }
    url.hash = "";
    return url.href;
  } catch {
    if (baseUrl === undefined) {
      const error = new Error("Relative sitemap locations require an explicit base URL");
      error.code = "DISCOVERY_INVALID_SITEMAP";
      throw error;
    }
    return null;
  }
};

const parseSitemap = (xml, baseUrl) => {
  const parsed = xmlParser.parse(xml);

  if (Object.hasOwn(parsed, "sitemapindex")) {
    return {
      type: "sitemap_index",
      children: asArray(parsed.sitemapindex.sitemap)
        .map((sitemap) =>
          sitemap && typeof sitemap === "object"
            ? normalizeSitemapUrl(sitemap.loc, baseUrl)
            : null
        )
        .filter((url) => typeof url === "string"),
      entries: [],
    };
  }

  const urlset = parsed.urlset;

  if (Object.hasOwn(parsed, "urlset")) {
    const hasNewsNamespace = /<news:news(?:\s|>)/i.test(xml);
    const entries = asArray(urlset.url).map((entry) => {
      if (!entry || typeof entry !== "object") {
        return {
          url: null,
          lastModified: null,
          publicationDate: null,
          title: null,
        };
      }
      const news = entry["news:news"] || entry["news"];

      return {
        url: normalizeSitemapUrl(entry.loc, baseUrl),
        lastModified: typeof entry.lastmod === "string" ? entry.lastmod : null,
        publicationDate:
          typeof news?.["news:publication_date"] === "string"
            ? news["news:publication_date"]
            : typeof news?.publication_date === "string"
              ? news.publication_date
              : null,
        title:
          typeof news?.["news:title"] === "string"
            ? news["news:title"]
            : typeof news?.title === "string"
              ? news.title
              : null,
      };
    });

    return {
      type: hasNewsNamespace ? "news_sitemap" : "urlset",
      children: [],
      entries,
    };
  }

  const error = new Error("Invalid sitemap XML structure");
  error.code = "DISCOVERY_INVALID_SITEMAP";
  throw error;
};

const readSitemap = async (sitemapUrl) => {
  const xml = await fetchText(sitemapUrl);
  return parseSitemap(xml, sitemapUrl);
};

// 3. Inspect sitemap XML
const inspectSitemap = async (sitemapUrl) => {
  const sitemap = await readSitemap(sitemapUrl);
  return sitemap.type;
};

module.exports = {
  discoverRobots,
  discoverSitemapUrls,
  parseSitemap,
  readSitemap,
  inspectSitemap,
  getUpstreamFailureCode,
  SITEMAP_SIZE_LIMIT,
  SITEMAP_REQUEST_TIMEOUT,
};
