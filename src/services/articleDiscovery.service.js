const cheerio = require("cheerio");
const { safeHttpGet } = require("../utils/safeHttpRequest");
const feedDiscoveryService = require("./feedDiscovery.service");
const sitemapDiscoveryService = require("./sitemapDiscovery.service");

const HOMEPAGE_LIMIT = 8 * 1024 * 1024;
const ARTICLE_PAGE_LIMIT = 256 * 1024;
const MAX_SITEMAP_REQUESTS = 20;
const MAX_FEED_REQUESTS = 10;
const MAX_CANDIDATES = 100;
const MAX_ARTICLE_PAGE_REQUESTS = 20;
const MAX_LATEST_ARTICLES = 5;

const classifyFailure = (error) =>
  feedDiscoveryService.getUpstreamFailureCode(error) ||
  sitemapDiscoveryService.getUpstreamFailureCode(error) ||
  (error.code === "DISCOVERY_INVALID_ARTICLE_PAGE"
    ? "INVALID_ARTICLE_PAGE"
    : null);

const sourceDomain = (sourceUrl, configuredDomain) => {
  const hostname = new URL(sourceUrl).hostname.toLowerCase().replace(/^www\./, "");
  const domain = String(configuredDomain || hostname)
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  return domain;
};

const normalizeTitle = (value) => {
  if (typeof value !== "string") return null;
  const title = value.trim().slice(0, 500);
  return title || null;
};

const isSourceUrl = (value, domain) => {
  if (typeof value !== "string" || value.length > 2048) {
    return false;
  }
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
    return (
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      (hostname === domain || hostname.endsWith(`.${domain}`))
    );
  } catch {
    return false;
  }
};

const parseDate = (value) => {
  if (typeof value !== "string" && !(value instanceof Date)) {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const addCandidate = (candidates, candidate, domain) => {
  if (
    candidates.length >= MAX_CANDIDATES ||
    !candidate ||
    !isSourceUrl(candidate.url, domain)
  ) {
    return;
  }

  const url = new URL(candidate.url).href;
  const existing = candidates.find((item) => item.url === url);
  if (existing) {
    if (!existing.title && candidate.title) existing.title = candidate.title;
    if (!existing.publishedAt && candidate.publishedAt) {
      existing.publishedAt = candidate.publishedAt;
      existing.dateSource = candidate.dateSource;
    }
    return;
  }

  candidates.push({ ...candidate, url });
};

const parseJsonLd = ($) => {
  const articles = [];
  const visit = (value) => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!value || typeof value !== "object") return;
    const type = (Array.isArray(value["@type"])
      ? value["@type"]
      : [value["@type"]]
    ).map((entry) =>
      String(entry || "")
        .toLowerCase()
        .split(/[\/#]/)
        .pop()
    );
    if (
      type.some((entry) =>
        ["article", "newsarticle", "blogposting", "reportage"].includes(entry)
      )
    ) {
      articles.push(value);
    }
    Object.values(value).forEach(visit);
  };

  $('script[type="application/ld+json"]').each((_, script) => {
    try {
      visit(JSON.parse($(script).contents().text()));
    } catch {
      // Malformed optional JSON-LD does not invalidate otherwise usable metadata.
    }
  });
  return articles;
};

const discoverArticlePage = async (url, domain) => {
  const response = await safeHttpGet(url, {
    timeout: 10000,
    maxRedirects: 5,
    maxContentLength: ARTICLE_PAGE_LIMIT,
    responseType: "text",
    headers: {
      "User-Agent": "SIDE-DiscoveryBot/1.0",
      Accept: "text/html",
      Range: `bytes=0-${ARTICLE_PAGE_LIMIT - 1}`,
    },
  });
  const contentType = response.headers["content-type"] || "";
  if (!contentType.toLowerCase().includes("text/html")) {
    const error = new Error("Article page did not return HTML");
    error.code = "DISCOVERY_INVALID_ARTICLE_PAGE";
    throw error;
  }
  if (!isSourceUrl(response.finalUrl, domain)) {
    const error = new Error("Article page redirected outside the source domain");
    error.code = "DISCOVERY_INVALID_ARTICLE_PAGE";
    throw error;
  }

  const $ = cheerio.load(response.data);
  const jsonLd = parseJsonLd($).find((article) =>
    parseDate(article.datePublished || article.dateCreated)
  );
  const publishedValue =
    jsonLd?.datePublished ||
    jsonLd?.dateCreated ||
    $('meta[property="article:published_time"]').attr("content") ||
    $('meta[name="date"]').attr("content") ||
    $('[itemprop="datePublished"]').attr("content") ||
    null;
  const canonicalHref = $('link[rel="canonical"]').first().attr("href");
  let canonicalUrl = null;
  if (canonicalHref) {
    try {
      const resolved = new URL(canonicalHref, response.finalUrl).href;
      if (isSourceUrl(resolved, domain)) {
        canonicalUrl = resolved;
      }
    } catch {
      canonicalUrl = null;
    }
  }

  return {
    finalUrl: response.finalUrl,
    canonicalUrl,
    title:
      (jsonLd?.headline || jsonLd?.name || "").toString().trim() ||
      $('meta[property="og:title"]').attr("content")?.trim() ||
      $("title").first().text().trim() ||
      null,
    publishedAt: parseDate(publishedValue),
    dateSource: jsonLd
      ? "json_ld"
      : publishedValue
        ? "article_metadata"
        : null,
  };
};

const extractHomepageCandidates = (html, baseUrl, domain) => {
  const candidates = [];
  const $ = cheerio.load(html);
  $("a[href]").each((_, anchor) => {
    if (candidates.length >= 50) return false;
    const href = $(anchor).attr("href");
    try {
      const url = new URL(href, baseUrl);
      if (!isSourceUrl(url.href, domain)) return;
      url.hash = "";
      addCandidate(
        candidates,
        {
          url: url.href,
          title: $(anchor).text().trim() || null,
          publishedAt: null,
          dateSource: null,
          discoveredFrom: "homepage",
        },
        domain
      );
    } catch {
      return;
    }
  });
  return candidates;
};

const discoverSitemapCandidates = async (source, domain, errors) => {
  let robots;
  try {
    robots = await sitemapDiscoveryService.discoverRobots(source.site);
  } catch (error) {
    const code = classifyFailure(error);
    if (!code) throw error;
    errors.push({ stage: "robots", code });
    robots = { content: null, status: "unavailable" };
  }
  if (robots.failureCode) {
    errors.push({ stage: "robots", code: robots.failureCode });
  }

  const queue = sitemapDiscoveryService.discoverSitemapUrls(
    robots.content,
    source.site
  );
  const seen = new Set();
  const candidates = [];
  let requests = 0;
  let successfulRequests = 0;

  while (queue.length && requests < MAX_SITEMAP_REQUESTS) {
    const sitemapUrl = queue.shift();
    if (seen.has(sitemapUrl)) continue;
    seen.add(sitemapUrl);
    requests += 1;
    try {
      const sitemap = await sitemapDiscoveryService.readSitemap(sitemapUrl);
      successfulRequests += 1;
      if (sitemap.type === "sitemap_index") {
        for (const child of sitemap.children) {
          if (!seen.has(child) && queue.length + requests < MAX_SITEMAP_REQUESTS) {
            queue.push(child);
          }
        }
        continue;
      }

      for (const entry of sitemap.entries) {
        if (candidates.length >= MAX_CANDIDATES) break;
        addCandidate(
          candidates,
          {
            url: entry.url,
            title: entry.title,
            publishedAt:
              parseDate(entry.publicationDate)?.toISOString() || null,
            dateSource: entry.publicationDate ? "news_sitemap" : null,
            discoveredFrom:
              sitemap.type === "news_sitemap" ? "news_sitemap" : "sitemap",
          },
          domain
        );
      }
    } catch (error) {
      const code = classifyFailure(error);
      if (!code) throw error;
      errors.push({ stage: "sitemap", code });
    }
  }
  return { candidates, successfulRequests, robots };
};

const inferPatterns = (articles, discoveredAt) => {
  const groups = new Map();
  for (const article of articles) {
    const url = new URL(article.canonicalUrl || article.url);
    const segments = url.pathname.split("/").filter(Boolean);
    if (!segments.length) continue;
    const key = `${url.origin}:${segments.length}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ url, segments });
  }

  const patterns = [];
  for (const group of groups.values()) {
    const unique = [...new Map(group.map((item) => [item.url.href, item])).values()];
    if (unique.length < 2) continue;
    const template = unique[0].segments.map((segment, index) =>
      unique.every((item) => item.segments[index] === segment) ? segment : "{segment}"
    );
    if (
      !template.some((segment) => segment === "{segment}") ||
      !template.some((segment) => segment !== "{segment}")
    ) {
      continue;
    }
    const origin = unique[0].url.origin;
    const regexPath = template
      .map((segment) =>
        segment === "{segment}"
          ? "[^/]+"
          : segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      )
      .join("/");
    patterns.push({
      pattern: `${origin}/${template.join("/")}`,
      regex: `^${origin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/${regexPath}/?$`,
      sampleCount: unique.length,
      confidence: unique.length >= 5 ? "high" : "medium",
      examples: unique.slice(0, 5).map((item) => item.url.href),
      discoveredAt,
    });
  }
  return patterns;
};

const discoverArticles = async (source) => {
  const errors = [];
  const domain = sourceDomain(source.site, source.domain);
  const candidates = [];
  let successfulOperations = 0;
  let feedCandidates = [];

  try {
    const response = await safeHttpGet(source.site, {
      timeout: 15000,
      maxRedirects: 5,
      maxContentLength: HOMEPAGE_LIMIT,
      responseType: "text",
      headers: {
        "User-Agent": "SIDE-DiscoveryBot/1.0",
        Accept: "text/html",
      },
    });
    if (!(response.headers["content-type"] || "").toLowerCase().includes("text/html")) {
      const error = new Error("Website did not return HTML");
      error.code = "DISCOVERY_INVALID_ARTICLE_PAGE";
      throw error;
    }
    if (!isSourceUrl(response.finalUrl, domain)) {
      const error = new Error("Website redirected outside the source domain");
      error.code = "DISCOVERY_INVALID_ARTICLE_PAGE";
      throw error;
    }
    successfulOperations += 1;
    const homepageCandidates = extractHomepageCandidates(
      response.data,
      response.finalUrl,
      domain
    );
    homepageCandidates.forEach((candidate) =>
      addCandidate(candidates, candidate, domain)
    );

    feedCandidates = feedDiscoveryService
      .extractFeedUrls(response.data, response.finalUrl)
      .slice(0, MAX_FEED_REQUESTS);
  } catch (error) {
    const code = classifyFailure(error);
    if (!code) throw error;
    errors.push({ stage: "homepage", code });
  }

  for (const feed of feedCandidates) {
    try {
      const entries = await feedDiscoveryService.discoverFeedArticleEntries(
        feed.url,
        feed.type
      );
      successfulOperations += 1;
      entries.forEach((entry) =>
        addCandidate(
          candidates,
          {
            ...entry,
            publishedAt: parseDate(entry.publishedAt)?.toISOString() || null,
            discoveredFrom: feed.type,
          },
          domain
        )
      );
    } catch (error) {
      const code = classifyFailure(error);
      if (!code) throw error;
      errors.push({ stage: "feed", code });
    }
  }

  const sitemapResult = await discoverSitemapCandidates(source, domain, errors);
  successfulOperations += sitemapResult.successfulRequests;
  if (sitemapResult.robots.status === "available") {
    successfulOperations += 1;
  }
  sitemapResult.candidates.forEach((candidate) =>
    addCandidate(candidates, candidate, domain)
  );

  const discoveredAt = new Date();
  const articles = [];
  let pageRequests = 0;
  for (const candidate of candidates) {
    if (articles.length >= MAX_CANDIDATES) break;
    let page = null;
    if (pageRequests < MAX_ARTICLE_PAGE_REQUESTS) {
      pageRequests += 1;
      try {
        page = await discoverArticlePage(candidate.url, domain);
        successfulOperations += 1;
      } catch (error) {
        const code = classifyFailure(error);
        if (!code) throw error;
        errors.push({ stage: "article_page", code });
      }
    }

    const publishedAt =
      page?.publishedAt || parseDate(candidate.publishedAt);
    if (!publishedAt || publishedAt > discoveredAt) continue;
    const finalUrl =
      page?.finalUrl && isSourceUrl(page.finalUrl, domain)
        ? page.finalUrl
        : candidate.url;
    const canonicalUrl =
      page?.canonicalUrl && isSourceUrl(page.canonicalUrl, domain)
        ? page.canonicalUrl
        : null;
    const articleUrl = canonicalUrl || finalUrl;
    if (articles.some((article) => article.url === articleUrl)) continue;
    articles.push({
      url: articleUrl,
      canonicalUrl,
      title: normalizeTitle(page?.title || candidate.title),
      publishedAt,
      dateSource: page?.dateSource || candidate.dateSource || "article_metadata",
      discoveredFrom: candidate.discoveredFrom || "homepage",
    });
  }

  articles.sort((left, right) => right.publishedAt - left.publishedAt);
  const latest = articles.slice(0, MAX_LATEST_ARTICLES);
  const patterns = inferPatterns(latest, discoveredAt);
  const status =
    errors.length === 0
      ? "success"
      : successfulOperations > 0
        ? "partial"
        : "failed";

  return {
    status,
    discoveredAt,
    latest,
    patterns,
    candidateCount: candidates.length,
    errors,
  };
};

module.exports = {
  discoverArticles,
  inferPatterns,
  constants: {
    HOMEPAGE_LIMIT,
    ARTICLE_PAGE_LIMIT,
    MAX_SITEMAP_REQUESTS,
    MAX_FEED_REQUESTS,
    MAX_CANDIDATES,
    MAX_ARTICLE_PAGE_REQUESTS,
    MAX_LATEST_ARTICLES,
  },
};
