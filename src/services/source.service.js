const Source = require('../models/source.model');
const websiteDiscoveryService = require('./websiteDiscovery.service');
const sitemapDiscoveryService = require('./sitemapDiscovery.service')
const feedDiscoveryService = require("./feedDiscovery.service");
const assetDiscoveryService = require("./assetDiscovery.service");
const articleDiscoveryService = require("./articleDiscovery.service");
const browserDiscoveryService = require("./browserDiscovery.service");

const browserFallbackEnabled = () =>
  browserDiscoveryService.getBrowserFallbackStatus().enabled;

const runApprovedBrowserFallback = async (operation, targetUrl, allowedOrigin) => {
  if (!browserFallbackEnabled()) return null;
  try {
    return await browserDiscoveryService.runBrowserFallback({
      operation,
      targetUrl,
      allowedOrigin,
    });
  } catch {
    return null;
  }
};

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

  if (error.code === "DISCOVERY_INVALID_SITEMAP") {
    return "INVALID_SITEMAP";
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
    const status = error.response.status;
    if (status === 403) return "UPSTREAM_FORBIDDEN";
    if (status === 404) return "UPSTREAM_NOT_FOUND";
    if (status === 429) return "UPSTREAM_RATE_LIMITED";
    if (status >= 500) return "UPSTREAM_SERVER_ERROR";
    return "UPSTREAM_HTTP_ERROR";
  }

  if (error.isAxiosError && error.code === "ERR_BAD_RESPONSE") {
    return "INVALID_UPSTREAM_RESPONSE";
  }

  if (error.isAxiosError && error.code === "ERR_NETWORK") {
    return "UPSTREAM_REQUEST_FAILED";
  }

  if (error.message === "Website did not return HTML") {
    return "INVALID_UPSTREAM_CONTENT";
  }

  if (error.code === "DISCOVERY_INVALID_ASSET_PAGE") {
    return "INVALID_UPSTREAM_CONTENT";
  }

  return null;
};

const createDiscoveryReport = ({
  status,
  discoveredCount,
  errors = [],
  results,
}) => ({
  status,
  discoveredCount,
  failedCount: errors.length,
  errors,
  results,
});

const createFailedDiscovery = (source, stage, error) => {
  const code = getUpstreamFailureCode(error);

  if (!code) {
    throw error;
  }

  return {
    source,
    discovery: createDiscoveryReport({
      status: "failed",
      discoveredCount: 0,
      errors: [{ stage, code }],
      results: null,
    }),
  };
};

// Create a new Source
const createSource = async(sourceData)=>{
  return await Source.create(sourceData);
};
// Get all sources
const getSources = async()=>{
  return await Source.find();
};

// Get source by ID
const getSourceById = async(sourceId)=>{
  return await Source.findById(sourceId);
};

// Update source by ID
const updateSource = async(sourceId, sourceData)=>{
  return await Source.findByIdAndUpdate(
    sourceId,
    sourceData,
    {
      new:true,
      runValidators: true
    }
  );
};

// Delete source by ID
const deleteSource = async(sourceId)=>{
  return await Source.findByIdAndDelete(sourceId);
};

// Discover website information and update the source
const discoverSourceWebsite = async (sourceId)=>{
  const source = await Source.findById(sourceId);
  if(!source){
    return null;
  }
  let websiteDiscovery;

  try {
    websiteDiscovery = await websiteDiscoveryService.discoverWebsite(source.site);
  } catch (error) {
    const eligible = error.code === "DISCOVERY_INVALID_HTML"
      || error.message === "Website did not return HTML";
    if (!eligible) {
      return createFailedDiscovery(source, "website", error);
    }

    const browserResult = await runApprovedBrowserFallback(
      "website_metadata",
      source.site,
      new URL(source.site).origin
    );
    if (!browserResult) {
      return createFailedDiscovery(source, "website", error);
    }
    websiteDiscovery = {
      title: browserResult.title,
      description: browserResult.description,
      canonicalUrl: browserResult.canonicalUrl,
      language: browserResult.language,
      discoveredAt: new Date(),
    };
  }

  if (!websiteDiscovery.title || !websiteDiscovery.description ||
      !websiteDiscovery.canonicalUrl || !websiteDiscovery.language) {
    const browserResult = await runApprovedBrowserFallback(
      "website_metadata",
      source.site,
      new URL(source.site).origin
    );
    if (browserResult) {
      websiteDiscovery = {
        title: websiteDiscovery.title || browserResult.title,
        description: websiteDiscovery.description || browserResult.description,
        canonicalUrl: websiteDiscovery.canonicalUrl || browserResult.canonicalUrl,
        language: websiteDiscovery.language || browserResult.language,
        discoveredAt: websiteDiscovery.discoveredAt || new Date(),
      };
    }
  }

  source.discovery.website = websiteDiscovery;
  await source.save();
  return {
    source,
    discovery: createDiscoveryReport({
      status: "success",
      discoveredCount: 1,
      results: websiteDiscovery,
    }),
  };
}

// Discover source feed

const discoverSourceFeeds = async (sourceId) => {
  const source = await Source.findById(sourceId);

  if (!source) {
    return null;
  }

  let feedResult;

  try {
    feedResult = await feedDiscoveryService.discoverFeeds(source.site);
  } catch (error) {
    return createFailedDiscovery(source, "feeds", error);
  }

  if (feedResult.feeds.length === 0 && feedResult.errors.length > 0) {
    const browserResult = await runApprovedBrowserFallback(
      "feed_discovery",
      source.site,
      new URL(source.site).origin
    );
    if (browserResult?.feedLinks?.length) {
      const browserFeeds = [];
      for (const feedUrl of browserResult.feedLinks.slice(0, 10)) {
        try {
          const metadata = await feedDiscoveryService.validateFeed(feedUrl);
          browserFeeds.push({
            url: feedUrl,
            type: feedUrl.toLowerCase().includes("atom") ? "atom" : "rss",
            ...metadata,
            discoveredAt: new Date(),
          });
        } catch {
          // Preserve HTTP discovery errors and skip unusable browser candidates.
        }
      }
      if (browserFeeds.length > 0) {
        feedResult = {
          ...feedResult,
          feeds: browserFeeds,
          candidateCount: browserFeeds.length,
          errors: feedResult.errors,
        };
      }
    }
  }

  const status =
    feedResult.errors.length === 0
      ? "success"
      : feedResult.feeds.length > 0
        ? "partial"
        : "failed";

  if (status === "success") {
    source.set("discovery.feeds", feedResult.feeds);
    await source.save();
  }

  return {
    source,
    discovery: createDiscoveryReport({
      status,
      discoveredCount: feedResult.feeds.length,
      errors: feedResult.errors,
      results: feedResult.feeds,
    }),
  };
};

// Discover source sitemap
  const discoverSourceSitemaps = async (sourceId)=>{
    const source = await Source.findById(sourceId);

    if(!source){
      return null;
    }
    // Discover robots.txt
    let robots;

    try {
      robots = await sitemapDiscoveryService.discoverRobots(source.site);
    } catch (error) {
      return createFailedDiscovery(source, "robots", error);
    }

    // Discover sitemap candidate URLs
    const sitemapUrls = sitemapDiscoveryService.discoverSitemapUrls(
      robots.content,
      source.site,
      robots.url
    );
    const discoveredSitemaps = [];
    const errors = [];

    if (robots.failureCode) {
      errors.push({
        stage: "robots",
        code: robots.failureCode,
      });
    }

    // Inspect each sitemap candidate
    for (const sitemapUrl of sitemapUrls) {
      try {
        const sitemapType = await sitemapDiscoveryService.inspectSitemap(
          sitemapUrl
        );
        discoveredSitemaps.push({
          url: sitemapUrl,
          type: sitemapType,
          discoveredFrom: sitemapUrl === new URL("/sitemap.xml", source.site).href ? 'conventional' : 'robots.txt',
          discoveredAt: new Date(),
        });
      } catch (error) {
        const code = sitemapDiscoveryService.getUpstreamFailureCode(error);

        if (!code) {
          throw error;
        }

        errors.push({
          stage: "sitemap",
          code,
        });
      }
    }

    const successfulSteps =
      (robots.status === "available" ? 1 : 0) + discoveredSitemaps.length;
    const status =
      errors.length === 0
        ? "success"
        : successfulSteps > 0
          ? "partial"
          : "failed";
    const results = {
      robots: {
        url: robots.url,
        status: robots.status,
        discoveredAt: robots.discoveredAt,
      },
      sitemaps: discoveredSitemaps,
    };

    if (status === "success") {
      source.set("discovery.robots", results.robots);
      source.set("discovery.sitemaps", discoveredSitemaps);
      await source.save();
    }

    return {
      source,
      discovery: createDiscoveryReport({
        status,
        discoveredCount: discoveredSitemaps.length,
        errors,
        results,
      }),
    };

  } // discover Source Sitemaps end


const discoverSourceAssets = async (sourceId) => {
  const source = await Source.findById(sourceId);

  if (!source) {
    return null;
  }

  let assets;

  try {
    assets = await assetDiscoveryService.discoverAssets(source.site);
  } catch (error) {
    const eligible = error.code === "DISCOVERY_INVALID_ASSET_PAGE";
    if (!eligible) {
      return createFailedDiscovery(source, "assets", error);
    }
    assets = null;
  }

  if (!assets) {
    const browserResult = await runApprovedBrowserFallback(
      "asset_discovery",
      source.site,
      new URL(source.site).origin
    );
    assets = browserResult
      ? {
          favicon: {
            url: browserResult.faviconUrl,
            discoveredFrom: browserResult.faviconUrl ? "browser" : null,
            discoveredAt: new Date(),
          },
          logo: {
            url: browserResult.logoUrl,
            discoveredFrom: browserResult.logoUrl ? "browser" : null,
            discoveredAt: new Date(),
          },
        }
      : null;
  } else if (!assets.logo?.url) {
    const browserResult = await runApprovedBrowserFallback(
      "asset_discovery",
      source.site,
      new URL(source.site).origin
    );
    if (browserResult?.logoUrl) {
      assets = {
        ...assets,
        logo: {
          url: browserResult.logoUrl,
          discoveredFrom: "browser",
          discoveredAt: new Date(),
        },
      };
    }
  }

  if (!assets) {
    return createFailedDiscovery(
      source,
      "assets",
      Object.assign(
        new Error("Asset discovery did not return HTML"),
        { code: "DISCOVERY_INVALID_ASSET_PAGE" }
      )
    );
  }

  source.set("discovery.assets", assets);

  await source.save();
  return {
    source,
    discovery: createDiscoveryReport({
      status: "success",
      discoveredCount: 1,
      results: assets,
    }),
  };
};

const discoverSourceArticles = async (sourceId) => {
  const source = await Source.findById(sourceId);
  if (!source) {
    return null;
  }

  let articleResult;
  try {
    articleResult = await articleDiscoveryService.discoverArticles(source);
  } catch (error) {
    return createFailedDiscovery(source, "articles", error);
  }

  if (
    articleResult.status !== "failed" &&
    articleResult.latest.length === 0 &&
    articleResult.candidateCount === 0
  ) {
    const browserResult = await runApprovedBrowserFallback(
      "article_url_discovery",
      source.site,
      new URL(source.site).origin
    );
    if (browserResult?.articleUrls?.length) {
      const now = new Date();
      articleResult = {
        ...articleResult,
        status: "partial",
        latest: browserResult.articleUrls.map((url) => ({
          url,
          canonicalUrl: null,
          title: null,
          publishedAt: null,
          dateSource: null,
          discoveredFrom: "browser",
        })),
        patterns: [],
        candidateCount: browserResult.articleUrls.length,
        errors: [
          ...(articleResult.errors || []),
          { stage: "article_browser_fallback", code: "BROWSER_PARTIAL_RESULTS" },
        ],
        discoveredAt: now,
      };
    }
  }

  if (
    !articleResult ||
    !["success", "partial", "failed"].includes(articleResult.status) ||
    !Array.isArray(articleResult.latest) ||
    !Array.isArray(articleResult.patterns) ||
    !Array.isArray(articleResult.errors) ||
    !Number.isInteger(articleResult.candidateCount) ||
    articleResult.candidateCount < 0 ||
    !(articleResult.discoveredAt instanceof Date) ||
    Number.isNaN(articleResult.discoveredAt.getTime())
  ) {
    throw new TypeError("Article discovery returned an invalid result");
  }

  const shouldPersist =
    articleResult.status === "success" ||
    (articleResult.status === "partial" && articleResult.latest.length > 0);

  const results =
    articleResult.status === "failed"
      ? null
      : {
          latest: articleResult.latest,
          patterns: articleResult.patterns,
          candidateCount: articleResult.candidateCount,
          discoveredAt: articleResult.discoveredAt,
          snapshotPersisted: shouldPersist,
        };

  if (shouldPersist) {
    source.set("discovery.articles", {
      status: articleResult.status,
      discoveredAt: articleResult.discoveredAt,
      latest: articleResult.latest,
      patterns: articleResult.patterns,
    });
    await source.save();
  }

  return {
    source,
    discovery: createDiscoveryReport({
      status: articleResult.status,
      discoveredCount: articleResult.latest.length,
      errors: articleResult.errors,
      results,
    }),
  };
};



module.exports = {
  createSource,
  getSources,
  getSourceById,
  updateSource,
  deleteSource,
  discoverSourceWebsite,
  discoverSourceFeeds,
  discoverSourceSitemaps,
  discoverSourceAssets,
  discoverSourceArticles,
}
