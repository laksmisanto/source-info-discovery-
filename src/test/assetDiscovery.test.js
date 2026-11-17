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
