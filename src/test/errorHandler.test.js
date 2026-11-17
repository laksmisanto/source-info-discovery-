const assert = require("node:assert/strict");
const http = require("node:http");
const { after, before, test } = require("node:test");
const express = require("express");
const errorHandler = require("../middleware/errorHandler");
const validateSource = require("../middleware/validateSource");
const asyncHandler = require("../utils/asyncHandler");
const sourceController = require("../controllers/source.controller");
const sourceService = require("../services/source.service");

let appServer;

const startServer = async (app) => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server;
};

const request = (server, { method = "GET", path = "/", body, headers = {} } = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: server.address().port,
        method,
        path,
        headers,
      },
      (res) => {
        let responseBody = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          responseBody += chunk;
        });
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode,
            body: responseBody ? JSON.parse(responseBody) : null,
          });
        });
      }
    );

    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });

before(async () => {
  const app = require("../app");
  appServer = await startServer(app);
});

after(async () => {
  if (appServer) {
    await new Promise((resolve, reject) =>
      appServer.close((error) => (error ? reject(error) : resolve()))
    );
  }
});

test("malformed JSON receives HTTP 400 through the Express application", async () => {
  const result = await request(appServer, {
    method: "POST",
    path: "/api/sources",
    body: '{"name":',
    headers: {
      "Content-Type": "application/json",
      "Content-Length": "8",
    },
  });

  assert.equal(result.statusCode, 400);
  assert.deepEqual(result.body, {
    success: false,
    message: "Invalid JSON request body",
  });
});

test("create validation errors retain HTTP 400 and the validation response shape", async () => {
  const app = express();
  app.use(express.json());
  app.post("/sources", validateSource, (_req, res) => res.status(201).end());
  app.use(errorHandler);
  const server = await startServer(app);

  try {
    const result = await request(server, {
      method: "POST",
      path: "/sources",
      body: JSON.stringify({ name: "Incomplete" }),
      headers: { "Content-Type": "application/json" },
    });

    assert.equal(result.statusCode, 400);
    assert.equal(result.body.success, false);
    assert.equal(result.body.message, "validation failed");
    assert.ok(result.body.error.includes("Slug is required and must be a non-empty string"));
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});

test("missing resources retain the controller-level HTTP 404 response", async () => {
  const originalGetSourceById = sourceService.getSourceById;
  sourceService.getSourceById = async () => null;
  const app = express();
  app.get("/sources/:id", sourceController.getSourceById);
  app.use(errorHandler);
  const server = await startServer(app);

  try {
    const result = await request(server, {
      path: "/sources/507f1f77bcf86cd799439011",
    });

    assert.equal(result.statusCode, 404);
    assert.deepEqual(result.body, {
      success: false,
      message: "Source not found",
    });
  } finally {
    sourceService.getSourceById = originalGetSourceById;
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});

test("Mongoose validation, invalid ObjectId, and duplicate-key mappings are preserved", () => {
  const cases = [
    [{ name: "ValidationError" }, 400, "Database validation failed"],
    [{ name: "CastError" }, 400, "Invalid resource ID"],
    [{ code: 11000 }, 409, "A resource with this value already exists"],
    [{ status: 400, statusCode: 400, message: "untrusted status" }, 500, "Internal Server Error"],
  ];

  for (const [error, statusCode, message] of cases) {
    let responseStatus;
    let responseBody;
    errorHandler(error, {}, {
      headersSent: false,
      status(code) {
        responseStatus = code;
        return this;
      },
      json(body) {
        responseBody = body;
        return this;
      },
    }, assert.fail);

    assert.equal(responseStatus, statusCode);
    assert.deepEqual(responseBody, { success: false, message });
  }
});

test("Mongoose validation logs sanitized field diagnostics without exposing rejected values", () => {
  const originalConsoleError = console.error;
  const logged = [];
  const rejectedValue = "private-rejected-value";
  console.error = (...args) => logged.push(args);

  try {
    const error = {
      name: "ValidationError",
      code: undefined,
      errors: {
        name: {
          path: "name",
          name: "ValidatorError",
          kind: "required",
          value: rejectedValue,
          message: `${rejectedValue} is required`,
          stack: "private stack",
        },
        domain: {
          path: "domain",
          name: "CastError",
          kind: "String",
          value: rejectedValue,
        },
      },
    };
    let responseStatus;
    let responseBody;

    errorHandler(error, {}, {
      headersSent: false,
      status(code) {
        responseStatus = code;
        return this;
      },
      json(body) {
        responseBody = body;
        return this;
      },
    }, assert.fail);

    assert.equal(responseStatus, 400);
    assert.deepEqual(responseBody, {
      success: false,
      message: "Database validation failed",
    });
    assert.deepEqual(logged[0][1].validationErrors, [
      { path: "name", name: "ValidatorError", kind: "required" },
      { path: "domain", name: "CastError", kind: "String" },
    ]);
    assert.equal(JSON.stringify(logged).includes(rejectedValue), false);
    assert.equal(JSON.stringify(logged).includes("private stack"), false);
  } finally {
    console.error = originalConsoleError;
  }
});

test("validation logging safely handles missing and malformed error properties", () => {
  const originalConsoleError = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args);

  try {
    const cases = [
      { name: "ValidationError" },
      { name: "ValidationError", errors: null },
      {
        name: "ValidationError",
        errors: {
          missingFields: null,
          malformedFields: "not-an-error-object",
          partialField: { path: "partial.path" },
        },
      },
    ];

    for (const error of cases) {
      let responseStatus;
      errorHandler(error, {}, {
        headersSent: false,
        status(code) {
          responseStatus = code;
          return this;
        },
        json() {
          return this;
        },
      }, assert.fail);
      assert.equal(responseStatus, 400);
    }

    assert.deepEqual(logged[0][1].validationErrors, []);
    assert.deepEqual(logged[1][1].validationErrors, []);
    assert.deepEqual(logged[2][1].validationErrors, [
      { path: "missingFields", name: undefined, kind: undefined },
      { path: "malformedFields", name: undefined, kind: undefined },
      { path: "partial.path", name: undefined, kind: undefined },
    ]);
  } finally {
    console.error = originalConsoleError;
  }
});

test("unexpected async errors return generic 500 and do not expose details", async () => {
  const secretMessage = "upstream token and private URL";
  const originalConsoleError = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args);

  const app = express();
  app.get(
    "/failure",
    asyncHandler(async () => {
      throw new Error(secretMessage);
    })
  );
  app.use(errorHandler);
  const server = await startServer(app);

  try {
    const result = await request(server, { path: "/failure" });

    assert.equal(result.statusCode, 500);
    assert.deepEqual(result.body, {
      success: false,
      message: "Internal Server Error",
    });
    assert.equal(JSON.stringify(result.body).includes(secretMessage), false);
    assert.equal(JSON.stringify(result.body).includes("stack"), false);
    assert.equal(logged.length, 1);
    assert.equal(logged[0][0], "Request error");
    assert.deepEqual(logged[0][1], {
      name: "Error",
      code: undefined,
      type: undefined,
      statusCode: 500,
    });
    assert.equal(JSON.stringify(logged).includes(secretMessage), false);
  } finally {
    console.error = originalConsoleError;
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});
