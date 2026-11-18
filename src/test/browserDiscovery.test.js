const assert = require("node:assert/strict");
const { afterEach, test } = require("node:test");
const browserDiscoveryService = require("../services/browserDiscovery.service");

const originalEnvironment = {
  enabled: process.env.BROWSER_DISCOVERY_ENABLED,
  workerSocket: process.env.BROWSER_WORKER_SOCKET,
  supervisorSocket: process.env.BROWSER_SUPERVISOR_SOCKET,
};

afterEach(() => {
  if (originalEnvironment.enabled === undefined) {
    delete process.env.BROWSER_DISCOVERY_ENABLED;
  } else {
    process.env.BROWSER_DISCOVERY_ENABLED = originalEnvironment.enabled;
  }
  if (originalEnvironment.workerSocket === undefined) {
    delete process.env.BROWSER_WORKER_SOCKET;
  } else {
    process.env.BROWSER_WORKER_SOCKET = originalEnvironment.workerSocket;
  }
  if (originalEnvironment.supervisorSocket === undefined) {
    delete process.env.BROWSER_SUPERVISOR_SOCKET;
  } else {
    process.env.BROWSER_SUPERVISOR_SOCKET = originalEnvironment.supervisorSocket;
  }
});

test("browser fallback is disabled by default", async () => {
  delete process.env.BROWSER_DISCOVERY_ENABLED;
  delete process.env.BROWSER_WORKER_SOCKET;
  delete process.env.BROWSER_SUPERVISOR_SOCKET;

  assert.deepEqual(
    browserDiscoveryService.getBrowserFallbackStatus(),
    {
      enabled: false,
      reason: "BROWSER_DISCOVERY_DISABLED",
    }
  );

  await assert.rejects(
    browserDiscoveryService.runBrowserFallback({
      operation: "website_metadata",
      targetUrl: "https://source.example/",
    }),
    (error) => error.code === "BROWSER_DISCOVERY_DISABLED"
  );
});

test("enabled fallback exposes infrastructure status and requires Playwright execution", async () => {
  process.env.BROWSER_DISCOVERY_ENABLED = "true";
  delete process.env.BROWSER_WORKER_SOCKET;
  delete process.env.BROWSER_SUPERVISOR_SOCKET;

  assert.deepEqual(
    browserDiscoveryService.getBrowserFallbackStatus(),
    {
      enabled: true,
      reason: "BROWSER_DISCOVERY_ENABLED",
    }
  );
});

test("browser fallback validates operation and target URL", async () => {
  await assert.rejects(
    browserDiscoveryService.runBrowserFallback({
      operation: "news_collection",
      targetUrl: "https://source.example/",
    }),
    (error) => error.code === "BROWSER_FALLBACK_UNSUPPORTED_OPERATION"
  );

  await assert.rejects(
    browserDiscoveryService.runBrowserFallback({
      operation: "asset_discovery",
      targetUrl: "ftp://source.example/favicon.ico",
    }),
    (error) => error.code === "BROWSER_FALLBACK_INVALID_REQUEST"
  );

  await assert.rejects(
    browserDiscoveryService.runBrowserFallback({
      operation: "feed_discovery",
      targetUrl: "https://user:pass@source.example/feed.xml",
    }),
    (error) => error.code === "BROWSER_FALLBACK_INVALID_REQUEST"
  );
});
