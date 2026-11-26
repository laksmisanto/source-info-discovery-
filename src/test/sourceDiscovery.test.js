const assert = require("node:assert/strict");
const http = require("node:http");
const { after, afterEach, test } = require("node:test");
const express = require("express");
const Source = require("../models/source.model");
const sourceService = require("../services/source.service");
const feedDiscoveryService = require("../services/feedDiscovery.service");
const sitemapDiscoveryService = require("../services/sitemapDiscovery.service");
const websiteDiscoveryService = require("../services/websiteDiscovery.service");
const assetDiscoveryService = require("../services/assetDiscovery.service");
const browserDiscoveryService = require("../services/browserDiscovery.service");
const sourceController = require("../controllers/source.controller");
const errorHandler = require("../middleware/errorHandler");

const originalFindById = Source.findById;
const originalDiscoverFeeds = feedDiscoveryService.discoverFeeds;
const originalDiscoverRobots = sitemapDiscoveryService.discoverRobots;
const originalDiscoverSitemapUrls = sitemapDiscoveryService.discoverSitemapUrls;
const originalInspectSitemap = sitemapDiscoveryService.inspectSitemap;
const originalDiscoverWebsite = websiteDiscoveryService.discoverWebsite;
const originalDiscoverAssets = assetDiscoveryService.discoverAssets;
const originalRunBrowserFallback = browserDiscoveryService.runBrowserFallback;
const originalValidateFeed = feedDiscoveryService.validateFeed;
const originalControllerDiscoverFeeds = sourceService.discoverSourceFeeds;
const runningServers = new Set();
const originalBrowserDiscoveryEnabled = process.env.BROWSER_DISCOVERY_ENABLED;

const initialSnapshot = {
  website: {
    title: "Previously discovered",
    description: null,
    canonicalUrl: null,
    language: null,
    discoveredAt: new Date("2025-01-01T00:00:00.000Z"),
  },
  feeds: [
    {
      url: "https://old.example/feed.xml",
      type: "rss",
      title: "Previous feed",
      description: null,
      siteUrl: null,
      discoveredAt: new Date("2025-01-01T00:00:00.000Z"),
    },
  ],
  robots: {
    url: "https://source.example/robots.txt",
    status: "available",
    discoveredAt: new Date("2025-01-01T00:00:00.000Z"),
  },
  sitemaps: [
    {
      url: "https://old.example/sitemap.xml",
      type: "news_sitemap",
      discoveredFrom: "conventional",
      discoveredAt: new Date("2025-01-01T00:00:00.000Z"),
    },
  ],
  assets: {
    favicon: { url: "https://old.example/favicon.ico" },
    logo: { url: "https://old.example/logo.png" },
  },
};

let persistedSnapshot;
let saveCount;

const clone = (value) => structuredClone(value);

const createSourceDocument = () => {
  const document = {
    _id: "507f1f77bcf86cd799439011",
    site: "https://source.example",
    discovery: clone(persistedSnapshot),
    set(path, value) {
      const [parent, child] = path.split(".");
      this[parent][child] = value;
    },
    async save() {
      saveCount += 1;
      persistedSnapshot = clone(this.discovery);
    },
  };

  return document;
};

const installSourceDocument = () => {
  Source.findById = async () => createSourceDocument();
};

const startServer = async (app) => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  runningServers.add(server);
  return server;
};

const request = (server, path) =>
  new Promise((resolve, reject) => {
    http
      .get(
        {
          host: "127.0.0.1",
          port: server.address().port,
          path,
        },
        (res) => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => {
            body += chunk;
          });
          res.on("end", () =>
            resolve({ statusCode: res.statusCode, body: JSON.parse(body) })
          );
        }
      )
      .on("error", reject);
  });

afterEach(() => {
  Source.findById = originalFindById;
  feedDiscoveryService.discoverFeeds = originalDiscoverFeeds;
  sitemapDiscoveryService.discoverRobots = originalDiscoverRobots;
  sitemapDiscoveryService.discoverSitemapUrls = originalDiscoverSitemapUrls;
  sitemapDiscoveryService.inspectSitemap = originalInspectSitemap;
  websiteDiscoveryService.discoverWebsite = originalDiscoverWebsite;
  assetDiscoveryService.discoverAssets = originalDiscoverAssets;
  browserDiscoveryService.runBrowserFallback = originalRunBrowserFallback;
  feedDiscoveryService.validateFeed = originalValidateFeed;
  sourceService.discoverSourceFeeds = originalControllerDiscoverFeeds;
  if (originalBrowserDiscoveryEnabled === undefined) {
    delete process.env.BROWSER_DISCOVERY_ENABLED;
  } else {
    process.env.BROWSER_DISCOVERY_ENABLED = originalBrowserDiscoveryEnabled;
  }
  persistedSnapshot = clone(initialSnapshot);
  saveCount = 0;
});

after(async () => {
  await Promise.all(
    [...runningServers].map(
      (server) =>
        new Promise((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve()))
        )
    )
  );
});

test("website discovery merges enabled browser fallback only for missing fields", async () => {
  persistedSnapshot = clone(initialSnapshot);
  saveCount = 0;
  installSourceDocument();
  process.env.BROWSER_DISCOVERY_ENABLED = "true";
  websiteDiscoveryService.discoverWebsite = async () => ({
    title: "HTTP title",
    description: null,
    canonicalUrl: null,
    language: null,
    discoveredAt: new Date("2026-01-01T00:00:00.000Z"),
  });
  browserDiscoveryService.runBrowserFallback = async () => ({
    title: "Browser title",
    description: "Browser description",
    canonicalUrl: "https://other.example/story",
    language: "en",
  });

  const result = await sourceService.discoverSourceWebsite("source-id");

  assert.equal(saveCount, 1);
  assert.equal(result.source.discovery.website.title, "HTTP title");
  assert.equal(result.source.discovery.website.description, "Browser description");
  assert.equal(result.source.discovery.website.canonicalUrl, "https://other.example/story");
  assert.equal(result.source.discovery.website.language, "en");
});

test("network website failure does not invoke browser fallback", async () => {
  persistedSnapshot = clone(initialSnapshot);
  saveCount = 0;
  installSourceDocument();
  process.env.BROWSER_DISCOVERY_ENABLED = "true";
  websiteDiscoveryService.discoverWebsite = async () => {
    const error = new Error("request failed");
    error.code = "ECONNRESET";
    throw error;
  };
  browserDiscoveryService.runBrowserFallback = async () => {
    assert.fail("network failures must not start browser fallback");
  };

  const result = await sourceService.discoverSourceWebsite("source-id");
  assert.equal(result.discovery.status, "failed");
  assert.equal(saveCount, 0);
});

test("feed discovery can enrich zero HTTP feed results from browser fallback", async () => {
  persistedSnapshot = clone(initialSnapshot);
  saveCount = 0;
  installSourceDocument();
  process.env.BROWSER_DISCOVERY_ENABLED = "true";
  feedDiscoveryService.discoverFeeds = async () => ({
    feeds: [],
    candidateCount: 0,
    errors: [{ stage: "feed", code: "INVALID_UPSTREAM_RESPONSE" }],
  });
  browserDiscoveryService.runBrowserFallback = async () => ({
    feedLinks: ["https://source.example/feed.xml"],
  });
  feedDiscoveryService.validateFeed = async () => ({
    title: "Browser feed",
    description: null,
    siteUrl: "https://source.example",
  });

  const result = await sourceService.discoverSourceFeeds("source-id");

  assert.equal(saveCount, 0);
  assert.equal(result.discovery.status, "partial");
  assert.equal(result.discovery.results.length, 1);
  assert.equal(result.discovery.results[0].url, "https://source.example/feed.xml");
});

test("asset discovery merges browser fallback logo without replacing favicon", async () => {
  persistedSnapshot = clone(initialSnapshot);
  saveCount = 0;
  installSourceDocument();
  process.env.BROWSER_DISCOVERY_ENABLED = "true";
  assetDiscoveryService.discoverAssets = async () => ({
    favicon: { url: "https://source.example/favicon.ico", discoveredFrom: "html" },
    logo: { url: null, discoveredFrom: null },
  });
  browserDiscoveryService.runBrowserFallback = async () => ({
    faviconUrl: "https://source.example/browser-favicon.ico",
    logoUrl: "https://source.example/logo.png",
  });

  const result = await sourceService.discoverSourceAssets("source-id");

  assert.equal(saveCount, 1);
  assert.equal(result.source.discovery.assets.favicon.url, "https://source.example/favicon.ico");
  assert.equal(result.source.discovery.assets.logo.url, "https://source.example/logo.png");
  assert.equal(result.source.discovery.assets.logo.discoveredFrom, "browser");
});

test("complete feed discovery with results replaces the persisted snapshot", async () => {
  persistedSnapshot = clone(initialSnapshot);
  saveCount = 0;
  installSourceDocument();
  const discoveredFeeds = [
    {
      url: "https://source.example/feed.xml",
      type: "rss",
      title: "Current feed",
      description: null,
      siteUrl: null,
      discoveredAt: new Date("2026-01-01T00:00:00.000Z"),
    },
  ];
  feedDiscoveryService.discoverFeeds = async () => ({
    feeds: discoveredFeeds,
    candidateCount: 1,
    errors: [],
  });

  const result = await sourceService.discoverSourceFeeds("source-id");

  assert.equal(result.discovery.status, "success");
  assert.equal(result.discovery.discoveredCount, 1);
  assert.equal(result.discovery.failedCount, 0);
  assert.deepEqual(result.discovery.results, discoveredFeeds);
  assert.deepEqual(persistedSnapshot.feeds, discoveredFeeds);
  assert.equal(saveCount, 1);
});

test("completed feed discovery with zero candidates is success and replaces feeds with an empty list", async () => {
  persistedSnapshot = clone(initialSnapshot);
  saveCount = 0;
  installSourceDocument();
  feedDiscoveryService.discoverFeeds = async () => ({
    feeds: [],
    candidateCount: 0,
    errors: [],
  });

  const result = await sourceService.discoverSourceFeeds("source-id");

  assert.equal(result.discovery.status, "success");
  assert.equal(result.discovery.discoveredCount, 0);
  assert.deepEqual(result.discovery.results, []);
  assert.deepEqual(persistedSnapshot.feeds, []);
  assert.equal(saveCount, 1);
});

test("partial feed discovery returns current results separately and preserves the last snapshot", async () => {
  persistedSnapshot = clone(initialSnapshot);
  const previousFeeds = clone(persistedSnapshot.feeds);
  saveCount = 0;
  installSourceDocument();
  const currentFeeds = [{ url: "https://source.example/current.xml", type: "rss" }];
  const errors = [{ stage: "feed", code: "UPSTREAM_HTTP_ERROR" }];
  feedDiscoveryService.discoverFeeds = async () => ({
    feeds: currentFeeds,
    candidateCount: 2,
    errors,
  });

  const result = await sourceService.discoverSourceFeeds("source-id");

  assert.equal(result.discovery.status, "partial");
  assert.deepEqual(result.discovery.results, currentFeeds);
  assert.deepEqual(result.source.discovery.feeds, previousFeeds);
  assert.deepEqual(persistedSnapshot.feeds, previousFeeds);
  assert.equal(saveCount, 0);
});

test("complete upstream feed failure returns failed status and preserves the snapshot", async () => {
  persistedSnapshot = clone(initialSnapshot);
  const previousFeeds = clone(persistedSnapshot.feeds);
  saveCount = 0;
  installSourceDocument();
  feedDiscoveryService.discoverFeeds = async () => ({
    feeds: [],
    candidateCount: 2,
    errors: [
      { stage: "feed", code: "UPSTREAM_HTTP_ERROR" },
      { stage: "feed", code: "REQUEST_TIMEOUT" },
    ],
  });

  const result = await sourceService.discoverSourceFeeds("source-id");

  assert.equal(result.discovery.status, "failed");
  assert.equal(result.discovery.failedCount, 2);
  assert.deepEqual(result.discovery.results, []);
  assert.deepEqual(result.source.discovery.feeds, previousFeeds);
  assert.deepEqual(persistedSnapshot.feeds, previousFeeds);
  assert.equal(saveCount, 0);
});

test("unexpected feed implementation errors propagate instead of being called upstream failures", async () => {
  persistedSnapshot = clone(initialSnapshot);
  saveCount = 0;
  installSourceDocument();
  const error = new TypeError("Unexpected programming failure");
  feedDiscoveryService.discoverFeeds = async () => {
    throw error;
  };

  await assert.rejects(sourceService.discoverSourceFeeds("source-id"), error);
  assert.equal(saveCount, 0);
});

test("website upstream failures are sanitized and preserve the persisted snapshot", async () => {
  persistedSnapshot = clone(initialSnapshot);
  const previousWebsite = clone(persistedSnapshot.website);
  saveCount = 0;
  installSourceDocument();
  websiteDiscoveryService.discoverWebsite = async () => {
    const error = new Error("Axios error for https://secret.example/?token=private");
    error.isAxiosError = true;
    error.code = "ECONNRESET";
    throw error;
  };

  const result = await sourceService.discoverSourceWebsite("source-id");

  assert.equal(result.discovery.status, "failed");
  assert.deepEqual(result.discovery.errors, [
    { stage: "website", code: "UPSTREAM_CONNECTION_FAILED" },
  ]);
  assert.equal(JSON.stringify(result.discovery).includes("secret.example"), false);
  assert.equal(JSON.stringify(result.discovery).includes("private"), false);
  assert.deepEqual(result.source.discovery.website, previousWebsite);
  assert.deepEqual(persistedSnapshot.website, previousWebsite);
  assert.equal(saveCount, 0);
});

test("website HTTP failures report forbidden, missing, rate-limited, and server responses", async () => {
  persistedSnapshot = clone(initialSnapshot);
  saveCount = 0;
  installSourceDocument();

  for (const [status, code] of [
    [403, "UPSTREAM_FORBIDDEN"],
    [404, "UPSTREAM_NOT_FOUND"],
    [429, "UPSTREAM_RATE_LIMITED"],
    [503, "UPSTREAM_SERVER_ERROR"],
  ]) {
    websiteDiscoveryService.discoverWebsite = async () => {
      const error = new Error("Upstream HTTP failure");
      error.isAxiosError = true;
      error.response = { status };
      throw error;
    };

    const result = await sourceService.discoverSourceWebsite("source-id");

    assert.equal(result.discovery.status, "failed");
    assert.deepEqual(result.discovery.errors, [{ stage: "website", code }]);
  }

  assert.equal(saveCount, 0);
});

test("asset discovery with no optional logo is successful and persists its result", async () => {
  persistedSnapshot = clone(initialSnapshot);
  saveCount = 0;
  installSourceDocument();
  const assets = {
    favicon: { url: "https://source.example/favicon.ico", discoveredFrom: "fallback" },
    logo: { url: null, discoveredFrom: null },
  };
  assetDiscoveryService.discoverAssets = async () => assets;

  const result = await sourceService.discoverSourceAssets("source-id");

  assert.equal(result.discovery.status, "success");
  assert.deepEqual(result.discovery.results, assets);
  assert.deepEqual(persistedSnapshot.assets, assets);
  assert.equal(saveCount, 1);
});

test("asset response-size errors are sanitized in the discovery report", async () => {
  persistedSnapshot = clone(initialSnapshot);
  saveCount = 0;
  installSourceDocument();
  const app = express();
  app.get("/assets/:id", sourceController.discoverSourceAssets);
  app.use(errorHandler);
  const server = await startServer(app);

  assetDiscoveryService.discoverAssets = async () => {
    const error = new Error("maxContentLength size of 8388608 exceeded");
    error.code = "RESPONSE_SIZE_LIMIT_EXCEEDED";
    throw error;
  };

  const sizeLimitResponse = await request(
    server,
    "/assets/507f1f77bcf86cd799439011"
  );
  assert.equal(sizeLimitResponse.statusCode, 502);
  assert.deepEqual(sizeLimitResponse.body.discovery.errors, [
    { stage: "assets", code: "RESPONSE_SIZE_LIMIT_EXCEEDED" },
  ]);
  assert.equal(
    JSON.stringify(sizeLimitResponse.body).includes("maxContentLength"),
    false
  );
  assert.equal(saveCount, 0);

  assetDiscoveryService.discoverAssets = async () => {
    const error = new Error("upstream response could not be decoded");
    error.code = "ERR_BAD_RESPONSE";
    error.isAxiosError = true;
    throw error;
  };

  const invalidResponse = await request(
    server,
    "/assets/507f1f77bcf86cd799439011"
  );
  assert.equal(invalidResponse.statusCode, 502);
  assert.deepEqual(invalidResponse.body.discovery.errors, [
    { stage: "assets", code: "INVALID_UPSTREAM_RESPONSE" },
  ]);
  assert.equal(
    JSON.stringify(invalidResponse.body).includes("could not be decoded"),
    false
  );
});

test("partial sitemap discovery reports failed candidates and preserves the previous snapshot", async () => {
  persistedSnapshot = clone(initialSnapshot);
  const previousSitemaps = clone(persistedSnapshot.sitemaps);
  const previousRobots = clone(persistedSnapshot.robots);
  saveCount = 0;
  installSourceDocument();
  sitemapDiscoveryService.discoverRobots = async () => ({
    url: "https://source.example/robots.txt",
    status: "available",
    content: "Sitemap: https://source.example/good.xml",
    discoveredAt: new Date("2026-01-01T00:00:00.000Z"),
  });
  sitemapDiscoveryService.discoverSitemapUrls = () => [
    "https://source.example/good.xml",
    "https://source.example/bad.xml",
  ];
  sitemapDiscoveryService.inspectSitemap = async (url) => {
    if (url.endsWith("bad.xml")) {
      const error = new Error("raw URL and response details must not escape");
      error.code = "DISCOVERY_INVALID_SITEMAP";
      throw error;
    }
    return "news_sitemap";
  };

  const result = await sourceService.discoverSourceSitemaps("source-id");

  assert.equal(result.discovery.status, "partial");
  assert.equal(result.discovery.discoveredCount, 1);
  assert.deepEqual(result.discovery.errors, [
    { stage: "sitemap", code: "INVALID_SITEMAP" },
  ]);
  assert.equal(JSON.stringify(result.discovery).includes("bad.xml"), false);
  assert.deepEqual(result.discovery.results.sitemaps, [
    {
      url: "https://source.example/good.xml",
      type: "news_sitemap",
      discoveredFrom: "robots.txt",
      discoveredAt: result.discovery.results.sitemaps[0].discoveredAt,
    },
  ]);
  assert.deepEqual(result.source.discovery.sitemaps, previousSitemaps);
  assert.deepEqual(result.source.discovery.robots, previousRobots);
  assert.deepEqual(persistedSnapshot.sitemaps, previousSitemaps);
  assert.deepEqual(persistedSnapshot.robots, previousRobots);
  assert.equal(saveCount, 0);
});

test("complete sitemap discovery replaces the persisted sitemap snapshot", async () => {
  persistedSnapshot = clone(initialSnapshot);
  saveCount = 0;
  installSourceDocument();
  const discoveredAt = new Date("2026-01-01T00:00:00.000Z");
  sitemapDiscoveryService.discoverRobots = async () => ({
    url: "https://source.example/robots.txt",
    status: "available",
    content: null,
    discoveredAt,
  });
  sitemapDiscoveryService.discoverSitemapUrls = () => [
    "https://source.example/sitemap.xml",
  ];
  sitemapDiscoveryService.inspectSitemap = async () => "news_sitemap";

  const result = await sourceService.discoverSourceSitemaps("source-id");

  assert.equal(result.discovery.status, "success");
  assert.equal(result.discovery.failedCount, 0);
  assert.equal(result.source.discovery.sitemaps[0].url, "https://source.example/sitemap.xml");
  assert.deepEqual(
    persistedSnapshot.sitemaps.map(({ url, type }) => ({ url, type })),
    [{ url: "https://source.example/sitemap.xml", type: "news_sitemap" }]
  );
  assert.equal(persistedSnapshot.robots.status, "available");
  assert.equal(saveCount, 1);
});

test("complete sitemap upstream failure does not overwrite persisted data", async () => {
  persistedSnapshot = clone(initialSnapshot);
  const previousSnapshot = clone(persistedSnapshot);
  saveCount = 0;
  installSourceDocument();
  sitemapDiscoveryService.discoverRobots = async () => ({
    url: "https://source.example/robots.txt",
    status: "unavailable",
    content: null,
    discoveredAt: new Date(),
    failureCode: "UPSTREAM_HTTP_ERROR",
  });
  sitemapDiscoveryService.discoverSitemapUrls = () => [
    "https://source.example/sitemap.xml",
  ];
  sitemapDiscoveryService.inspectSitemap = async () => {
    const error = new Error("raw sitemap content");
    error.code = "DISCOVERY_INVALID_SITEMAP";
    throw error;
  };

  const result = await sourceService.discoverSourceSitemaps("source-id");

  assert.equal(result.discovery.status, "failed");
  assert.deepEqual(result.discovery.errors, [
    { stage: "robots", code: "UPSTREAM_HTTP_ERROR" },
    { stage: "sitemap", code: "INVALID_SITEMAP" },
  ]);
  assert.equal(JSON.stringify(result.discovery).includes("raw sitemap content"), false);
  assert.deepEqual(persistedSnapshot, previousSnapshot);
  assert.equal(saveCount, 0);
});

test("controller returns HTTP 502 for upstream failure and 200 with separate partial results", async () => {
  const app = express();
  app.get("/partial/:id", sourceController.discoverSourceFeeds);
  app.get("/failed/:id", sourceController.discoverSourceFeeds);
  app.use(errorHandler);
  const server = await startServer(app);
  const storedSource = { discovery: { feeds: clone(initialSnapshot.feeds) } };
  sourceService.discoverSourceFeeds = async (_id) => ({
    source: storedSource,
    discovery: {
      status: "partial",
      discoveredCount: 1,
      failedCount: 1,
      errors: [{ stage: "feed", code: "UPSTREAM_HTTP_ERROR" }],
      results: [{ url: "https://source.example/current.xml" }],
    },
  });

  const partial = await request(server, "/partial/507f1f77bcf86cd799439011");
  assert.equal(partial.statusCode, 200);
  assert.equal(partial.body.discovery.status, "partial");
  assert.deepEqual(
    partial.body.data.discovery.feeds,
    JSON.parse(JSON.stringify(storedSource.discovery.feeds))
  );
  assert.deepEqual(partial.body.discovery.results, [
    { url: "https://source.example/current.xml" },
  ]);

  sourceService.discoverSourceFeeds = async () => ({
    source: storedSource,
    discovery: {
      status: "failed",
      discoveredCount: 0,
      failedCount: 1,
      errors: [{ stage: "feeds", code: "REQUEST_TIMEOUT" }],
      results: null,
    },
  });
  const failed = await request(server, "/failed/507f1f77bcf86cd799439011");
  assert.equal(failed.statusCode, 502);
  assert.equal(failed.body.success, false);
  assert.equal(failed.body.discovery.status, "failed");
});

test("controller and error handler preserve HTTP 500 for unexpected errors", async () => {
  const app = express();
  app.get("/internal/:id", sourceController.discoverSourceFeeds);
  app.use(errorHandler);
  const server = await startServer(app);
  const originalConsoleError = console.error;
  console.error = () => {};
  sourceService.discoverSourceFeeds = async () => {
    throw new Error("unexpected internal details");
  };

  try {
    const result = await request(server, "/internal/507f1f77bcf86cd799439011");
    assert.equal(result.statusCode, 500);
    assert.deepEqual(result.body, {
      success: false,
      message: "Internal Server Error",
    });
    assert.equal(JSON.stringify(result.body).includes("unexpected internal details"), false);
  } finally {
    console.error = originalConsoleError;
  }
});
