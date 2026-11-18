const assert = require("node:assert/strict");
const dns = require("node:dns/promises");
const http = require("node:http");
const { after, afterEach, test } = require("node:test");
const axios = require("axios");
const express = require("express");
const Source = require("../models/source.model");
const sourceService = require("../services/source.service");
const articleDiscoveryService = require("../services/articleDiscovery.service");
const browserDiscoveryService = require("../services/browserDiscovery.service");
const sourceController = require("../controllers/source.controller");
const errorHandler = require("../middleware/errorHandler");

const originalLookup = dns.lookup;
const originalAxiosGet = axios.get;
const originalFindById = Source.findById;
const originalDiscoverArticles = articleDiscoveryService.discoverArticles;
const originalDiscoverSourceArticles = sourceService.discoverSourceArticles;
const originalRunBrowserFallback = browserDiscoveryService.runBrowserFallback;
const originalBrowserDiscoveryEnabled = process.env.BROWSER_DISCOVERY_ENABLED;
let requestConfigs = [];
let responses = new Map();
let runningServers = new Set();

const sourceUrl = "https://source.example/";
const article = (path, title, date) => ({
  url: `https://source.example${path}`,
  title,
  publishedAt: date,
});
const newsItems = [
  article("/news/1", "News one", "2026-03-01T10:00:00.000Z"),
  article("/news/2", "News two", "2026-03-02T10:00:00.000Z"),
  article("/news/3", "News three", "2026-03-03T10:00:00.000Z"),
  article("/news/4", "News four", "2026-03-04T10:00:00.000Z"),
  article("/news/5", "News five", "2026-03-05T10:00:00.000Z"),
  article("/news/6", "News six", "2026-03-06T10:00:00.000Z"),
];

const installPublicDns = () => {
  dns.lookup = async () => [{ address: "93.184.216.34", family: 4 }];
};

const installResponses = (responseMap) => {
  requestConfigs = [];
  responses = new Map(Object.entries(responseMap));
  axios.get = async (url, config) => {
    requestConfigs.push({ url, config });
    const body = responses.get(url);
    if (body === undefined) {
      const response = { status: 404, headers: {}, data: "" };
      throw new axios.AxiosError(
        "Request failed with status code 404",
        axios.AxiosError.ERR_BAD_REQUEST,
        config,
        {},
        response
      );
    }
    return {
      status: 200,
      headers: {
        "content-type": url.endsWith(".xml") || url.endsWith(".rss")
          ? "application/xml"
          : "text/html; charset=utf-8",
      },
      data: body,
      config,
      request: { res: { responseUrl: url } },
    };
  };
};

const htmlArticle = (url, title, date, canonicalUrl = url) => `
  <html><head>
    <link rel="canonical" href="${canonicalUrl}">
    <script type="application/ld+json">
      {"@context":"https://schema.org","@type":"NewsArticle","headline":"${title}","datePublished":"${date}"}
    </script>
  </head><body></body></html>`;

const makeSitemap = (items) => `<?xml version="1.0"?>
  <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
    xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">
    ${items
      .map(
        ({ url, title, publishedAt }) => `<url>
          <loc>${url}</loc><news:news>
            <news:publication><news:name>Source</news:name><news:language>en</news:language></news:publication>
            <news:publication_date>${publishedAt}</news:publication_date><news:title>${title}</news:title>
          </news:news>
        </url>`
      )
      .join("")}
  </urlset>`;

const createDiscoveryResponses = () => {
  const homepage = `<html><head>
    <link rel="alternate" type="application/rss+xml" href="/feed.rss">
    <link rel="alternate" type="application/atom+xml" href="/feed.atom">
  </head><body><a href="/news/home">Homepage article</a></body></html>`;
  const feed = `<rss version="2.0"><channel><title>Source</title><item>
    <title>Feed article</title><link>https://source.example/news/feed</link>
    <pubDate>Sat, 07 Mar 2026 10:00:00 GMT</pubDate>
  </item></channel></rss>`;
  const atomFeed = `<feed xmlns="http://www.w3.org/2005/Atom"><title>Source</title>
    <entry><title>Atom article</title><link href="https://source.example/news/atom"/>
      <published>2026-03-06T12:00:00.000Z</published></entry>
  </feed>`;
  const news = [...newsItems];
  const sitemap = makeSitemap(news);
  const map = {
    [sourceUrl]: homepage,
    "https://source.example/robots.txt":
      "User-agent: *\nSitemap: https://source.example/sitemap-index.xml",
    "https://source.example/sitemap.xml": "<urlset></urlset>",
    "https://source.example/sitemap-index.xml":
      `<sitemapindex><sitemap><loc>https://source.example/news-sitemap.xml</loc></sitemap></sitemapindex>`,
    "https://source.example/news-sitemap.xml": sitemap,
    "https://source.example/feed.rss": feed,
    "https://source.example/feed.atom": atomFeed,
  };
  map["https://source.example/news/home"] = htmlArticle(
    "https://source.example/news/home",
    "Homepage article",
    "2026-03-08T10:00:00.000Z"
  );
  map["https://source.example/news/feed"] = htmlArticle(
    "https://source.example/news/feed",
    "Feed article",
    "2026-03-07T10:00:00.000Z"
  );
  map["https://source.example/news/atom"] = htmlArticle(
    "https://source.example/news/atom",
    "Atom article",
    "2026-03-06T12:00:00.000Z"
  );
  for (const item of news) {
    map[item.url] = htmlArticle(item.url, item.title, item.publishedAt);
  }
  return map;
};

const startServer = async (app) => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  runningServers.add(server);
  return server;
};

const request = (server, path) =>
  new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: server.address().port,
        path,
        method: "POST",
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
    );
    req.on("error", reject);
    req.end();
  });

afterEach(() => {
  dns.lookup = originalLookup;
  axios.get = originalAxiosGet;
  Source.findById = originalFindById;
  articleDiscoveryService.discoverArticles = originalDiscoverArticles;
  sourceService.discoverSourceArticles = originalDiscoverSourceArticles;
  browserDiscoveryService.runBrowserFallback = originalRunBrowserFallback;
  if (originalBrowserDiscoveryEnabled === undefined) {
    delete process.env.BROWSER_DISCOVERY_ENABLED;
  } else {
    process.env.BROWSER_DISCOVERY_ENABLED = originalBrowserDiscoveryEnabled;
  }
  requestConfigs = [];
  responses = new Map();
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

test("discovers dated articles from homepage, RSS, and indexed news sitemaps", async () => {
  installPublicDns();
  installResponses(createDiscoveryResponses());

  const result = await articleDiscoveryService.discoverArticles({
    site: sourceUrl,
    domain: "source.example",
  });

  assert.equal(result.status, "success", JSON.stringify(result.errors));
  assert.equal(result.latest.length, 5);
  assert.deepEqual(
    result.latest.map((item) => item.title),
    ["Homepage article", "Feed article", "Atom article", "News six", "News five"]
  );
  assert.ok(result.latest.every((item) => item.publishedAt instanceof Date));
  assert.ok(result.latest.every((item) => item.canonicalUrl === item.url));
  assert.ok(result.latest.every((item) => item.url.startsWith("https://source.example/")));
  assert.ok(result.latest.some((item) => item.discoveredFrom === "rss"));
  assert.ok(result.latest.some((item) => item.discoveredFrom === "atom"));
  assert.ok(result.latest.some((item) => item.discoveredFrom === "news_sitemap"));
  assert.ok(result.patterns.some((pattern) => pattern.sampleCount >= 2));
  assert.ok(
    requestConfigs.some(
      ({ url, config }) =>
        url === sourceUrl && config.maxContentLength === 8 * 1024 * 1024
    )
  );
  assert.ok(
    requestConfigs.some(
      ({ url, config }) =>
        url === "https://source.example/feed.rss" &&
        config.maxContentLength === 2 * 1024 * 1024
    )
  );
  assert.ok(
    requestConfigs
      .filter(({ url }) => url.startsWith("https://source.example/news/"))
      .every(
        ({ config }) =>
          config.maxContentLength === 256 * 1024 &&
          config.headers.Range === `bytes=0-${256 * 1024 - 1}`
      )
  );
});

test("caps article page validation at 20 requests and never infers a pattern from one URL", async () => {
  installPublicDns();
  const homepage = `<html><body>${Array.from(
    { length: 25 },
    (_, index) => `<a href="/news/${index}">News ${index}</a>`
  ).join("")}</body></html>`;
  const map = {
    [sourceUrl]: homepage,
    "https://source.example/robots.txt": "User-agent: *",
    "https://source.example/sitemap.xml": `<urlset>${Array.from(
      { length: 150 },
      (_, index) =>
        `<url><loc>https://source.example/archive/${index}</loc></url>`
    ).join("")}</urlset>`,
  };
  for (let index = 0; index < 25; index += 1) {
    const url = `https://source.example/news/${index}`;
    map[url] = htmlArticle(url, `News ${index}`, "2026-03-01T00:00:00.000Z");
  }
  installResponses(map);

  const result = await articleDiscoveryService.discoverArticles({
    site: sourceUrl,
    domain: "source.example",
  });
  assert.equal(result.latest.length, 5);
  assert.equal(result.candidateCount, 175);
  assert.equal(
    requestConfigs.filter(({ url }) => url.startsWith("https://source.example/news/")).length,
    20
  );
  const articles = [article("/one-article", "One", "2026-03-01T00:00:00Z")];
  const patterns = articleDiscoveryService.inferPatterns(articles, new Date());
  assert.deepEqual(patterns, []);
  assert.deepEqual(
    articleDiscoveryService.inferPatterns(
      [
        article("/alpha", "Alpha", "2026-03-01T00:00:00Z"),
        article("/beta", "Beta", "2026-03-02T00:00:00Z"),
      ],
      new Date()
    ),
    []
  );
  assert.equal(
    articleDiscoveryService.constants.MAX_ARTICLE_PAGE_REQUESTS,
    20
  );
});

test("cyclic sitemap indexes do not cause repeated sitemap requests", async () => {
  installPublicDns();
  installResponses({
    [sourceUrl]: "<html><body>No article links</body></html>",
    "https://source.example/robots.txt":
      "Sitemap: https://source.example/cycle-a.xml",
    "https://source.example/cycle-a.xml":
      `<sitemapindex><sitemap><loc>https://source.example/cycle-b.xml</loc></sitemap></sitemapindex>`,
    "https://source.example/cycle-b.xml":
      `<sitemapindex><sitemap><loc>https://source.example/cycle-a.xml</loc></sitemap></sitemapindex>`,
  });

  await articleDiscoveryService.discoverArticles({
    site: sourceUrl,
    domain: "source.example",
  });

  const sitemapRequests = requestConfigs.filter(({ url }) =>
    url.includes("cycle-") || url.endsWith("/sitemap.xml")
  );
  assert.ok(sitemapRequests.length <= 3);
  assert.equal(
    new Set(sitemapRequests.map(({ url }) => url)).size,
    sitemapRequests.length
  );
});

test("deep sitemap indexes are followed beyond the former 20-request limit", async () => {
  installPublicDns();
  const map = {
    [sourceUrl]: "<html><body>No article links</body></html>",
    "https://source.example/robots.txt":
      "Sitemap: https://source.example/level-0.xml",
  };

  for (let index = 0; index < 25; index += 1) {
    map[`https://source.example/level-${index}.xml`] =
      `<sitemapindex><sitemap><loc>https://source.example/level-${index + 1}.xml</loc></sitemap></sitemapindex>`;
  }
  installResponses(map);

  await articleDiscoveryService.discoverArticles({
    site: sourceUrl,
    domain: "source.example",
  });

  const sitemapRequests = requestConfigs.filter(({ url }) =>
    url.includes("/level-") || url.endsWith("/sitemap.xml")
  );
  assert.ok(sitemapRequests.length > 20);
  assert.ok(
    sitemapRequests.some(({ url }) => url.includes("/level-24.xml"))
  );
});

test("duplicate sitemap declarations cause only one request", async () => {
  installPublicDns();
  installResponses({
    [sourceUrl]: "<html><body>No article links</body></html>",
    "https://source.example/robots.txt":
      "Sitemap: https://source.example/duplicate.xml\nSitemap: https://source.example/duplicate.xml",
    "https://source.example/duplicate.xml":
      "<urlset></urlset>",
  });

  await articleDiscoveryService.discoverArticles({
    site: sourceUrl,
    domain: "source.example",
  });

  const duplicateRequests = requestConfigs.filter(
    ({ url }) => url === "https://source.example/duplicate.xml"
  );
  assert.equal(duplicateRequests.length, 1);
});

test("rejects cross-domain canonical URLs and reports sanitized partial failures", async () => {
  installPublicDns();
  const map = {
    [sourceUrl]: `<html><body><a href="/news/story">Story</a></body></html>`,
    "https://source.example/robots.txt": "User-agent: *",
    "https://source.example/sitemap.xml": "<urlset/>",
    "https://source.example/news/story": htmlArticle(
      "https://source.example/news/story",
      "Story",
      "2026-03-01T00:00:00.000Z",
      "https://other.example/story"
    ),
  };
  installResponses(map);

  const result = await articleDiscoveryService.discoverArticles({
    site: sourceUrl,
    domain: "source.example",
  });

  assert.equal(result.status, "success");
  assert.equal(result.latest.length, 1);
  assert.equal(result.latest[0].url, "https://source.example/news/story");
  assert.equal(result.latest[0].canonicalUrl, null);
});

test("a completed discovery with no dated article candidates is a successful empty result", async () => {
  installPublicDns();
  installResponses({
    [sourceUrl]: "<html><body>No article links</body></html>",
    "https://source.example/robots.txt": "User-agent: *",
    "https://source.example/sitemap.xml": "<urlset></urlset>",
  });

  const result = await articleDiscoveryService.discoverArticles({
    site: sourceUrl,
    domain: "source.example",
  });
  assert.equal(result.status, "success");
  assert.deepEqual(result.latest, []);
  assert.deepEqual(result.patterns, []);
  assert.deepEqual(result.errors, []);
});

test("candidate page failures are sanitized and produce partial discovery", async () => {
  installPublicDns();
  installResponses({
    [sourceUrl]: `<html><body><a href="/news/story">Story</a></body></html>`,
    "https://source.example/robots.txt": "User-agent: *",
    "https://source.example/sitemap.xml": "<urlset></urlset>",
  });

  const result = await articleDiscoveryService.discoverArticles({
    site: sourceUrl,
    domain: "source.example",
  });
  assert.equal(result.status, "partial");
  assert.deepEqual(result.errors, [
    { stage: "article_page", code: "UPSTREAM_HTTP_ERROR" },
  ]);
});

test("complete upstream failures produce failed status with sanitized codes", async () => {
  installPublicDns();
  installResponses({});

  const result = await articleDiscoveryService.discoverArticles({
    site: sourceUrl,
    domain: "source.example",
  });
  assert.equal(result.status, "failed");
  assert.deepEqual(result.latest, []);
  assert.ok(result.errors.length >= 2);
  assert.ok(
    result.errors.every(
      ({ stage, code }) =>
        ["homepage", "robots", "sitemap"].includes(stage) &&
        typeof code === "string" &&
        !code.includes("Request failed")
    )
  );
});

const previousArticleSnapshot = () => ({
  status: "success",
  discoveredAt: new Date("2026-02-01T00:00:00.000Z"),
  latest: [{ url: "https://source.example/old", title: "Previous article" }],
  patterns: [{ pattern: "https://source.example/old/{segment}" }],
});

const installArticlePersistenceSource = (snapshot = previousArticleSnapshot()) => {
  let saveCount = 0;
  const source = {
    site: sourceUrl,
    domain: "source.example",
    updatedAt: new Date("2026-02-01T00:00:00.000Z"),
    discovery: { articles: structuredClone(snapshot) },
    set(path, value) {
      assert.equal(path, "discovery.articles");
      this.discovery.articles = value;
    },
    async save() {
      saveCount += 1;
      this.updatedAt = new Date("2026-03-01T00:00:00.000Z");
    },
  };
  Source.findById = async () => source;
  return {
    source,
    get saveCount() {
      return saveCount;
    },
  };
};

const articleDiscoveryResult = (overrides = {}) => ({
  status: "success",
  discoveredAt: new Date("2026-03-01T00:00:00.000Z"),
  latest: [
    {
      url: "https://source.example/news/current",
      title: "Current article",
      publishedAt: new Date("2026-02-28T00:00:00.000Z"),
    },
  ],
  patterns: [
    {
      pattern: "https://source.example/news/{segment}",
      regex: "^https://source\\.example/news/[^/]+/?$",
      sampleCount: 2,
      confidence: "medium",
      examples: ["https://source.example/news/current"],
      discoveredAt: new Date("2026-03-01T00:00:00.000Z"),
    },
  ],
  candidateCount: 1,
  errors: [],
  ...overrides,
});

test("successful article discovery persists samples and patterns and returns the saved source", async () => {
  const persistence = installArticlePersistenceSource();
  const { source } = persistence;
  const result = articleDiscoveryResult();
  articleDiscoveryService.discoverArticles = async () => result;

  const response = await sourceService.discoverSourceArticles("source-id");

  assert.equal(persistence.saveCount, 1);
  assert.deepEqual(source.discovery.articles.latest, result.latest);
  assert.deepEqual(source.discovery.articles.patterns, result.patterns);
  assert.equal(source.discovery.articles.status, "success");
  assert.equal(
    source.discovery.articles.discoveredAt.getTime(),
    result.discoveredAt.getTime()
  );
  assert.equal(response.source, source);
  assert.deepEqual(response.source.discovery.articles, source.discovery.articles);
  assert.deepEqual(response.discovery.results.latest, result.latest);
  assert.deepEqual(response.discovery.results.patterns, result.patterns);
  assert.equal(response.discovery.results.snapshotPersisted, true);
  assert.equal(response.discovery.discoveredCount, 1);
});

test("successful empty article discovery replaces the previous snapshot", async () => {
  const persistence = installArticlePersistenceSource();
  const { source } = persistence;
  const result = articleDiscoveryResult({
    latest: [],
    patterns: [],
    candidateCount: 0,
  });
  articleDiscoveryService.discoverArticles = async () => result;

  const response = await sourceService.discoverSourceArticles("source-id");

  assert.equal(persistence.saveCount, 1);
  assert.deepEqual(source.discovery.articles.latest, []);
  assert.deepEqual(source.discovery.articles.patterns, []);
  assert.equal(source.discovery.articles.status, "success");
  assert.equal(
    source.discovery.articles.discoveredAt.getTime(),
    result.discoveredAt.getTime()
  );
  assert.deepEqual(response.discovery.results.latest, []);
  assert.equal(response.discovery.results.snapshotPersisted, true);
});

test("empty HTTP article discovery may persist same-origin browser candidates", async () => {
  const persistence = installArticlePersistenceSource();
  const { source } = persistence;
  process.env.BROWSER_DISCOVERY_ENABLED = "true";
  articleDiscoveryService.discoverArticles = async () =>
    articleDiscoveryResult({
      status: "success",
      latest: [],
      patterns: [],
      candidateCount: 0,
      errors: [],
    });
  browserDiscoveryService.runBrowserFallback = async () => ({
    articleUrls: [
      "https://source.example/news/browser-one",
      "https://source.example/news/browser-two",
    ],
  });

  const response = await sourceService.discoverSourceArticles("source-id");

  assert.equal(response.discovery.status, "partial");
  assert.equal(persistence.saveCount, 1);
  assert.equal(source.discovery.articles.latest.length, 2);
  assert.equal(source.discovery.articles.latest[0].discoveredFrom, "browser");
});

test("partial article discovery with usable samples persists them and keeps the current-run report distinct", async () => {
  const persistence = installArticlePersistenceSource();
  const { source } = persistence;
  const result = articleDiscoveryResult({
    status: "partial",
    errors: [{ stage: "article_page", code: "REQUEST_TIMEOUT" }],
  });
  articleDiscoveryService.discoverArticles = async () => result;

  const response = await sourceService.discoverSourceArticles("source-id");

  assert.equal(persistence.saveCount, 1);
  assert.equal(source.discovery.articles.status, "partial");
  assert.deepEqual(source.discovery.articles.latest, result.latest);
  assert.deepEqual(source.discovery.articles.patterns, result.patterns);
  assert.deepEqual(response.discovery.results.latest, result.latest);
  assert.equal(response.discovery.results.snapshotPersisted, true);
  assert.deepEqual(response.discovery.errors, result.errors);
});

test("partial discovery without usable samples preserves the snapshot and reports no new snapshot was saved", async () => {
  const persistence = installArticlePersistenceSource();
  const { source } = persistence;
  const previous = structuredClone(source.discovery.articles);
  const result = articleDiscoveryResult({
    status: "partial",
    latest: [],
    patterns: [],
    candidateCount: 1,
    errors: [{ stage: "article_page", code: "RESPONSE_SIZE_LIMIT_EXCEEDED" }],
  });
  articleDiscoveryService.discoverArticles = async () => result;

  const response = await sourceService.discoverSourceArticles("source-id");

  assert.equal(persistence.saveCount, 0);
  assert.deepEqual(source.discovery.articles, previous);
  assert.equal(response.source, source);
  assert.deepEqual(response.source.discovery.articles, previous);
  assert.deepEqual(response.discovery.results.latest, []);
  assert.deepEqual(response.discovery.results.patterns, []);
  assert.equal(response.discovery.results.snapshotPersisted, false);
  assert.equal(response.discovery.discoveredCount, 0);
});

test("complete discovery failure preserves the previous article snapshot", async () => {
  const persistence = installArticlePersistenceSource();
  const { source } = persistence;
  const previous = structuredClone(source.discovery.articles);
  articleDiscoveryService.discoverArticles = async () =>
    articleDiscoveryResult({
      status: "failed",
      latest: [],
      patterns: [],
      candidateCount: 0,
      errors: [{ stage: "homepage", code: "REQUEST_TIMEOUT" }],
    });

  const response = await sourceService.discoverSourceArticles("source-id");

  assert.equal(persistence.saveCount, 0);
  assert.deepEqual(source.discovery.articles, previous);
  assert.equal(response.discovery.status, "failed");
  assert.equal(response.discovery.results, null);
});

test("unexpected article discovery errors are propagated without mutating or saving the snapshot", async () => {
  const persistence = installArticlePersistenceSource();
  const { source } = persistence;
  const previous = structuredClone(source.discovery.articles);
  articleDiscoveryService.discoverArticles = async () => {
    throw new Error("unexpected internal failure");
  };

  await assert.rejects(
    sourceService.discoverSourceArticles("source-id"),
    /unexpected internal failure/
  );
  assert.equal(persistence.saveCount, 0);
  assert.deepEqual(source.discovery.articles, previous);
});

test("malformed article discovery results are rejected without persistence", async () => {
  const persistence = installArticlePersistenceSource();
  const { source } = persistence;
  const previous = structuredClone(source.discovery.articles);
  articleDiscoveryService.discoverArticles = async () => ({
    status: "partial",
    latest: [{ url: "https://source.example/incomplete" }],
  });

  await assert.rejects(
    sourceService.discoverSourceArticles("source-id"),
    /Article discovery returned an invalid result/
  );
  assert.equal(persistence.saveCount, 0);
  assert.deepEqual(source.discovery.articles, previous);
});

test("article discovery metadata is represented by embedded Mongoose schemas", async () => {
  const latestPath = Source.schema.path("discovery.articles.latest");
  const patternPath = Source.schema.path("discovery.articles.patterns");
  assert.ok(latestPath.schema);
  assert.ok(patternPath.schema);
  assert.equal(latestPath.schema.path("publishedAt").instance, "Date");
  assert.equal(patternPath.schema.path("regex").instance, "String");

  const source = new Source({
    name: "Article Schema Source",
    slug: "article-schema-source",
    site: sourceUrl,
    domain: "source.example",
    discovery: {
      articles: {
        status: "success",
        discoveredAt: new Date("2026-03-01T00:00:00Z"),
        latest: [
          {
            url: "https://source.example/news/1",
            canonicalUrl: "https://source.example/news/1",
            title: "Article",
            publishedAt: new Date("2026-03-01T00:00:00Z"),
            dateSource: "json_ld",
            discoveredFrom: "homepage",
          },
        ],
        patterns: [
          {
            pattern: "https://source.example/news/{segment}",
            regex: "^https://source\\.example/news/[^/]+/?$",
            sampleCount: 2,
            confidence: "medium",
            examples: ["https://source.example/news/1"],
            discoveredAt: new Date("2026-03-01T00:00:00Z"),
          },
        ],
      },
    },
  });
  await assert.doesNotReject(source.validate());
  assert.equal(source.discovery.articles.latest[0].title, "Article");
});

test("POST /api/sources/:id/discover-articles reaches the new controller", async () => {
  sourceService.discoverSourceArticles = async (id) => ({
    source: { _id: id },
    discovery: {
      status: "success",
      discoveredCount: 0,
      failedCount: 0,
      errors: [],
      results: { latest: [], patterns: [] },
    },
  });
  const app = express();
  app.use("/api/sources", require("../routes/source.routes"));
  app.use(errorHandler);
  const server = await startServer(app);

  const response = await request(
    server,
    "/api/sources/507f1f77bcf86cd799439011/discover-articles"
  );
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.discovery.status, "success");
});
