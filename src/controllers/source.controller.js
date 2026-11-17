
const sourceService = require("../services/source.service");
const asyncHandler = require("../utils/asyncHandler");

const sendDiscoveryResponse = (res, result, successMessage) => {
  const { source, discovery } = result;

  if (discovery.status === "failed") {
    return res.status(502).json({
      success: false,
      message: "Discovery failed because the upstream source could not be processed",
      data: source,
      discovery,
    });
  }

  const isPartial = discovery.status === "partial";

  return res.status(200).json({
    success: true,
    message: isPartial
      ? "Discovery completed with partial results"
      : successMessage,
    data: source,
    discovery,
  });
};

// Create source
const createSource = asyncHandler(async (req, res) => {
  const source = await sourceService.createSource(req.body);

  res.status(201).json({
    success: true,
    message: "Source created successfully",
    data: source,
  });
});

// Get all sources
const getSources = asyncHandler(async (req, res) => {
  const sources = await sourceService.getSources();

  res.status(200).json({
    success: true,
    message: "Sources retrieved successfully",
    data: sources,
  });
});

// Get source by ID
const getSourceById = asyncHandler(async (req, res) => {
  const source = await sourceService.getSourceById(req.params.id);

  if (!source) {
    return res.status(404).json({
      success: false,
      message: "Source not found",
    });
  }

  res.status(200).json({
    success: true,
    message: "Source retrieved successfully",
    data: source,
  });
});

// Update source
const updateSource = asyncHandler(async (req, res) => {
  const source = await sourceService.updateSource(
    req.params.id,
    req.body
  );

  if (!source) {
    return res.status(404).json({
      success: false,
      message: "Source not found",
    });
  }

  res.status(200).json({
    success: true,
    message: "Source updated successfully",
    data: source,
  });
});

// Delete source
const deleteSource = asyncHandler(async (req, res) => {
  const source = await sourceService.deleteSource(req.params.id);

  if (!source) {
    return res.status(404).json({
      success: false,
      message: "Source not found",
    });
  }

  res.status(200).json({
    success: true,
    message: "Source deleted successfully",
    data: source,
  });
});

// Discover source website information
const discoverSourceWebsite = asyncHandler(async(req, res) =>{
  const source = await sourceService.discoverSourceWebsite(req.params.id);

  if(!source){
    return res.status(404).json({
      success: false,
      message: "Source not found",
    });
  }
  sendDiscoveryResponse(
    res,
    source,
    "Website discovery completed successfully"
  );
});

// Discover source feeds
const discoverSourceFeeds = asyncHandler(async (req, res) => {
  const source = await sourceService.discoverSourceFeeds(
    req.params.id
  );

  if (!source) {
    return res.status(404).json({
      success: false,
      message: "Source not found",
    });
  }

  sendDiscoveryResponse(
    res,
    source,
    "Feed discovery completed successfully"
  );
});

 // discover source sitemaps controller

  const discoverSourceSitemaps = asyncHandler(async(req, res)=>{
    const source = await sourceService.discoverSourceSitemaps(req.params.id);

  if(!source){
    return res.status(404).json({
      success: false,
      message: "Source not found",
    });
  }

  sendDiscoveryResponse(
    res,
    source,
    "Sitemap discovery completed successfully."
  );

}) // discover source sitemaps controller

// discover source assets logo, favicon
const discoverSourceAssets = asyncHandler(async (req, res) => {
  const source = await sourceService.discoverSourceAssets(
    req.params.id
  );

  if (!source) {
    return res.status(404).json({
      success: false,
      message: "Source not found",
    });
  }

  sendDiscoveryResponse(
    res,
    source,
    "Asset discovery completed successfully"
  );
});

const discoverSourceArticles = asyncHandler(async (req, res) => {
  const source = await sourceService.discoverSourceArticles(req.params.id);
  if (!source) {
    return res.status(404).json({
      success: false,
      message: "Source not found",
    });
  }
  sendDiscoveryResponse(
    res,
    source,
    "Article URL discovery completed successfully"
  );
});


module.exports = {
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
};
