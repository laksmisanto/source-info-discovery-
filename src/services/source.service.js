const Source = require('../models/source.model');
const websiteDiscoveryService = require('./websiteDiscovery.service');
const sitemapDiscoveryService = require('./sitemapDiscovery.service')
const feedDiscoveryService = require("./feedDiscovery.service");
const assetDiscoveryService = require("./assetDiscovery.service");

// Create a new Source
const createSource = async(sourceData)=>{
  return await Source.create(sourceData);
};
// Get all sources
const getSources = async()=>{
  return await Source.find();
};

// Get source by ID
const getSourceById = async(sourceId)=>{
  return await Source.findById(sourceId);
};

// Update source by ID
const updateSource = async(sourceId, sourceData)=>{
  return await Source.findByIdAndUpdate(
    sourceId,
    sourceData,
    {
      new:true,
      validation: true
    }
  );
};

// Delete source by ID
const deleteSource = async(sourceId)=>{
  return await Source.findByIdAndDelete(sourceId);
};

// Discover website information and update the source
const discoverSourceWebsite = async (sourceId)=>{
  const source = await Source.findById(sourceId);
  if(!source){
    return null;
  }
  const websiteDiscovery = await websiteDiscoveryService.discoverWebsite(source.site);
  source.discovery.website = websiteDiscovery;
  await source.save();
  return source;
}

// Discover source feed

const discoverSourceFeeds = async (sourceId) => {
  const source = await Source.findById(sourceId);

  if (!source) {
    return null;
  }

  const discoveredFeeds =
    await feedDiscoveryService.discoverFeeds(source.site);

  source.feeds = discoveredFeeds;

  await source.save();

  return source;
};

// Discover source sitemap
  const discoverSourceSitemaps = async (sourceId)=>{
    const source = await Source.findById(sourceId);

    if(!source){
      return null;
    }
    // Discover robots.txt
    const robots = await sitemapDiscoveryService.discoverRobots(source.site);

    // Discover sitemap candidate URLs
    const sitemapUrls = sitemapDiscoveryService.discoverSitemapUrls(
      robots.content,
      source.site
    );
    const discoveredSitemaps = [];
    // Inspect each sitemap candidate
    for(const sitemapUrl of sitemapUrls){
      try{
        const sitemapType = await sitemapDiscoveryService.inspectSitemap(
          sitemapUrl
        )
        discoveredSitemaps.push({
          url: sitemapUrl,
          type: sitemapType,
          discoveredFrom: sitemapUrl === new URL("/sitemap.xml", source.site).href ? 'conventional' : 'robots.txt',
          discoveredAt: new Date(),
        });
      }catch(error){
        // Skip unavailable or valid sitemap candidates.
      }
    }
    source.set("discovery.robots",{
      url:robots.url,
      status: robots.status,
      discoveredAt: robots.discoveredAt,
    });
    source.set("discovery.sitemaps", discoveredSitemaps);
    await source.save();
    return source;

  } // discover Source Sitemaps end


const discoverSourceAssets = async (sourceId) => {
  const source = await Source.findById(sourceId);

  if (!source) {
    return null;
  }

  const assets = await assetDiscoveryService.discoverAssets(
    source.site
  );

  source.set("discovery.assets", assets);

  await source.save();

  return source;
};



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
}
