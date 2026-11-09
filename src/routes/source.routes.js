const express = require("express");

const {
  createSource,
  getSources,
  getSourceById,
  updateSource,
  deleteSource,
  discoverSourceWebsite,
  discoverSourceFeeds,
  discoverSourceSitemaps,
  discoverSourceAssets,
} = require("../controllers/source.controller");

const validateSource = require("../middleware/validateSource");

const router = express.Router();

router.post("/", validateSource, createSource);

router.get("/", getSources);

router.get("/:id", getSourceById);

router.patch("/:id", updateSource);

router.delete("/:id", deleteSource);

router.post("/:id/discover", discoverSourceWebsite);

router.post("/:id/discover-feeds", discoverSourceFeeds);

router.post("/:id/discover-sitemap", discoverSourceSitemaps);

router.post("/:id/discover-assets", discoverSourceAssets)


module.exports = router;
