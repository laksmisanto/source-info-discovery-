const Source = require("../models/source.model");

const source = new Source({
  name: 'Example News',
  slug: 'example-news',
  site: 'https://example.com',
  domain: 'example.com',
  language: 'en',
  country: 'United States',
})
console.log(source);
