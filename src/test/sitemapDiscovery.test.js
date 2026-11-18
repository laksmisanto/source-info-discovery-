const assert = require("node:assert/strict");
const { test } = require("node:test");
const sitemapDiscoveryService = require("../services/sitemapDiscovery.service");

test("sitemap declarations are normalized and not artificially capped", () => {
  const robots = Array.from(
    { length: 30 },
    (_, index) => `Sitemap: https://source.example/sitemap-${index}.xml`
  ).join("\n");

  const urls = sitemapDiscoveryService.discoverSitemapUrls(
    robots,
    "https://source.example/"
  );

  assert.equal(urls.length, 31);
  assert.equal(urls.includes("https://source.example/sitemap.xml"), true);
  assert.ok(urls.every((url) => new URL(url).protocol === "https:"));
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
    "https://source.example/sitemap.xml",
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
