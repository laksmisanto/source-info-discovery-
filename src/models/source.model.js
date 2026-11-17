/***
 * Source Model
 * we are create a source model to store the source information in the database
 * name, slug, site, domain, language, country, type, status
 */
const mongoose = require('mongoose');

const sourceSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },

    slug: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
    },

    site: {
      type: String,
      required: true,
      trim: true,
    },
    domain: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },

    language: {
      type: String,
      default: null,
    },

    country: {
      type: String,
      default: null,
    },

    type: {
      type: String,
      default: "news",
    },

    status: {
      type: String,
      default: "active",
    },
    discovery: {
      website: {
        title: { type: String, default: null },
        description: { type: String, default: null },
        canonicalUrl: { type: String, default: null },
        language: { type: String, default: null },
        discoveredAt: { type: Date, default: null },
      },
      feeds: {
        type: [
          {
            url: String,
            type: { type: String },
            title: String,
            description: String,
            siteUrl: String,
            discoveredAt: Date,
          },
        ],
        default: [],
      },
      robots: {
        url: { type: String, default: null },
        status: { type: String, default: null },
        discoveredAt: { type: Date, default: null },
      },
      sitemaps: {
        type: [
          {
            url: String,
            type: { type: String },
            discoveredFrom: String,
            discoveredAt: Date,
          },
        ],
        default: [],
      },
      articles: {
        status: { type: String, default: null },
        discoveredAt: { type: Date, default: null },
        latest: {
          type: [
            {
              url: String,
              canonicalUrl: String,
              title: String,
              publishedAt: Date,
              dateSource: String,
              discoveredFrom: String,
            },
          ],
          default: [],
        },
        patterns: {
          type: [
            {
              pattern: String,
              regex: String,
              sampleCount: Number,
              confidence: String,
              examples: [String],
              discoveredAt: Date,
            },
          ],
          default: [],
        },
      },
      assets: {
        favicon: {
          url: { type: String, default: null },
          discoveredFrom: { type: String, default: null },
          discoveredAt: { type: Date, default: null },
        },

        logo: {
          url: { type: String, default: null },
          discoveredFrom: { type: String, default: null },
          discoveredAt: { type: Date, default: null },
        },
      },
    },
  },
  {
    timestamps: true,
  }
);

const Source = mongoose.model('Source', sourceSchema);

module.exports = Source;
