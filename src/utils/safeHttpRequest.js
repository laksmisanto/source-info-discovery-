const dns = require("node:dns/promises");
const http = require("node:http");
const https = require("node:https");
const { isIP } = require("node:net");
const axios = require("axios");
const ipaddr = require("ipaddr.js");

const redirectStatuses = new Set([301, 302, 303, 307, 308]);
const localHostnameSuffixes = [
  ".localhost",
  ".local",
  ".localdomain",
  ".internal",
  ".home.arpa",
  ".lan",
  ".home",
  ".intranet",
  ".corp",
];

const ipv4BenchmarkingRange = ipaddr.parseCIDR("198.18.0.0/15");
const ipv6BenchmarkingRange = ipaddr.parseCIDR("2001:2::/48");
const ipv6NonPublicRanges = [
  ipaddr.parseCIDR("64:ff9b:1::/48"),
  ipaddr.parseCIDR("100::/64"),
  ipaddr.parseCIDR("2001::/23"),
  ipaddr.parseCIDR("3fff::/20"),
];
const ipv6WellKnownNat64Range = ipaddr.parseCIDR("64:ff9b::/96");

const withTimeout = (promise, timeout) => {
  if (!Number.isFinite(timeout) || timeout <= 0) {
    return promise;
  }

  let timer;
  const timeoutPromise = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new axios.AxiosError(
          `timeout of ${timeout}ms exceeded`,
          axios.AxiosError.ECONNABORTED
        )
      );
    }, timeout);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    clearTimeout(timer);
  });
};

const createError = (message, code = "ERR_SSRF_BLOCKED") => {
  const error = new Error(message);
  error.code = code;
  return error;
};

const markResponseSizeLimitError = (error) => {
  const limit = error.config?.maxContentLength;
  const expectedMessage = `maxContentLength size of ${limit} exceeded`;

  if (
    axios.isAxiosError(error) &&
    error.code === axios.AxiosError.ERR_BAD_RESPONSE &&
    Number.isFinite(limit) &&
    limit >= 0 &&
    error.message === expectedMessage
  ) {
    error.code = "RESPONSE_SIZE_LIMIT_EXCEEDED";
  }

  return error;
};

const parseAddress = (address) => {
  let parsedAddress;

  try {
    parsedAddress = ipaddr.parse(address);
  } catch {
    throw createError("Invalid IP address returned for outbound request");
  }

  if (
    parsedAddress.kind() === "ipv6" &&
    parsedAddress.isIPv4MappedAddress()
  ) {
    parsedAddress = parsedAddress.toIPv4Address();
  }

  return parsedAddress;
};

const isPublicAddress = (address) => {
  const parsedAddress = parseAddress(address);

  if (
    (parsedAddress.kind() === "ipv4" &&
      parsedAddress.match(ipv4BenchmarkingRange)) ||
    (parsedAddress.kind() === "ipv6" &&
      (parsedAddress.match(ipv6BenchmarkingRange) ||
        ipv6NonPublicRanges.some((range) => parsedAddress.match(range))))
  ) {
    return false;
  }

  if (
    parsedAddress.kind() === "ipv6" &&
    parsedAddress.match(ipv6WellKnownNat64Range)
  ) {
    const embeddedIpv4 = ipaddr.fromByteArray(
      parsedAddress.toByteArray().slice(12)
    );
    return isPublicAddress(embeddedIpv4.toString());
  }

  return parsedAddress.range() === "unicast";
};

const parseRequestUrl = (value) => {
  let url;

  try {
    url = new URL(value);
  } catch {
    throw createError("Invalid outbound URL");
  }

  if (!["http:", "https:"].includes(url.protocol)) {
    throw createError("Only HTTP and HTTPS outbound URLs are allowed");
  }

  if (url.username || url.password) {
    throw createError("Outbound URLs must not contain credentials");
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const policyHostname = hostname.replace(/\.$/, "");

  if (
    !policyHostname ||
    (!policyHostname.includes(".") && !isIP(policyHostname)) ||
    policyHostname === "localhost" ||
    localHostnameSuffixes.some((suffix) => policyHostname.endsWith(suffix))
  ) {
    throw createError("Local and internal hostnames are not allowed");
  }

  return { url, hostname };
};

const resolvePublicAddresses = async (hostname, timeout) => {
  if (isIP(hostname)) {
    if (!isPublicAddress(hostname)) {
      throw createError("Outbound requests to non-public IP addresses are not allowed");
    }

    return [{ address: hostname, family: isIP(hostname) }];
  }

  let addresses;

  try {
    addresses = await withTimeout(
      dns.lookup(hostname, { all: true, verbatim: true }),
      timeout
    );
  } catch (error) {
    if (error.code === axios.AxiosError.ECONNABORTED) {
      throw error;
    }

    throw createError(`Unable to resolve outbound hostname: ${hostname}`, "ERR_OUTBOUND_DNS");
  }

  if (addresses.length === 0) {
    throw createError(`Outbound hostname resolved to no addresses: ${hostname}`, "ERR_OUTBOUND_DNS");
  }

  for (const { address } of addresses) {
    if (!isPublicAddress(address)) {
      throw createError("Outbound hostname resolves to a non-public IP address");
    }
  }

  return addresses;
};

const createPinnedLookup = (hostname, selectedAddress) => {
  const normalizedHostname = hostname.toLowerCase();

  return (requestedHostname, options, callback) => {
    if (typeof options === "function") {
      callback = options;
      options = {};
    }

    const requested = requestedHostname.replace(/^\[|\]$/g, "").toLowerCase();

    if (requested !== normalizedHostname) {
      return callback(createError("Outbound connection hostname did not match the validated URL"));
    }

    if (options && options.all) {
      return callback(null, [selectedAddress]);
    }

    return callback(null, selectedAddress.address, selectedAddress.family);
  };
};

const createAgent = (url, hostname, selectedAddress) => {
  const agentOptions = {
    keepAlive: false,
    lookup: createPinnedLookup(hostname, selectedAddress),
  };

  if (url.protocol === "https:" && !isIP(hostname)) {
    agentOptions.servername = hostname;
  }

  return url.protocol === "https:"
    ? new https.Agent(agentOptions)
    : new http.Agent(agentOptions);
};

const safeHttpGet = async (value, options = {}) => {
  const { maxRedirects = 5, timeout, ...requestOptions } = options;
  let currentValue = value;
  const startedAt = Date.now();
  const getRemainingTimeout = () =>
    Number.isFinite(timeout) && timeout > 0
      ? Math.max(0, timeout - (Date.now() - startedAt))
      : timeout;

  for (let redirects = 0; ; redirects += 1) {
    const { url, hostname } = parseRequestUrl(currentValue);
    const remainingTimeout = getRemainingTimeout();

    if (remainingTimeout === 0) {
      throw new axios.AxiosError(
        `timeout of ${timeout}ms exceeded`,
        axios.AxiosError.ECONNABORTED
      );
    }

    const addresses = await resolvePublicAddresses(hostname, remainingTimeout);
    const agent = createAgent(url, hostname, addresses[0]);
    let response;

    try {
      const requestTimeout = getRemainingTimeout();

      if (requestTimeout === 0) {
        throw new axios.AxiosError(
          `timeout of ${timeout}ms exceeded`,
          axios.AxiosError.ECONNABORTED
        );
      }

      response = await axios.get(url.href, {
        ...requestOptions,
        ...(timeout === undefined ? {} : { timeout: requestTimeout }),
        maxRedirects: 0,
        proxy: false,
        httpAgent: url.protocol === "http:" ? agent : undefined,
        httpsAgent: url.protocol === "https:" ? agent : undefined,
        validateStatus: (status) =>
          status < 300 || redirectStatuses.has(status),
      });
    } catch (error) {
      throw markResponseSizeLimitError(error);
    } finally {
      agent.destroy();
    }

    if (!redirectStatuses.has(response.status)) {
      response.finalUrl = url.href;
      return response;
    }

    const location = response.headers.location;

    if (!location) {
      throw new axios.AxiosError(
        `Request failed with status code ${response.status}`,
        axios.AxiosError.ERR_BAD_REQUEST,
        response.config,
        response.request,
        response
      );
    }

    if (redirects >= maxRedirects) {
      throw createError("Maximum outbound redirect count exceeded", "ERR_FR_TOO_MANY_REDIRECTS");
    }

    try {
      currentValue = new URL(location, url).href;
    } catch {
      throw createError("Invalid outbound redirect URL");
    }
  }
};

module.exports = {
  safeHttpGet,
};
