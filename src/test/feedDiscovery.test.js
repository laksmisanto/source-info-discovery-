const assert = require("node:assert/strict");
const dns = require("node:dns/promises");
const { afterEach, test } = require("node:test");
const axios = require("axios");
const Source = require("../models/source.model");
const sourceService = require("../services/source.service");
const { discoverFeedUrls, discoverFeeds, validateFeed } = require("../services/feedDiscovery.service");

const originalLookup = dns.lookup;
const originalAxiosGet = axios.get;
const originalFindById = Source.findById;
let requestConfigs;
let requestBodies;

afterEach(() => {
  dns.lookup = originalLookup;
  axios.get = originalAxiosGet;
  Source.findById = originalFindById;
  requestConfigs = [];
  requestBodies = new Map();
});

const installPublicDns = () => {
  dns.lookup = async () => [{ address: "93.184.216.34", family: 4 }];
};

const installBodyResponses = (bodies) => {
  requestConfigs = [];
  requestBodies = new Map(Object.entries(bodies));
  axios.get = async (url, config) => {
    requestConfigs.push({ url, config });
    const body = requestBodies.get(url);
    const size = Buffer.byteLength(body);

    if (size > config.maxContentLength) {
      throw new axios.AxiosError(
        `maxContentLength size of ${config.maxContentLength} exceeded`,
        axios.AxiosError.ERR_BAD_RESPONSE,
        config
      );
    }

    return {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
      data: body,
      config,
      request: { res: { responseUrl: url } },
    };
  };
};

const overflowErrorFor = (url, config) =>
  new axios.AxiosError(
    `maxContentLength size of ${config.maxContentLength} exceeded`,
    axios.AxiosError.ERR_BAD_RESPONSE,
    config
  );

test("feed homepage discovery accepts HTML larger than 2 MiB below the 8 MiB cap", async () => {
  installPublicDns();
  const homepage = "https://source.example/";
  const body = `<html><head><link rel="alternate" type="application/rss+xml" href="/feed.xml"></head><body>${"x".repeat(
    3 * 1024 * 1024
  )}</body></html>`;
  assert.ok(Buffer.byteLength(body) > 2 * 1024 * 1024);
  assert.ok(Buffer.byteLength(body) < 8 * 1024 * 1024);
  installBodyResponses({ [homepage]: body });

  const feeds = await discoverFeedUrls(homepage);

  assert.equal(requestConfigs.length, 1);
  assert.equal(requestConfigs[0].config.maxContentLength, 8 * 1024 * 1024);
  assert.deepEqual(feeds, [
    { url: "https://source.example/feed.xml", type: "rss", title: null },
  ]);
});

test("feed homepage response above 8 MiB is reported as a sanitized size-limit failure", async () => {
  installPublicDns();
  const homepage = "https://source.example/";
  const body = `<html>${"x".repeat(8 * 1024 * 1024)}</html>`;
  assert.ok(Buffer.byteLength(body) > 8 * 1024 * 1024);
  installBodyResponses({ [homepage]: body });
  axios.get = async (url, config) => {
    requestConfigs.push({ url, config });
    throw overflowErrorFor(url, config);
  };

  const source = {
    site: homepage,
    discovery: { feeds: [] },
    save() {
      assert.fail("failed discovery must not persist");
    },
  };
  Source.findById = async () => source;

  const result = await sourceService.discoverSourceFeeds("source-id");

  assert.equal(requestConfigs[0].config.maxContentLength, 8 * 1024 * 1024);
  assert.equal(result.discovery.status, "failed");
  assert.deepEqual(result.discovery.errors, [
    { stage: "feeds", code: "RESPONSE_SIZE_LIMIT_EXCEEDED" },
  ]);
  assert.equal(
    JSON.stringify(result.discovery).includes("maxContentLength"),
    false
  );
});

test("individual RSS and Atom candidate requests retain the 2 MiB cap", async () => {
  installPublicDns();
  const rssUrl = "https://source.example/rss.xml";
  const atomUrl = "https://source.example/atom.xml";
  const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>RSS source</title><link>https://source.example</link></channel></rss>`;
  const atom = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Atom source</title><link href="https://source.example"/></feed>`;
  installBodyResponses({ [rssUrl]: rss, [atomUrl]: atom });

  const [rssMetadata, atomMetadata] = await Promise.all([
    validateFeed(rssUrl),
    validateFeed(atomUrl),
  ]);

  assert.deepEqual(rssMetadata, {
    title: "RSS source",
    description: null,
    siteUrl: "https://source.example",
  });
  assert.deepEqual(atomMetadata, {
    title: "Atom source",
    description: null,
    siteUrl: "https://source.example",
  });
  assert.equal(requestConfigs.length, 2);
  assert.ok(requestConfigs.every(({ config }) => config.maxContentLength === 2 * 1024 * 1024));
});

test("feed candidate discovery is bounded and rejects unsupported homepage content", async () => {
  installPublicDns();
  const homepage = "https://source.example/";
  const links = Array.from(
    { length: 20 },
    (_, index) => `<link rel="alternate" type="application/rss+xml" href="/feed-${index}.xml">`
  ).join("");
  installBodyResponses({ [homepage]: `<html><head>${links}</head></html>` });

  const feeds = await discoverFeedUrls(homepage);
  assert.equal(feeds.length, 10);

  axios.get = async (_url, config) => ({
    status: 200,
    headers: { "content-type": "application/json" },
    data: "{}",
    config,
    request: {},
  });

  await assert.rejects(
    discoverFeedUrls(homepage),
    (error) => error.code === "DISCOVERY_INVALID_HTML"
  );
});

test("feed candidate discovery accepts XHTML media type", async () => {
  installPublicDns();
  const homepage = "https://source.example/";
  installBodyResponses({
    [homepage]:
      `<html xmlns="http://www.w3.org/1999/xhtml"><head><link rel="alternate" type="application/rss+xml" href="/feed.xml"></head></html>`,
  });
  axios.get = async (url, config) => {
    requestConfigs.push({ url, config });
    return {
      status: 200,
      headers: { "content-type": "application/xhtml+xml; charset=utf-8" },
      data: requestBodies.get(url),
      config,
      request: {},
    };
  };

  const feeds = await discoverFeedUrls(homepage);
  assert.equal(feeds.length, 1);
  assert.equal(feeds[0].url, "https://source.example/feed.xml");
});

test("candidate-level partial and complete failures retain existing reporting behavior", async () => {
  installPublicDns();
  const homepage = "https://source.example/";
  const body = `<html><head>
    <link rel="alternate" type="application/rss+xml" href="/good.xml">
    <link rel="alternate" type="application/atom+xml" href="/bad.xml">
  </head></html>`;
  const goodUrl = "https://source.example/good.xml";
  const badUrl = "https://source.example/bad.xml";
  const goodFeed = `<rss version="2.0"><channel><title>Valid feed</title></channel></rss>`;
  installBodyResponses({ [homepage]: body, [goodUrl]: goodFeed });
  axios.get = async (url, config) => {
    requestConfigs.push({ url, config });
    if (url === badUrl) {
      throw new axios.AxiosError(
        "request failed",
        axios.AxiosError.ERR_BAD_RESPONSE,
        config
      );
    }
    return {
      status: 200,
      headers: { "content-type": "text/html" },
      data: requestBodies.get(url),
      config,
      request: { res: { responseUrl: url } },
    };
  };

  const partial = await discoverFeeds(homepage);
  assert.equal(partial.feeds.length, 1);
  assert.deepEqual(partial.errors, [
    { stage: "feed", code: "INVALID_UPSTREAM_RESPONSE" },
  ]);
  assert.equal(
    requestConfigs.find(({ url }) => url === homepage).config.maxContentLength,
    8 * 1024 * 1024
  );
  assert.equal(
    requestConfigs.filter(({ url }) => url !== homepage).every(
      ({ config }) => config.maxContentLength === 2 * 1024 * 1024
    ),
    true
  );

  installBodyResponses({ [homepage]: body });
  axios.get = async (url, config) => {
    requestConfigs.push({ url, config });
    if (url === homepage) {
      return {
        status: 200,
        headers: { "content-type": "text/html" },
        data: body,
        config,
        request: { res: { responseUrl: url } },
      };
    }
    throw new axios.AxiosError(
      "request failed",
      axios.AxiosError.ERR_BAD_RESPONSE,
      config
    );
  };

  const completeFailure = await discoverFeeds(homepage);
  assert.deepEqual(completeFailure.feeds, []);
  assert.equal(completeFailure.errors.length, 2);
  assert.ok(
    completeFailure.errors.every(
      ({ stage, code }) => stage === "feed" && code === "INVALID_UPSTREAM_RESPONSE"
    )
  );
});
