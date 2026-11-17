const cheerio = require('cheerio');
const { safeHttpGet } = require("../utils/safeHttpRequest");

const discoverWebsite = async(websiteUrl)=>{
  const response = await safeHttpGet(websiteUrl,{
    timeout: 15000, // 15 seconds timeout
    maxRedirects: 5, // Limit the number of redirects
    maxContentLength: 8 * 1024 * 1024, // Limit the response size to 8MB
    headers:{
      'User-Agent': 'SIDE-DiscoveryBot/1.0',
      Accept:'text/html'
    }
  });
  const contentType = response.headers['content-type'] || '';

  if(!contentType.includes('text/html')){
    throw new Error('Website did not return HTML');
  }
  const $ = cheerio.load(response.data);
  const title = $('title').first().text().trim() || null;
  const description = $('meta[name="description"]').attr('content')?.trim() || null;
  const canonicalUrl = $('link[rel = "canonical"]').attr("href")?.trim() || null;
  const language = $('html').attr('lang')?.trim() || null;

  return {
    title,
    description,
    canonicalUrl,
    language,
    discoveredAt: new Date(),
  };
};

module.exports = {
  discoverWebsite,
}
