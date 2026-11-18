const assert = require("node:assert/strict");
const { afterEach, test } = require("node:test");
const safeHttpRequest = require("../utils/safeHttpRequest");

const originalSafeHttpGet = safeHttpRequest.safeHttpGet;
let safeHttpGetStub;
safeHttpRequest.safeHttpGet = (...args) => safeHttpGetStub(...args);

const { discoverAssets } = require("../services/assetDiscovery.service");

afterEach(() => {
  safeHttpGetStub = undefined;
  safeHttpRequest.safeHttpGet = originalSafeHttpGet;
});

test("asset discovery processes HTML over 2 MiB and uses an 8 MiB request cap", async () => {
  let requestUrl;
  let requestOptions;
  const padding = " ".repeat(3 * 1024 * 1024);
  const html = `<html><head>
    <link rel="icon" href="/assets/favicon.ico">
    <script type="application/ld+json">
      {"@type":"Organization","logo":"/assets/logo.png"}
    </script>
  </head><body>${padding}</body></html>`;

  assert.ok(Buffer.byteLength(html) > 2 * 1024 * 1024);
  assert.ok(Buffer.byteLength(html) < 8 * 1024 * 1024);

  safeHttpGetStub = async (url, options) => {
    requestUrl = url;
    requestOptions = options;
    return {
      data: html,
      finalUrl: "https://source.example/final",
    };
  };

  const assets = await discoverAssets("https://source.example/");

  assert.equal(requestUrl, "https://source.example/");
  assert.equal(requestOptions.timeout, 15000);
  assert.equal(requestOptions.maxRedirects, 5);
  assert.equal(requestOptions.maxContentLength, 8 * 1024 * 1024);
  assert.equal(requestOptions.headers.Accept, "text/html");
  assert.equal(assets.favicon.url, "https://source.example/assets/favicon.ico");
  assert.equal(assets.logo.url, "https://source.example/assets/logo.png");
  assert.equal(assets.logo.discoveredFrom, "structured_data");
});

test("asset discovery rejects unsupported content and credentialed asset URLs", async () => {
  safeHttpGetStub = async () => ({
    headers: { "content-type": "application/json" },
    data: "{}",
    finalUrl: "https://source.example/",
  });

  await assert.rejects(
    discoverAssets("https://source.example/"),
    (error) => error.code === "DISCOVERY_INVALID_ASSET_PAGE"
  );

  safeHttpGetStub = async () => ({
    headers: { "content-type": "text/html" },
    data: `<html><link rel="icon" href="javascript:alert(1)"><meta property="og:logo" content="https://user:pass@source.example/logo.png"></html>`,
    finalUrl: "https://source.example/",
  });

  const assets = await discoverAssets("https://source.example/");
  assert.equal(assets.favicon.url, null);
  assert.equal(assets.logo.url, null);
});

test("asset discovery accepts XHTML media type", async () => {
  safeHttpGetStub = async () => ({
    headers: { "content-type": "application/xhtml+xml; charset=utf-8" },
    data: `<html xmlns="http://www.w3.org/1999/xhtml"><link rel="icon" href="/favicon.ico"></html>`,
    finalUrl: "https://source.example/",
  });

  const assets = await discoverAssets("https://source.example/");
  assert.equal(assets.favicon.url, "https://source.example/favicon.ico");
});
