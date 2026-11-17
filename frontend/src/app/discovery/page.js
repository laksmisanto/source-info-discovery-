"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { apiRequest } from "@/lib/api";

const coverageOptions = [
  { value: "all", label: "All Sources" },
  { value: "saved", label: "With Saved Data" },
  { value: "none", label: "No Detected Saved Data" },
];

const categoryOptions = [
  { value: "all", label: "All Categories" },
  { value: "website", label: "Website" },
  { value: "feeds", label: "Feeds" },
  { value: "robotsSitemaps", label: "Robots / Sitemaps" },
  { value: "assets", label: "Assets" },
  { value: "articles", label: "Articles" },
];

const hasTimestamp = (value) => {
  if (typeof value === "string" && !value.trim()) {
    return false;
  }

  if (typeof value !== "string" && !(value instanceof Date)) {
    return false;
  }

  return Number.isFinite(new Date(value).getTime());
};

const hasText = (value) => typeof value === "string" && value.trim().length > 0;

const getArray = (value) => (Array.isArray(value) ? value : []);

const getCoverage = (source) => {
  const discovery = source?.discovery || {};
  const feeds = getArray(discovery.feeds);
  const sitemaps = getArray(discovery.sitemaps);
  const articles = discovery.articles || {};
  const latestArticles = getArray(articles.latest);
  const patterns = getArray(articles.patterns);

  const websiteSaved = hasTimestamp(discovery.website?.discoveredAt);
  const robotsSaved = Boolean(
    hasTimestamp(discovery.robots?.discoveredAt) ||
      hasText(discovery.robots?.url) ||
      hasText(discovery.robots?.status)
  );
  const faviconSaved = hasTimestamp(discovery.assets?.favicon?.discoveredAt);
  const logoSaved = hasTimestamp(discovery.assets?.logo?.discoveredAt);
  const articleStatusSaved =
    articles.status === "success" || articles.status === "partial";
  const articlesSaved = Boolean(
    hasTimestamp(articles.discoveredAt) ||
      articleStatusSaved ||
      latestArticles.length > 0 ||
      patterns.length > 0
  );

  const coverage = {
    website: {
      saved: websiteSaved,
      discoveredAt: discovery.website?.discoveredAt,
    },
    feeds: { count: feeds.length, saved: feeds.length > 0 },
    robotsSitemaps: {
      robotsSaved,
      robotsStatus: hasText(discovery.robots?.status)
        ? discovery.robots.status
        : null,
      robotsDiscoveredAt: discovery.robots?.discoveredAt,
      sitemapCount: sitemaps.length,
      saved: robotsSaved || sitemaps.length > 0,
    },
    assets: {
      faviconSaved,
      faviconUrl: discovery.assets?.favicon?.url,
      logoSaved,
      logoUrl: discovery.assets?.logo?.url,
      saved: faviconSaved || logoSaved,
    },
    articles: {
      saved: articlesSaved,
      status: articles.status,
      latestCount: latestArticles.length,
      patternCount: patterns.length,
      partial: articles.status === "partial",
    },
  };

  coverage.hasSavedData = Object.values(coverage).some(
    (category) => category.saved
  );

  return coverage;
};

const categoryHasSavedData = (coverage, category) =>
  category === "all" || Boolean(coverage[category]?.saved);

const formatTimestamp = (value) => {
  if (!hasTimestamp(value)) {
    return null;
  }

  return new Date(value).toISOString().slice(0, 10);
};

function CoverageLabel({ saved, children, variant = "neutral" }) {
  const colorClasses = {
    neutral: "border-slate-700 bg-slate-800/70 text-slate-300",
    saved: "border-emerald-500/20 bg-emerald-500/10 text-emerald-300",
    partial: "border-amber-500/20 bg-amber-500/10 text-amber-300",
    missing: "border-slate-800 bg-slate-900 text-slate-400",
  };

  return (
    <span
      className={`inline-flex rounded-full border px-2.5 py-1 text-xs ${colorClasses[variant]}`}
    >
      {children || (saved ? "Saved data" : "Not recorded")}
    </span>
  );
}

function DiscoveryCoverage({ coverage }) {
  return (
    <>
      <div className="min-w-0 py-4">
        <CoverageLabel
          saved={coverage.website.saved}
          variant={coverage.website.saved ? "saved" : "neutral"}
        />
        {coverage.website.saved && (
          <p className="mt-1 text-xs text-slate-500">
            {formatTimestamp(coverage.website.discoveredAt)}
          </p>
        )}
      </div>

      <div className="min-w-0 py-4">
        {coverage.feeds.count > 0 ? (
          <CoverageLabel saved variant="saved">
            Saved data · {coverage.feeds.count}
          </CoverageLabel>
        ) : (
          <CoverageLabel variant="neutral">
            Not recorded / empty ambiguous
          </CoverageLabel>
        )}
      </div>

      <div className="min-w-0 space-y-2 py-4">
        <CoverageLabel
          saved={coverage.robotsSitemaps.robotsSaved}
          variant={coverage.robotsSitemaps.robotsSaved ? "saved" : "neutral"}
        >
          {coverage.robotsSitemaps.robotsSaved
            ? `Robots data${coverage.robotsSitemaps.robotsStatus ? ` · ${coverage.robotsSitemaps.robotsStatus}` : ""}`
            : "Robots not recorded"}
        </CoverageLabel>
        {formatTimestamp(coverage.robotsSitemaps.robotsDiscoveredAt) && (
          <p className="text-xs text-slate-500">
            {formatTimestamp(coverage.robotsSitemaps.robotsDiscoveredAt)}
          </p>
        )}
        <p className="text-xs text-slate-400">
          {coverage.robotsSitemaps.sitemapCount > 0
            ? `${coverage.robotsSitemaps.sitemapCount} saved sitemap${coverage.robotsSitemaps.sitemapCount === 1 ? "" : "s"}`
            : coverage.robotsSitemaps.robotsSaved
              ? "Empty · 0 saved sitemaps"
              : "Sitemaps not recorded"}
        </p>
      </div>

      <div className="min-w-0 space-y-2 py-4">
        <AssetCoverage
          label="Favicon"
          saved={coverage.assets.faviconSaved}
          url={coverage.assets.faviconUrl}
        />
        <AssetCoverage
          label="Logo"
          saved={coverage.assets.logoSaved}
          url={coverage.assets.logoUrl}
        />
      </div>

      <div className="min-w-0 py-4">
        <CoverageLabel
          saved={coverage.articles.saved}
          variant={coverage.articles.partial ? "partial" : coverage.articles.saved ? "saved" : "missing"}
        >
          {coverage.articles.partial
            ? "Persisted partial"
            : coverage.articles.saved
              ? "Saved data"
              : "Not recorded"}
        </CoverageLabel>
        {coverage.articles.saved && (
          <p className="mt-2 text-xs text-slate-400">
            {coverage.articles.latestCount === 0 &&
            coverage.articles.patternCount === 0
              ? "Empty · 0 samples · 0 patterns"
              : `${coverage.articles.latestCount} samples · ${coverage.articles.patternCount} patterns`}
          </p>
        )}
      </div>
    </>
  );
}

function AssetCoverage({ label, saved, url }) {
  return (
    <div>
      <span className="text-xs text-slate-500">{label}: </span>
      {saved && hasText(url) ? (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-xs text-emerald-300 hover:text-emerald-200"
        >
          Saved data
        </a>
      ) : (
        <span className="text-xs text-slate-400">
          {saved ? "Saved data · no URL" : "Not recorded"}
        </span>
      )}
    </div>
  );
}

export default function DiscoveryPage() {
  const [sources, setSources] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [coverageFilter, setCoverageFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");

  const fetchSources = useCallback(async () => {
    const response = await apiRequest("/sources");

    if (!Array.isArray(response?.data)) {
      throw new Error("The sources API returned an invalid response.");
    }

    return response.data;
  }, []);

  useEffect(() => {
    let isCurrent = true;

    fetchSources()
      .then((sourceList) => {
        if (isCurrent) {
          setSources(sourceList);
          setError("");
        }
      })
      .catch((requestError) => {
        if (isCurrent) {
          setError(requestError.message || "Unable to load sources.");
        }
      })
      .finally(() => {
        if (isCurrent) {
          setLoading(false);
        }
      });

    return () => {
      isCurrent = false;
    };
  }, [fetchSources]);

  const handleRetry = async () => {
    setLoading(true);
    setError("");

    try {
      setSources(await fetchSources());
    } catch (requestError) {
      setError(requestError.message || "Unable to load sources.");
    } finally {
      setLoading(false);
    }
  };

  const sourceRows = useMemo(
    () =>
      sources.map((source) => ({
        source,
        coverage: getCoverage(source),
      })),
    [sources]
  );

  const filteredRows = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();

    return sourceRows.filter(({ source, coverage }) => {
      const matchesSearch =
        !query ||
        String(source.name || "").toLocaleLowerCase().includes(query) ||
        String(source.domain || "").toLocaleLowerCase().includes(query);
      const matchesCoverage =
        coverageFilter === "all" ||
        (coverageFilter === "saved" && coverage.hasSavedData) ||
        (coverageFilter === "none" && !coverage.hasSavedData);
      const matchesCategory = categoryHasSavedData(
        coverage,
        categoryFilter
      );

      return matchesSearch && matchesCoverage && matchesCategory;
    });
  }, [sourceRows, search, coverageFilter, categoryFilter]);

  const totalSources = sources.length;
  const withSavedData = sourceRows.filter(
    ({ coverage }) => coverage.hasSavedData
  ).length;
  const withPartialArticles = sourceRows.filter(
    ({ coverage }) => coverage.articles.partial
  ).length;
  const withoutSavedData = totalSources - withSavedData;

  const summaryCards = [
    { label: "Total Sources", value: totalSources, color: "text-blue-400" },
    {
      label: "Sources with Saved Discovery Data",
      value: withSavedData,
      color: "text-emerald-400",
    },
    {
      label: "Sources with Persisted Partial Article Results",
      value: withPartialArticles,
      color: "text-amber-400",
    },
    {
      label: "Sources with No Detected Saved Discovery Data",
      value: withoutSavedData,
      color: "text-slate-300",
    },
  ];

  const clearFilters = () => {
    setSearch("");
    setCoverageFilter("all");
    setCategoryFilter("all");
  };

  return (
    <main className="min-h-screen bg-slate-950 p-5 text-slate-100 sm:p-8">
      <div className="mx-auto max-w-7xl space-y-8">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm text-slate-500">
              <Link className="text-blue-300 hover:text-blue-200" href="/">
                Workspace
              </Link>{" "}
              / Discovery
            </p>
            <h1 className="mt-2 text-2xl font-semibold">
              Discovery Workspace
            </h1>
            <p className="mt-2 text-sm text-slate-400">
              Review persisted discovery coverage across your sources.
            </p>
          </div>

          <nav className="flex flex-wrap gap-3 text-sm">
            <Link
              href="/"
              className="rounded-lg border border-slate-700 px-3 py-2 text-slate-300 hover:bg-slate-800"
            >
              Overview
            </Link>
            <Link
              href="/sources"
              className="rounded-lg border border-slate-700 px-3 py-2 text-slate-300 hover:bg-slate-800"
            >
              Sources
            </Link>
          </nav>
        </header>

        {error && (
          <div
            className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-5"
            role="alert"
          >
            <p className="font-medium text-rose-300">
              Unable to load discovery coverage
            </p>
            <p className="mt-1 text-sm text-rose-200">{error}</p>
            <button
              type="button"
              onClick={handleRetry}
              disabled={loading}
              className="mt-4 rounded-lg border border-rose-400/40 px-4 py-2 text-sm text-rose-200 transition hover:bg-rose-500/10 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading ? "Retrying..." : "Retry"}
            </button>
          </div>
        )}

        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {summaryCards.map((card) => (
            <div
              key={card.label}
              className="rounded-xl border border-slate-800 bg-slate-900/60 p-5"
            >
              <p className="text-sm text-slate-400">{card.label}</p>
              <p className={`mt-4 text-3xl font-semibold ${card.color}`}>
                {loading ? "…" : error ? "—" : card.value}
              </p>
            </div>
          ))}
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
          <h2 className="font-semibold">Coverage indicators</h2>
          <p className="mt-2 text-sm text-slate-400">
            These values describe persisted data, not whether an operation was
            ever attempted or its overall success. Empty feed arrays are
            ambiguous because the API does not store a feed discovery timestamp.
          </p>
        </section>

        <section className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 p-5">
            <div>
              <h2 className="font-semibold">Source Coverage</h2>
              <p className="mt-1 text-xs text-slate-500">
                {loading || error
                  ? " "
                  : `Showing ${filteredRows.length} of ${totalSources} sources`}
              </p>
            </div>

            <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
              <label className="sr-only" htmlFor="discovery-search">
                Search source name or domain
              </label>
              <input
                id="discovery-search"
                type="search"
                placeholder="Search name or domain..."
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm outline-none placeholder:text-slate-500 focus:border-blue-500 sm:w-64"
              />

              <label className="sr-only" htmlFor="coverage-filter">
                Filter by discovery coverage
              </label>
              <select
                id="coverage-filter"
                value={coverageFilter}
                onChange={(event) => setCoverageFilter(event.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-200 outline-none focus:border-blue-500"
              >
                {coverageOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>

              <label className="sr-only" htmlFor="category-filter">
                Filter by discovery category
              </label>
              <select
                id="category-filter"
                value={categoryFilter}
                onChange={(event) => setCategoryFilter(event.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-200 outline-none focus:border-blue-500"
              >
                {categoryOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {loading ? (
            <div
              className="p-12 text-center text-sm text-slate-400"
              role="status"
              aria-live="polite"
            >
              Loading discovery coverage...
            </div>
          ) : error ? (
            <div className="p-12 text-center text-sm text-slate-400">
              Source coverage is unavailable until the request succeeds.
            </div>
          ) : sources.length === 0 ? (
            <div className="p-12 text-center">
              <p className="font-medium text-slate-200">No sources yet</p>
              <p className="mt-2 text-sm text-slate-400">
                Add a source before reviewing discovery coverage.
              </p>
              <Link
                href="/sources"
                className="mt-5 inline-flex rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium hover:bg-blue-500"
              >
                Go to Sources
              </Link>
            </div>
          ) : filteredRows.length === 0 ? (
            <div className="p-12 text-center">
              <p className="font-medium text-slate-200">
                No sources match these filters
              </p>
              <p className="mt-2 text-sm text-slate-400">
                Try another search or clear the selected filters.
              </p>
              <button
                type="button"
                onClick={clearFilters}
                className="mt-5 rounded-lg border border-slate-700 px-4 py-2 text-sm hover:bg-slate-800"
              >
                Clear filters
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <div className="min-w-[1080px]">
                <div className="grid grid-cols-6 gap-4 border-b border-slate-800 bg-slate-950/50 px-5 py-3 text-xs font-medium uppercase tracking-wide text-slate-500">
                  <div>Source</div>
                  <div>Website</div>
                  <div>Feeds</div>
                  <div>Robots / Sitemaps</div>
                  <div>Assets</div>
                  <div>Articles</div>
                </div>

                <ul className="divide-y divide-slate-800">
                  {filteredRows.map(({ source, coverage }) => (
                    <li key={source._id}>
                      <div className="grid grid-cols-6 gap-4 px-5">
                        <div className="min-w-0 py-4">
                          <Link
                            href={`/sources/${source._id}`}
                            className="font-medium text-blue-400 hover:text-blue-300"
                          >
                            {source.name || "Unnamed source"}
                          </Link>
                          <p className="mt-1 truncate text-sm text-slate-400">
                            {source.domain || "Domain unavailable"}
                          </p>
                        </div>
                        <DiscoveryCoverage coverage={coverage} />
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
