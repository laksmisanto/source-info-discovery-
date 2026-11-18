
const cheerio = require("cheerio");
const Parser = require("rss-parser");
const { safeHttpGet } = require("../utils/safeHttpRequest");
const { isHtmlMediaType } = require("../utils/normalize");

const parser = new Parser();
const MAX_FEED_CANDIDATES = 10;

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
  if (error.code === "DISCOVERY_INVALID_FEED") {
    return "INVALID_FEED";
  }
  if (error.code === "DISCOVERY_INVALID_HTML") {
    return "INVALID_UPSTREAM_CONTENT";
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

const extractFeedUrls = (html, baseUrl) => {
  const $ = cheerio.load(html);
  const feedUrls = [];

  $('link[rel="alternate"]').each((index, element) => {
    const type = $(element).attr("type") || "";
    const href = $(element).attr("href");

    if (
      href &&
      ["application/rss+xml", "application/atom+xml"].includes(type)
    ) {
      let feedUrl;
      try {
        const url = new URL(href, baseUrl);
        if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
          return;
        }
        url.hash = "";
        feedUrl = url.href;
      } catch {
        return;
      }

      feedUrls.push({
        url: feedUrl,
        type: type === "application/rss+xml" ? "rss" : "atom",
        title: $(element).attr("title")?.trim() || null,
      });
    }
  });

  return [...new Map(feedUrls.map((feed) => [feed.url, feed])).values()]
    .slice(0, MAX_FEED_CANDIDATES);
};

const discoverFeedUrls = async (websiteUrl) => {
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
    const error = new Error("Homepage did not return HTML");
    error.code = "DISCOVERY_INVALID_HTML";
    throw error;
  }

  return extractFeedUrls(response.data, response.finalUrl);
};

const parseFeed = async (feedUrl) => {
  const response = await safeHttpGet(feedUrl, {
    timeout: 15000,
    maxRedirects: 5,
    maxContentLength: 2 * 1024 * 1024,
    headers: {
      "User-Agent": "SIDE-DiscoveryBot/1.0",
      Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml",
    },
  });

  try {
    return await parser.parseString(response.data);
  } catch {
    const error = new Error("Feed content could not be parsed");
    error.code = "DISCOVERY_INVALID_FEED";
    throw error;
  }
};

const validateFeed = async (feedUrl) => {
  const feed = await parseFeed(feedUrl);

  return {
    title: feed.title || null,
    description: feed.description || null,
    siteUrl: feed.link || null,
  };
};

const discoverFeedArticleEntries = async (feedUrl, feedType) => {
  const feed = await parseFeed(feedUrl);

  return (feed.items || []).map((item) => {
    const publishedValue =
      item.isoDate || item.pubDate || item.published || item.updated || null;
    const dateSource = item.pubDate
      ? "rss_pub_date"
      : item.published
        ? "atom_published"
        : item.updated || item.isoDate
          ? feedType === "atom"
            ? "atom_updated"
            : "rss_iso_date"
          : null;

    return {
      url: item.link || null,
      title: item.title || null,
      publishedAt: publishedValue,
      dateSource,
      source: feedType,
    };
  });
};

const discoverFeeds = async (websiteUrl) => {
  const candidates = (await discoverFeedUrls(websiteUrl)).slice(0, MAX_FEED_CANDIDATES);

  const discoveredFeeds = [];
  const errors = [];

  for (const candidate of candidates) {
    try {
      const metadata = await validateFeed(candidate.url);

      discoveredFeeds.push({
        ...candidate,
        ...metadata,
        discoveredAt: new Date(),
      });
    } catch (error) {
      const code = getUpstreamFailureCode(error);

      if (!code) {
        throw error;
      }

      errors.push({
        stage: "feed",
        code,
      });
    }
  }

  return {
    feeds: discoveredFeeds,
    candidateCount: candidates.length,
    errors,
  };
};

module.exports = {
  discoverFeedUrls,
  extractFeedUrls,
  validateFeed,
  discoverFeedArticleEntries,
  discoverFeeds,
  MAX_FEED_CANDIDATES,
  getUpstreamFailureCode,
};
