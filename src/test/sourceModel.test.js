const assert = require("node:assert/strict");
const { test } = require("node:test");
const Source = require("../models/source.model");

test("sitemap entries use an embedded schema and validate as objects", async () => {
  const sitemapsPath = Source.schema.path("discovery.sitemaps");

  assert.ok(sitemapsPath.schema, "sitemap array should have an embedded schema");
  assert.equal(sitemapsPath.schema.path("url").instance, "String");
  assert.equal(sitemapsPath.schema.path("type").instance, "String");
  assert.equal(sitemapsPath.schema.path("discoveredFrom").instance, "String");
  assert.equal(sitemapsPath.schema.path("discoveredAt").instance, "Date");

  const discoveredAt = new Date("2026-01-01T00:00:00.000Z");
  const source = new Source({
    name: "Schema Test Source",
    slug: "schema-test-source",
    site: "https://source.example",
    domain: "source.example",
    discovery: {
      sitemaps: [
        {
          url: "https://source.example/sitemap.xml",
          type: "news_sitemap",
          discoveredFrom: "robots.txt",
          discoveredAt,
        },
      ],
    },
  });

  await assert.doesNotReject(source.validate());
  assert.equal(source.discovery.sitemaps[0].url, "https://source.example/sitemap.xml");
  assert.equal(source.discovery.sitemaps[0].type, "news_sitemap");
  assert.equal(source.discovery.sitemaps[0].discoveredFrom, "robots.txt");
  assert.equal(source.discovery.sitemaps[0].discoveredAt.getTime(), discoveredAt.getTime());
});
