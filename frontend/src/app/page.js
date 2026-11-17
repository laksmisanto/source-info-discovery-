"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { apiRequest } from "@/lib/api";

const hasTimestamp = (value) => {
  if (value === null || value === undefined || value === "") {
    return false;
  }

  return Number.isFinite(new Date(value).getTime());
};

const hasItems = (value) => Array.isArray(value) && value.length > 0;

const hasSavedDiscoveryData = (source) => {
  const discovery = source?.discovery;

  return Boolean(
    hasTimestamp(discovery?.website?.discoveredAt) ||
      hasItems(discovery?.feeds) ||
      hasTimestamp(discovery?.robots?.discoveredAt) ||
      hasItems(discovery?.sitemaps) ||
      hasTimestamp(discovery?.assets?.favicon?.discoveredAt) ||
      hasTimestamp(discovery?.assets?.logo?.discoveredAt) ||
      hasTimestamp(discovery?.articles?.discoveredAt) ||
      hasItems(discovery?.articles?.latest) ||
      hasItems(discovery?.articles?.patterns)
  );
};

const getCreatedAtTime = (source) => {
  if (!hasTimestamp(source?.createdAt)) {
    return null;
  }

  return new Date(source.createdAt).getTime();
};

const formatCreatedAt = (value) => {
  if (!hasTimestamp(value)) {
    return "—";
  }

  return new Date(value).toISOString().slice(0, 10);
};

export default function DashboardPage() {
  const [sources, setSources] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const fetchSources = useCallback(async () => {
    const response = await apiRequest("/sources");

    if (!Array.isArray(response.data)) {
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

  const recentSources = useMemo(
    () =>
      [...sources]
        .sort((left, right) => {
          const leftTime = getCreatedAtTime(left);
          const rightTime = getCreatedAtTime(right);

          if (leftTime === null) return rightTime === null ? 0 : 1;
          if (rightTime === null) return -1;
          return rightTime - leftTime;
        })
        .slice(0, 5),
    [sources]
  );

  const savedDiscoveryCount = sources.filter(hasSavedDiscoveryData).length;
  const activeCount = sources.filter(
    (source) => source.status === "active"
  ).length;
  const inactiveCount = sources.filter(
    (source) => source.status === "inactive"
  ).length;
  const otherStatusCount = sources.filter(
    (source) => source.status !== "active" && source.status !== "inactive"
  ).length;
  const partialArticleCount = sources.filter(
    (source) => source.discovery?.articles?.status === "partial"
  ).length;
  const withoutDiscoveryCount = sources.length - savedDiscoveryCount;

  const stats = [
    {
      label: "Total Sources",
      value: sources.length,
      description: "Sources registered",
      color: "text-blue-400",
    },
    {
      label: "Sources with Saved Discovery Data",
      value: savedDiscoveryCount,
      description: "At least one saved result or timestamp",
      color: "text-emerald-400",
    },
    {
      label: "Active Sources",
      value: activeCount,
      description: 'Status is exactly "active"',
      color: "text-amber-400",
    },
    {
      label: "Inactive Sources",
      value: inactiveCount,
      description: 'Status is exactly "inactive"',
      color: "text-slate-300",
    },
  ];

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100">
      <div className="flex min-h-screen">
        {/* Sidebar */}
        <aside className="hidden w-64 shrink-0 border-r border-slate-800 bg-slate-900/50 p-5 md:flex md:flex-col">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 font-bold">
              S
            </div>

            <div>
              <h1 className="text-lg font-semibold tracking-tight">SIDE</h1>
              <p className="text-xs text-slate-500">
                Source Discovery Engine
              </p>
            </div>
          </div>

          <div className="mt-10">
            <p className="mb-3 px-3 text-xs font-medium uppercase tracking-wider text-slate-500">
              Workspace
            </p>

            <nav className="space-y-1">
              <a
                href="#overview"
                className="flex items-center gap-3 rounded-lg bg-blue-500/10 px-3 py-2.5 text-sm font-medium text-blue-400"
              >
                <span>◫</span>
                Overview
              </a>

              <Link
                href="/sources"
                className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-slate-400 transition hover:bg-slate-800 hover:text-white"
              >
                <span>◎</span>
                Sources
              </Link>

              <Link
                href="/discovery"
                className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-slate-400 transition hover:bg-slate-800 hover:text-white"
              >
                <span>⌁</span>
                Discovery
              </Link>
            </nav>
          </div>

          <div className="mt-auto rounded-xl border border-slate-800 bg-slate-950/50 p-4">
            <p className="text-sm font-medium">Development Mode</p>
            <p className="mt-1 text-xs text-slate-500">
              Local SIDE workspace
            </p>
            <div className="mt-3 flex items-center gap-2 text-xs text-emerald-400">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              Dashboard ready
            </div>
          </div>
        </aside>

        {/* Main Content */}
        <section className="min-w-0 flex-1">
          {/* Header */}
          <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 px-5 py-5 sm:px-8">
            <div>
              <p className="text-sm text-slate-500">Workspace / Overview</p>
              <h2 className="mt-1 text-xl font-semibold tracking-tight">
                Dashboard
              </h2>
            </div>

            <Link
              href="/sources"
              className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium transition hover:bg-blue-500"
            >
              + Add Source
            </Link>
          </header>

          {/* Dashboard */}
          <div
            id="overview"
            className="mx-auto max-w-7xl space-y-8 p-5 sm:p-8"
          >
            <div>
              <h3 className="text-2xl font-semibold tracking-tight">
                Welcome to SIDE
              </h3>
              <p className="mt-2 text-sm text-slate-400">
                Discover, inspect, and manage your website sources.
              </p>
            </div>

            {error && (
              <div
                className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-5"
                role="alert"
              >
                <p className="font-medium text-rose-300">
                  Unable to load dashboard data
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

            {/* Statistics */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {stats.map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 transition hover:border-slate-700"
                >
                  <p className="text-sm text-slate-400">{stat.label}</p>
                  <p className={`mt-4 text-3xl font-semibold ${stat.color}`}>
                    {loading ? "…" : error ? "—" : stat.value}
                  </p>
                  <p className="mt-2 text-xs text-slate-500">
                    {stat.description}
                  </p>
                </div>
              ))}
            </div>

            {otherStatusCount > 0 && !loading && !error && (
              <p className="text-sm text-slate-400" role="status">
                {otherStatusCount}{" "}
                {otherStatusCount === 1 ? "source has" : "sources have"} an
                unclassified or missing status; these are not counted as
                inactive.
              </p>
            )}

            {/* Recent Sources */}
            <div
              id="sources"
              className="rounded-xl border border-slate-800 bg-slate-900/60"
            >
              <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
                <div>
                  <h3 className="font-semibold">Recent Sources</h3>
                  <p className="mt-1 text-xs text-slate-500">
                    Your five newest registered websites
                  </p>
                </div>

                <Link
                  href="/sources"
                  className="text-sm text-blue-400 hover:text-blue-300"
                >
                  View all
                </Link>
              </div>

              {loading ? (
                <div
                  className="flex min-h-48 items-center justify-center px-5 py-10 text-sm text-slate-400"
                  role="status"
                  aria-live="polite"
                >
                  Loading sources...
                </div>
              ) : error ? (
                <div className="flex min-h-48 items-center justify-center px-5 py-10 text-sm text-slate-400">
                  Source list is unavailable until the request succeeds.
                </div>
              ) : sources.length === 0 ? (
                <div className="flex min-h-48 flex-col items-center justify-center px-5 py-10 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-800 text-xl text-slate-400">
                    ◎
                  </div>
                  <p className="mt-4 font-medium">No sources yet</p>
                  <p className="mt-2 max-w-sm text-sm text-slate-500">
                    Add a source to start tracking website discovery data.
                  </p>
                  <Link
                    href="/sources"
                    className="mt-5 rounded-lg border border-slate-700 px-4 py-2 text-sm transition hover:bg-slate-800"
                  >
                    Go to Sources
                  </Link>
                </div>
              ) : (
                <ul className="divide-y divide-slate-800">
                  {recentSources.map((source) => (
                    <li
                      key={source._id}
                      className="flex flex-wrap items-center justify-between gap-4 px-5 py-4"
                    >
                      <div className="min-w-0">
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

                      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
                        <span className="text-slate-400">
                          {source.type || "Type unavailable"}
                        </span>
                        <span className="rounded-full bg-slate-800 px-2.5 py-1 text-xs text-slate-300">
                          {source.status || "Status unavailable"}
                        </span>
                        <time
                          className="text-slate-500"
                          dateTime={
                            hasTimestamp(source.createdAt)
                              ? new Date(source.createdAt).toISOString()
                              : undefined
                          }
                        >
                          {formatCreatedAt(source.createdAt)}
                        </time>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Discovery Overview */}
            <div
              id="discovery"
              className="rounded-xl border border-slate-800 bg-slate-900/60 p-5"
            >
              <h3 className="font-semibold">Discovery Overview</h3>
              <p className="mt-2 text-sm text-slate-400">
                These are indicators of persisted discovery data, not overall
                discovery-operation statuses.
              </p>

              <div className="mt-5 grid gap-4 sm:grid-cols-3">
                <DiscoveryStat
                  label="Sources with saved discovery data"
                  value={savedDiscoveryCount}
                  loading={loading}
                  error={Boolean(error)}
                />
                <DiscoveryStat
                  label="Sources with persisted partial article results"
                  value={partialArticleCount}
                  loading={loading}
                  error={Boolean(error)}
                />
                <DiscoveryStat
                  label="Sources without detected saved discovery data"
                  value={withoutDiscoveryCount}
                  loading={loading}
                  error={Boolean(error)}
                />
              </div>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}

function DiscoveryStat({ label, value, loading, error }) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-4">
      <p className="text-sm text-slate-400">{label}</p>
      <p className="mt-3 text-2xl font-semibold text-white">
        {loading ? "…" : error ? "—" : value}
      </p>
    </div>
  );
}
