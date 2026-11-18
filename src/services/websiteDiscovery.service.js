const cheerio = require('cheerio');
const { safeHttpGet } = require("../utils/safeHttpRequest");
const { isHtmlMediaType } = require("../utils/normalize");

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

  if(!isHtmlMediaType(contentType)){
    throw new Error('Website did not return HTML');
  }
  const $ = cheerio.load(response.data);
  const title = $('title').first().text().trim() || null;
  const description = $('meta[name="description"]').attr('content')?.trim() || null;
  let canonicalUrl = null;
  const canonicalHref = $('link[rel="canonical"]').first().attr("href")?.trim();
  if (canonicalHref) {
    try {
      const url = new URL(canonicalHref, response.finalUrl);
      if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) {
        url.hash = "";
        canonicalUrl = url.href;
      }
    } catch {
      canonicalUrl = null;
    }
  }
  const language = $('html').attr('lang')?.trim().toLowerCase() || null;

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
