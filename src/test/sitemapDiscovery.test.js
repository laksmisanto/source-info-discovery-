const assert = require("node:assert/strict");
const dns = require("node:dns/promises");
const { afterEach, test } = require("node:test");
const axios = require("axios");
const sitemapDiscoveryService = require("../services/sitemapDiscovery.service");

const originalLookup = dns.lookup;
const originalAxiosGet = axios.get;

afterEach(() => {
  dns.lookup = originalLookup;
  axios.get = originalAxiosGet;
});

test("sitemap declarations are normalized and not artificially capped", () => {
  const robots = Array.from(
    { length: 30 },
    (_, index) => `Sitemap: https://source.example/sitemap-${index}.xml`
  ).join("\n");

  const urls = sitemapDiscoveryService.discoverSitemapUrls(
    robots,
    "https://source.example/"
  );

  assert.equal(urls.length, 30);
  assert.equal(urls.includes("https://source.example/sitemap.xml"), false);
  assert.ok(urls.every((url) => new URL(url).protocol === "https:"));
});

test("robots declarations suppress an optional conventional sitemap probe", () => {
  const urls = sitemapDiscoveryService.discoverSitemapUrls(
    "Sitemap: https://source.example/news-sitemap.xml",
    "https://source.example/",
    "https://source.example/robots.txt"
  );

  assert.deepEqual(urls, ["https://source.example/news-sitemap.xml"]);
});

test("sitemap declarations reject malformed and credentialed URLs", () => {
  const robots = [
    "Sitemap: ftp://source.example/map.xml",
    "Sitemap: https://user:pass@source.example/map.xml",
    "Sitemap: not a url",
  ].join("\n");

  const urls = sitemapDiscoveryService.discoverSitemapUrls(
    robots,
    "https://source.example/"
  );

  assert.deepEqual(urls, ["https://source.example/sitemap.xml"]);
});

test("relative sitemap declarations resolve against the robots URL", () => {
  const urls = sitemapDiscoveryService.discoverSitemapUrls(
    "Sitemap: maps/news.xml",
    "https://source.example/base/",
    "https://source.example/news/robots.txt"
  );

  assert.deepEqual(urls, [
    "https://source.example/news/maps/news.xml",
  ]);
});

test("sitemap parsing resolves all relative URLs and entries", () => {
  const index = sitemapDiscoveryService.parseSitemap(
    `<sitemapindex>${Array.from(
      { length: 1500 },
      (_, index) => `<sitemap><loc>/maps/${index}.xml</loc></sitemap>`
    ).join("")}</sitemapindex>`,
    "https://source.example/root/sitemap.xml"
  );

  assert.equal(index.type, "sitemap_index");
  assert.equal(index.children.length, 1500);
  assert.equal(index.children[0], "https://source.example/maps/0.xml");

  const urlset = sitemapDiscoveryService.parseSitemap(
    `<urlset>${Array.from(
      { length: 1500 },
      (_, index) => `<url><loc>/news/${index}</loc></url>`
    ).join("")}</urlset>`,
    "https://source.example/root/sitemap.xml"
  );

  assert.equal(urlset.entries.length, 1500);
  assert.equal(urlset.type, "urlset");
  assert.equal(urlset.entries[0].url, "https://source.example/news/0");
});

test("sitemap parsing requires a base for relative locations", () => {
  assert.throws(
    () =>
      sitemapDiscoveryService.parseSitemap(
        `<urlset><url><loc>/news/1</loc></url></urlset>`
      ),
    (error) =>
      error.code === "DISCOVERY_INVALID_SITEMAP"
  );
});

test("sitemap fetches use a 20 MiB response limit", async () => {
  dns.lookup = async () => [{ address: "93.184.216.34", family: 4 }];
  let requestConfig;
  axios.get = async (_url, config) => {
    requestConfig = config;
    return {
      status: 200,
      headers: { "content-type": "application/xml" },
      data: "<urlset></urlset>",
      config,
      request: {},
    };
  };

  await sitemapDiscoveryService.readSitemap(
    "https://source.example/sitemap.xml"
  );

  assert.equal(
    requestConfig.maxContentLength,
    20 * 1024 * 1024
  );
  assert.ok(
    requestConfig.timeout > 29000 &&
    requestConfig.timeout <= 30000
  );
});

test("sitemap HTTP statuses receive specific failure codes", () => {
  for (const [status, expected] of [
    [404, "SITEMAP_NOT_FOUND"],
    [410, "SITEMAP_GONE"],
    [403, "SITEMAP_FORBIDDEN"],
    [429, "SITEMAP_RATE_LIMITED"],
    [503, "SITEMAP_UPSTREAM_ERROR"],
    [400, "UPSTREAM_HTTP_ERROR"],
  ]) {
    const error = new Error("HTTP failure");
    error.isAxiosError = true;
    error.response = { status };
    assert.equal(
      sitemapDiscoveryService.getUpstreamFailureCode(error),
      expected
    );
  }
});
