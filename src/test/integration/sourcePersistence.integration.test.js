const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const mongoose = require("mongoose");
const { test } = require("node:test");
const Source = require("../../models/source.model");

const getTestMongoUri = () => {
  const uri = process.env.TEST_MONGODB_URI;

  if (!uri) {
    throw new Error(
      "TEST_MONGODB_URI is required. Set it to a dedicated MongoDB database whose name ends with _test."
    );
  }

  let databaseName;

  try {
    databaseName = decodeURIComponent(new URL(uri).pathname.slice(1));
  } catch {
    throw new Error(
      "TEST_MONGODB_URI must be a valid MongoDB URI for a database whose name ends with _test."
    );
  }

  if (!databaseName || !databaseName.endsWith("_test")) {
    throw new Error(
      "TEST_MONGODB_URI must target a dedicated database whose name ends with _test."
    );
  }

  return uri;
};

test("persists and reloads a Source document in the dedicated test database", async () => {
  const uri = getTestMongoUri();
  let connectionAttempted = false;
  let sourceId;
  let saved = false;

  try {
    connectionAttempted = true;
    try {
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    } catch {
      throw new Error(
        "Could not connect using TEST_MONGODB_URI. Check the dedicated test database connection."
      );
    }

    const uniqueId = randomUUID();
    const source = new Source({
      name: `Integration Test Source ${uniqueId}`,
      slug: `integration-test-${uniqueId}`,
      site: `https://integration-${uniqueId}.example.test`,
      domain: `integration-${uniqueId}.example.test`,
      language: "en",
      country: "Test",
    });
    sourceId = source._id;

    await source.save();
    saved = true;

    const reloaded = await Source.findById(sourceId);
    assert.ok(reloaded, "the saved Source document should be reloadable");
    assert.equal(reloaded.name, source.name);
    assert.equal(reloaded.slug, source.slug);
    assert.equal(reloaded.site, source.site);
    assert.equal(reloaded.domain, source.domain);
    assert.equal(reloaded.language, "en");
    assert.equal(reloaded.country, "Test");
  } finally {
    try {
      if (sourceId && mongoose.connection.readyState === 1) {
        const deletion = await Source.deleteOne({ _id: sourceId });
        if (saved) {
          assert.equal(deletion.deletedCount, 1, "the test Source document should be deleted");
        }
      }
    } finally {
      if (connectionAttempted) {
        await mongoose.disconnect();
      }
    }
  }
});
