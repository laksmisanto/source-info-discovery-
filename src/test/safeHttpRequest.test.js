const assert = require("node:assert/strict");
const dns = require("node:dns/promises");
const http = require("node:http");
const { afterEach, test } = require("node:test");
const axios = require("axios");
const { safeHttpGet } = require("../utils/safeHttpRequest");

const originalLookup = dns.lookup;
const originalAxiosGet = axios.get;

afterEach(() => {
  dns.lookup = originalLookup;
  axios.get = originalAxiosGet;
});

const stubLookup = (implementation) => {
  dns.lookup = implementation;
};

const stubAxiosGet = (implementation) => {
  axios.get = implementation;
};

const response = (status, headers = {}, data = "") => ({
  status,
  headers,
  data,
  config: {},
  request: {},
});

test("rejects malformed, non-HTTP, credentialed, and internal-host URLs before dispatch", async () => {
  let dispatched = false;
  stubAxiosGet(async () => {
    dispatched = true;
    return response(200);
  });

  for (const url of [
    "not a URL",
    "ftp://example.com/file",
    "http://user:pass@example.com/",
    "http://localhost/",
    "http://localhost./",
    "http://service.internal/",
    "http://printer.local/",
    "http://singlelabel/",
    "http://127.0.0.1/",
    "http://[::1]/",
  ]) {
    await assert.rejects(safeHttpGet(url));
  }

  assert.equal(dispatched, false);
});

test("rejects private, link-local, CGNAT, reserved, multicast, and mapped IP destinations", async () => {
  let dispatched = false;
  stubAxiosGet(async () => {
    dispatched = true;
    return response(200);
  });

  for (const address of [
    "10.0.0.1",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "192.0.2.1",
    "224.0.0.1",
    "198.18.0.1",
    "198.19.255.255",
    "[2001:2::1]",
    "192.0.0.9",
    "[::]",
    "[ff02::1]",
    "[100::1]",
    "[2001:1::1]",
    "[3fff::1]",
    "[64:ff9b:1::1]",
    "[64:ff9b::a00:1]",
    "255.255.255.255",
    "[fc00::1]",
    "[fe80::1]",
    "[2001:db8::1]",
    "[::ffff:127.0.0.1]",
    "[::ffff:10.0.0.1]",
  ]) {
    await assert.rejects(safeHttpGet(`http://${address}/`));
  }

  assert.equal(dispatched, false);
});

test("rejects a hostname if any DNS result is non-public before dispatch", async () => {
  let lookupCount = 0;
  let dispatched = false;
  stubLookup(async () => {
    lookupCount += 1;
    return [
      { address: "93.184.216.34", family: 4 },
      { address: "10.0.0.8", family: 4 },
    ];
  });
  stubAxiosGet(async () => {
    dispatched = true;
    return response(200);
  });

  await assert.rejects(safeHttpGet("https://mixed.example/"), {
    code: "ERR_SSRF_BLOCKED",
  });
  assert.equal(lookupCount, 1);
  assert.equal(dispatched, false);
});

test("pins the request lookup to a validated address and preserves hostname and request limits", async () => {
  let lookupCount = 0;
  let dispatchConfig;
  stubLookup(async (hostname, options) => {
    lookupCount += 1;
    assert.deepEqual(options, { all: true, verbatim: true });
    return [
      { address: "93.184.216.34", family: 4 },
      { address: "2606:4700:4700::1111", family: 6 },
    ];
  });
  stubAxiosGet(async (url, config) => {
    dispatchConfig = { url, config };
    const pinnedLookup = config.httpsAgent.options.lookup;
    await new Promise((resolve, reject) => {
      pinnedLookup("public.example", {}, (error, address, family) => {
        if (error) return reject(error);
        assert.equal(address, "93.184.216.34");
        assert.equal(family, 4);
        resolve();
      });
    });
    return response(200);
  });

  const result = await safeHttpGet("https://public.example/path", {
    timeout: 15000,
    maxContentLength: 2 * 1024 * 1024,
    headers: { Accept: "text/html" },
  });

  assert.equal(lookupCount, 1);
  assert.equal(dispatchConfig.url, "https://public.example/path");
  assert.equal(dispatchConfig.config.proxy, false);
  assert.equal(dispatchConfig.config.maxRedirects, 0);
  assert.ok(dispatchConfig.config.timeout > 0);
  assert.ok(dispatchConfig.config.timeout <= 15000);
  assert.equal(dispatchConfig.config.maxContentLength, 2 * 1024 * 1024);
  assert.equal(dispatchConfig.config.headers.Accept, "text/html");
  assert.equal(dispatchConfig.config.httpsAgent.options.servername, "public.example");
  assert.equal(result.finalUrl, "https://public.example/path");
});

test("redirects are revalidated and a blocked destination is never dispatched", async () => {
  const dispatchedUrls = [];
  stubLookup(async (hostname) => {
    if (hostname === "public.example") {
      return [{ address: "93.184.216.34", family: 4 }];
    }
    return [{ address: "127.0.0.1", family: 4 }];
  });
  stubAxiosGet(async (url) => {
    dispatchedUrls.push(url);
    return response(302, { location: "http://127.0.0.1/admin" });
  });

  await assert.rejects(safeHttpGet("https://public.example/start"), {
    code: "ERR_SSRF_BLOCKED",
  });
  assert.deepEqual(dispatchedUrls, ["https://public.example/start"]);
});

test("checks and follows public redirects, returning the final URL", async () => {
  const lookedUpHosts = [];
  const dispatchedUrls = [];
  stubLookup(async (hostname) => {
    lookedUpHosts.push(hostname);
    return [{ address: hostname === "one.example" ? "93.184.216.34" : "1.1.1.1", family: 4 }];
  });
  stubAxiosGet(async (url, config) => {
    dispatchedUrls.push(url);
    assert.ok(config.timeout > 0);
    assert.ok(config.timeout <= 15000);
    if (url === "https://one.example/start") {
      return response(302, { location: "https://two.example/final" });
    }
    return response(200, {}, "<html></html>");
  });

  const result = await safeHttpGet("https://one.example/start", {
    timeout: 15000,
    maxRedirects: 5,
    maxContentLength: 2 * 1024 * 1024,
  });

  assert.deepEqual(lookedUpHosts, ["one.example", "two.example"]);
  assert.deepEqual(dispatchedUrls, [
    "https://one.example/start",
    "https://two.example/final",
  ]);
  assert.equal(result.finalUrl, "https://two.example/final");
});

test("refuses redirects beyond the configured maximum", async () => {
  let lookupCount = 0;
  let dispatchedCount = 0;
  stubLookup(async () => {
    lookupCount += 1;
    return [{ address: "93.184.216.34", family: 4 }];
  });
  stubAxiosGet(async () => {
    dispatchedCount += 1;
    return response(302, { location: "/next" });
  });

  await assert.rejects(
    safeHttpGet("https://public.example/start", { maxRedirects: 1 }),
    { code: "ERR_FR_TOO_MANY_REDIRECTS" }
  );
  assert.equal(dispatchedCount, 2);
  assert.equal(lookupCount, 2);
});

test("does not resolve DNS again after the validated address is pinned", async () => {
  let lookupCount = 0;
  stubLookup(async () => {
    lookupCount += 1;
    return [{ address: "93.184.216.34", family: 4 }];
  });
  stubAxiosGet(async (_url, config) => {
    const pinnedLookup = config.httpAgent.options.lookup;
    pinnedLookup("public.example", {}, (error, address, family) => {
      assert.ifError(error);
      assert.equal(address, "93.184.216.34");
      assert.equal(family, 4);
    });
    return response(200);
  });

  await safeHttpGet("http://public.example/");
  assert.equal(lookupCount, 1);
});

test("marks only Axios maxContentLength overflows with the response-size code", async () => {
  const limit = 8 * 1024 * 1024;
  stubLookup(async () => [{ address: "93.184.216.34", family: 4 }]);

  stubAxiosGet(async (_url, config) => {
    throw new axios.AxiosError(
      `maxContentLength size of ${limit} exceeded`,
      axios.AxiosError.ERR_BAD_RESPONSE,
      config
    );
  });

  await assert.rejects(
    safeHttpGet("https://public.example/", { maxContentLength: limit }),
    { code: "RESPONSE_SIZE_LIMIT_EXCEEDED" }
  );

  stubAxiosGet(async (_url, config) => {
    throw new axios.AxiosError(
      "upstream response could not be decoded",
      axios.AxiosError.ERR_BAD_RESPONSE,
      config
    );
  });

  await assert.rejects(
    safeHttpGet("https://public.example/", { maxContentLength: limit }),
    { code: "ERR_BAD_RESPONSE" }
  );
});

test("applies the request timeout to DNS resolution and dispatches no request after timeout", async () => {
  let dispatched = false;
  stubLookup(
    () =>
      new Promise((resolve) => {
        setTimeout(() => resolve([{ address: "93.184.216.34", family: 4 }]), 30);
      })
  );
  stubAxiosGet(async () => {
    dispatched = true;
    return response(200);
  });

  await assert.rejects(
    safeHttpGet("https://public.example/", { timeout: 5 }),
    { code: "ECONNABORTED" }
  );
  assert.equal(dispatched, false);
});

test("allows public IPv6 and globally mapped IPv4 addresses", async () => {
  const dispatchedUrls = [];
  stubAxiosGet(async (url) => {
    dispatchedUrls.push(url);
    return response(200);
  });

  await safeHttpGet("http://[2606:4700:4700::1111]/");
  await safeHttpGet("http://[::ffff:8.8.8.8]/");
  await safeHttpGet("http://[64:ff9b::808:808]/");

  assert.deepEqual(dispatchedUrls, [
    "http://[2606:4700:4700::1111]/",
    "http://[::ffff:808:808]/",
    "http://[64:ff9b::808:808]/",
  ]);
});

test("Axios enforces the preserved response-size limit and timeout", async () => {
  const limit = 2 * 1024 * 1024;
  const assetLimit = 8 * 1024 * 1024;
  const server = http.createServer((req, res) => {
    if (req.url === "/slow") {
      setTimeout(() => res.end("late"), 50);
      return;
    }

    const bodyLength = {
      "/below": limit - 1,
      "/above": limit + 1,
      "/asset-below": assetLimit - 1,
      "/asset-above": assetLimit + 1,
    }[req.url];
    const body = Buffer.alloc(bodyLength);
    res.writeHead(200, {
      "Content-Type": "text/html",
      "Content-Length": body.length,
    });
    res.end(body);
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const belowLimit = await originalAxiosGet(`${baseUrl}/below`, {
      timeout: 15000,
      maxContentLength: limit,
      proxy: false,
    });
    assert.equal(belowLimit.data.length, limit - 1);

    await assert.rejects(
      originalAxiosGet(`${baseUrl}/above`, {
        timeout: 15000,
        maxContentLength: limit,
        proxy: false,
      }),
      { code: "ERR_BAD_RESPONSE" }
    );

    const belowAssetLimit = await originalAxiosGet(
      `${baseUrl}/asset-below`,
      {
        timeout: 15000,
        maxContentLength: assetLimit,
        proxy: false,
      }
    );
    assert.equal(belowAssetLimit.data.length, assetLimit - 1);

    const overflowError = await originalAxiosGet(
      `${baseUrl}/asset-above`,
      {
        timeout: 15000,
        maxContentLength: assetLimit,
        proxy: false,
      }
    ).then(
      () => assert.fail("Axios should reject a response above the configured limit"),
      (error) => error
    );
    assert.equal(overflowError.code, "ERR_BAD_RESPONSE");
    assert.equal(
      overflowError.message,
      `maxContentLength size of ${assetLimit} exceeded`
    );

    stubLookup(async () => [{ address: "93.184.216.34", family: 4 }]);
    stubAxiosGet(async () => {
      throw overflowError;
    });
    await assert.rejects(
      safeHttpGet("https://public.example/", {
        maxContentLength: assetLimit,
      }),
      { code: "RESPONSE_SIZE_LIMIT_EXCEEDED" }
    );

    await assert.rejects(
      originalAxiosGet(`${baseUrl}/slow`, { timeout: 5, proxy: false }),
      { code: "ECONNABORTED" }
    );
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});
