const dns = require("node:dns/promises");
const ipaddr = require("ipaddr.js");
const { chromium } = require("playwright");

const SUPPORTED_OPERATIONS = Object.freeze([
  "website_metadata",
  "feed_discovery",
  "asset_discovery",
  "article_url_discovery",
]);

const createError = (message, code) => {
  const error = new Error(message);
  error.code = code;
  return error;
};

const getBrowserFallbackStatus = () => {
  const enabled = process.env.BROWSER_DISCOVERY_ENABLED === "true";

  if (!enabled) {
    return {
      enabled: false,
      reason: "BROWSER_DISCOVERY_DISABLED",
    };
  }

  return {
    enabled: true,
    reason: "BROWSER_DISCOVERY_ENABLED",
  };
};

const isPublicAddress = (address) => {
  let parsed;
  try {
    parsed = ipaddr.parse(address);
  } catch {
    return false;
  }

  if (parsed.kind() === "ipv6" && parsed.isIPv4MappedAddress()) {
    parsed = parsed.toIPv4Address();
  }

  return parsed.range() === "unicast";
};

const validatePublicTarget = async (targetUrl) => {
  const url = new URL(targetUrl);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw createError(
      "Browser fallback target URL is not allowed",
      "BROWSER_FALLBACK_INVALID_REQUEST"
    );
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const addresses = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw createError(
      "Browser fallback destination is not public",
      "BROWSER_FALLBACK_DESTINATION_BLOCKED"
    );
  }

  return url;
};

const normalizeHttpUrl = (value, baseUrl) => {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value, baseUrl);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      return null;
    }
    url.hash = "";
    return url.href;
  } catch {
    return null;
  }
};

const runBrowserFallback = async ({ operation, targetUrl, allowedOrigin }) => {
  if (!SUPPORTED_OPERATIONS.includes(operation)) {
    throw createError(
      "Unsupported browser fallback operation",
      "BROWSER_FALLBACK_UNSUPPORTED_OPERATION"
    );
  }

  if (typeof targetUrl !== "string" || !targetUrl.trim()) {
    throw createError(
      "Browser fallback target URL is required",
      "BROWSER_FALLBACK_INVALID_REQUEST"
    );
  }

  let requestedUrl;
  try {
    requestedUrl = new URL(targetUrl);
  } catch {
    throw createError(
      "Browser fallback target URL is invalid",
      "BROWSER_FALLBACK_INVALID_REQUEST"
    );
  }
  if (
    !["http:", "https:"].includes(requestedUrl.protocol) ||
    requestedUrl.username ||
    requestedUrl.password
  ) {
    throw createError(
      "Browser fallback target URL is not allowed",
      "BROWSER_FALLBACK_INVALID_REQUEST"
    );
  }

  const status = getBrowserFallbackStatus();
  if (!status.enabled) {
    throw createError(
      "Browser discovery fallback is disabled",
      "BROWSER_DISCOVERY_DISABLED"
    );
  }

  let url;
  try {
    url = await validatePublicTarget(targetUrl);
  } catch (error) {
    if (error.code) throw error;
    throw createError(
      "Browser fallback destination validation failed",
      "BROWSER_FALLBACK_DESTINATION_BLOCKED"
    );
  }

  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      chromiumSandbox: true,
      args: [
        "--no-proxy-server",
        "--disable-component-update",
        "--disable-background-networking",
      ],
    });

    const context = await browser.newContext({
      acceptDownloads: false,
      serviceWorkers: "block",
      reducedMotion: "reduce",
    });

    let requestCount = 0;
    await context.route("**/*", async (route) => {
      requestCount += 1;
      if (requestCount > 50) {
        await route.abort("blockedbyclient");
        return;
      }

      let requestUrl;
      try {
        requestUrl = new URL(route.request().url());
      } catch {
        await route.abort("blockedbyclient");
        return;
      }

      if (!["http:", "https:"].includes(requestUrl.protocol)) {
        await route.abort("blockedbyclient");
        return;
      }

      try {
        const addresses = await dns.lookup(requestUrl.hostname, {
          all: true,
          verbatim: true,
        });
        if (
          !addresses.length ||
          addresses.some(({ address }) => !isPublicAddress(address))
        ) {
          await route.abort("blockedbyclient");
          return;
        }
        await route.continue();
      } catch {
        await route.abort("blockedbyclient");
      }
    });

    const page = await context.newPage();
    await page.setExtraHTTPHeaders({
      "User-Agent": "SIDE-DiscoveryBot/1.0",
      Accept: "text/html,application/xhtml+xml",
    });

    const response = await page.goto(url.href, {
      waitUntil: "domcontentloaded",
      timeout: 12000,
    });
    if (!response) {
      throw createError(
        "Browser fallback received no HTTP response",
        "BROWSER_FALLBACK_NO_RESPONSE"
      );
    }

    await page.waitForTimeout(750);

    const result = await page.evaluate((browserOperation) => {
      const canonicalHref =
        document.querySelector('link[rel="canonical"]')?.getAttribute("href") ||
        null;
      const feedLinks = [...document.querySelectorAll('link[rel="alternate"]')]
        .filter((link) => {
          const type = (link.getAttribute("type") || "").toLower();
          return type === "application/rss+xml" || type === "application/atom+xml";
        })
        .map((link) => link.getAttribute("href"))
        .filter(Boolean);
      const faviconHref =
        document.querySelector('link[rel~="icon"]')?.getAttribute("href") ||
        document.querySelector('link[rel~="shortcut"]')?.getAttribute("href") ||
        null;
      const logoHref =
        document.querySelector('meta[property="og:logo"]')?.getAttribute("content") ||
        document.querySelector('meta[name="og:logo"]')?.getAttribute("content") ||
        null;
      const articleUrls = browserOperation === "article_url_discovery"
        ? [...document.querySelectorAll("a[href]")]
            .map((anchor) => anchor.getAttribute("href"))
            .filter(Boolean)
        : [];

      return {
        title: document.querySelector("title")?.textContent?.trim() || null,
        description:
          document.querySelector('meta[name="description"]')?.getAttribute("content")?.trim() ||
          null,
        canonicalHref,
        language: document.documentElement?.getAttribute("lang")?.trim()?.toLowerCase() || null,
        feedLinks,
        faviconHref,
        logoHref,
        articleUrls,
      };
    }, operation);

    const finalUrl = page.url();
    const outputHtml = await page.content();
    if (Buffer.byteLength(outputHtml, "utf8") > 2 * 1024 * 1024) {
      throw createError(
        "Browser fallback output is too large",
        "BROWSER_FALLBACK_OUTPUT_LIMIT"
      );
    }

    const finalUrlObject = normalizeHttpUrl(finalUrl, url.href);
    if (!finalUrlObject) {
      throw createError(
        "Browser fallback returned an invalid final URL",
        "BROWSER_FALLBACK_INVALID_RESPONSE"
      );
    }

    return {
      operation,
      targetUrl: url.href,
      finalUrl: finalUrlObject,
      title: result.title,
      description: result.description,
      canonicalUrl: normalizeHttpUrl(result.canonicalHref, finalUrlObject),
      language: result.language,
      feedLinks: [
        ...new Set(
          result.feedLinks
            .map((feedUrl) => normalizeHttpUrl(feedUrl, finalUrlObject))
            .filter(Boolean)
        ),
      ].slice(0, 10),
      faviconUrl: normalizeHttpUrl(result.faviconHref, finalUrlObject),
      logoUrl: normalizeHttpUrl(result.logoHref, finalUrlObject),
      articleUrls: filteredArticleUrls,
      htmlSize: Buffer.byteLength(outputHtml, "utf8"),
      requestCount,
    };
  } catch (error) {
    if (error.code?.startsWith("BROWSER_FALLBACK")) {
      throw error;
    }
    throw createError(
      "Browser fallback navigation failed",
      "BROWSER_FALLBACK_NAVIGATION_FAILED"
    );
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
  }
};

module.exports = {
  SUPPORTED_OPERATIONS,
  getBrowserFallbackStatus,
  runBrowserFallback,
  validatePublicTarget,
};
