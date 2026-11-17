const assert = require("node:assert/strict");
const dns = require("node:dns/promises");
const { afterEach, test } = require("node:test");
const axios = require("axios");
const Source = require("../models/source.model");
const sourceService = require("../services/source.service");
const { discoverWebsite } = require("../services/websiteDiscovery.service");

const originalLookup = dns.lookup;
const originalAxiosGet = axios.get;
const originalFindById = Source.findById;

let requestConfig;

afterEach(() => {
  dns.lookup = originalLookup;
  axios.get = originalAxiosGet;
  Source.findById = originalFindById;
  requestConfig = undefined;
});

const stubPublicDns = () => {
  dns.lookup = async () => [{ address: "93.184.216.34", family: 4 }];
};

const stubAxiosResponse = (body) => {
  axios.get = async (url, config) => {
    requestConfig = config;
    const responseSize = Buffer.byteLength(body);

    if (responseSize > config.maxContentLength) {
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

test("website discovery accepts HTML larger than 2 MiB below its 8 MiB cap", async () => {
  stubPublicDns();
  const body = `<html lang="en"><head><title>Large page</title></head><body>${"x".repeat(
    3 * 1024 * 1024
  )}</body></html>`;
  assert.ok(Buffer.byteLength(body) > 2 * 1024 * 1024);
  assert.ok(Buffer.byteLength(body) < 8 * 1024 * 1024);
  stubAxiosResponse(body);

  const result = await discoverWebsite("https://source.example/");

  assert.equal(requestConfig.maxContentLength, 8 * 1024 * 1024);
  assert.equal(result.title, "Large page");
  assert.equal(result.language, "en");
});

test("website response above 8 MiB is reported with the sanitized size-limit code", async () => {
  stubPublicDns();
  const body = `<html><title>Large page</title></html>${"x".repeat(
    8 * 1024 * 1024
  )}`;
  assert.ok(Buffer.byteLength(body) > 8 * 1024 * 1024);
  stubAxiosResponse(body);

  const source = {
    site: "https://source.example/",
    discovery: { website: { title: "Previously discovered" } },
    async save() {
      assert.fail("failed discovery must not persist");
    },
  };
  Source.findById = async () => source;

  const result = await sourceService.discoverSourceWebsite("source-id");

  assert.equal(requestConfig.maxContentLength, 8 * 1024 * 1024);
  assert.equal(result.discovery.status, "failed");
  assert.deepEqual(result.discovery.errors, [
    { stage: "website", code: "RESPONSE_SIZE_LIMIT_EXCEEDED" },
  ]);
  assert.equal(JSON.stringify(result.discovery).includes("maxContentLength"), false);
});
