
const axios = require("axios");
const cheerio = require("cheerio");
const Parser = require("rss-parser");

const parser = new Parser();

const discoverFeedUrls = async (websiteUrl) => {
  const response = await axios.get(websiteUrl, {
    timeout: 15000,
    maxRedirects: 5,
    maxContentLength: 2 * 1024 * 1024,
    headers: {
      "User-Agent": "SIDE-DiscoveryBot/1.0",
      Accept: "text/html",
    },
  });

  const $ = cheerio.load(response.data);

  const feedUrls = [];

  $('link[rel="alternate"]').each((index, element) => {
    const type = $(element).attr("type") || "";
    const href = $(element).attr("href");

    if (
      href &&
      ["application/rss+xml", "application/atom+xml"].includes(type)
    ) {
      const feedUrl = new URL(href, response.request.res.responseUrl || websiteUrl).href;

      feedUrls.push({
        url: feedUrl,
        type: type === "application/rss+xml" ? "rss" : "atom",
        title: $(element).attr("title")?.trim() || null,
      });
    }
  });

  return [...new Map(feedUrls.map((feed) => [feed.url, feed])).values()];
};

const validateFeed = async (feedUrl) => {
  const response = await axios.get(feedUrl, {
    timeout: 15000,
    maxRedirects: 5,
    maxContentLength: 2 * 1024 * 1024,
    headers: {
      "User-Agent": "SIDE-DiscoveryBot/1.0",
      Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml",
    },
  });

  const feed = await parser.parseString(response.data);

  return {
    title: feed.title || null,
    description: feed.description || null,
    siteUrl: feed.link || null,
  };
};

const discoverFeeds = async (websiteUrl) => {
  const candidates = await discoverFeedUrls(websiteUrl);

  const discoveredFeeds = [];

  for (const candidate of candidates) {
    try {
      const metadata = await validateFeed(candidate.url);

      discoveredFeeds.push({
        ...candidate,
        ...metadata,
        discoveredAt: new Date(),
      });
    } catch (error) {
      // Invalid or inaccessible feed.
      // We will improve diagnostics later.
    }
  }

  return discoveredFeeds;
};

module.exports = {
  discoverFeedUrls,
  validateFeed,
  discoverFeeds,
};
