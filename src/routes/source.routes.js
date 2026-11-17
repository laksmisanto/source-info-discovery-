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
  discoverSourceArticles,
} = require("../controllers/source.controller");

const validateSource = require("../middleware/validateSource");
const validateSourceUpdate = require("../middleware/validateSourceUpdate");

const router = express.Router();

router.post("/", validateSource, createSource);

router.get("/", getSources);

router.get("/:id", getSourceById);

router.patch("/:id", validateSourceUpdate, updateSource);

router.delete("/:id", deleteSource);

router.post("/:id/discover", discoverSourceWebsite);

router.post("/:id/discover-feeds", discoverSourceFeeds);

router.post("/:id/discover-sitemap", discoverSourceSitemaps);

router.post("/:id/discover-assets", discoverSourceAssets)

router.post("/:id/discover-articles", discoverSourceArticles);


module.exports = router;
