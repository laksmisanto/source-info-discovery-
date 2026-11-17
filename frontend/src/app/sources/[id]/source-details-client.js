"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "@/lib/api";

const discoveryOperations = [
  { id: "website", label: "Website", endpoint: "discover" },
  { id: "feeds", label: "Feeds", endpoint: "discover-feeds" },
  { id: "sitemaps", label: "Sitemaps", endpoint: "discover-sitemap" },
  { id: "assets", label: "Assets", endpoint: "discover-assets" },
  { id: "articles", label: "Articles", endpoint: "discover-articles" },
];

export default function SourceDetailsClient({ sourceId }) {
  const [source, setSource] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeDiscovery, setActiveDiscovery] = useState(null);
  const [discoveryFeedback, setDiscoveryFeedback] = useState(null);
  const [showEditForm, setShowEditForm] = useState(false);
  const [editFormData, setEditFormData] = useState(null);
  const [editError, setEditError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [sourceFeedback, setSourceFeedback] = useState(null);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [deleteError, setDeleteError] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const discoveryLock = useRef(false);
  const editLock = useRef(false);
  const deleteLock = useRef(false);
  const router = useRouter();

  const loadSource = useCallback(
    () => apiRequest(`/sources/${sourceId}`),
    [sourceId]
  );

  useEffect(() => {
    let isCurrent = true;

    loadSource()
      .then((result) => {
        if (isCurrent) {
          setSource(result.data);
          setError("");
        }
      })
      .catch((loadError) => {
        if (isCurrent) {
          setError(loadError.message);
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
  }, [loadSource]);

  function openEditForm() {
    setEditFormData({
      name: source.name ?? "",
      slug: source.slug ?? "",
      site: source.site ?? "",
      domain: source.domain ?? "",
      language: source.language ?? "",
      country: source.country ?? "",
      type: source.type ?? "",
      status: source.status ?? "",
    });
    setEditError(null);
    setSourceFeedback(null);
    setShowEditForm(true);
  }

  async function handleUpdateSource(event) {
    event.preventDefault();

    if (editLock.current) {
      return;
    }

    editLock.current = true;
    setSaving(true);
    setEditError(null);

    try {
      const requiredFields = ["name", "slug", "site", "domain"];
      const nullableFields = new Set([
        "language",
        "country",
        "type",
        "status",
      ]);
      const fields = [
        "name",
        "slug",
        "site",
        "domain",
        "language",
        "country",
        "type",
        "status",
      ];
      const fieldLabels = {
        name: "Name",
        slug: "Slug",
        site: "Website URL",
        domain: "Domain",
        language: "Language",
        country: "Country",
        type: "Type",
        status: "Status",
      };
      const changedFields = {};
      const validationErrors = [];

      for (const field of fields) {
        const value = editFormData[field] ?? "";
        const originalValue = source[field];

        if (value === (originalValue ?? "")) {
          continue;
        }

        const trimmedValue = value.trim();

        if (requiredFields.includes(field)) {
          if (!trimmedValue) {
            validationErrors.push(`${fieldLabels[field]} is required.`);
          } else if (trimmedValue !== originalValue) {
            changedFields[field] = trimmedValue;
          }
          continue;
        }

        if (!trimmedValue && !nullableFields.has(field)) {
          validationErrors.push(`${fieldLabels[field]} cannot be empty.`);
          continue;
        }

        const nextValue = trimmedValue || null;
        if (nextValue !== (originalValue ?? null)) {
          changedFields[field] = nextValue;
        }
      }

      if (validationErrors.length > 0) {
        setEditError({
          type: "error",
          message: "Please correct the following fields:",
          details: validationErrors,
        });
        return;
      }

      if (Object.keys(changedFields).length === 0) {
        setEditError({
          type: "info",
          message: "There are no changes to save.",
        });
        return;
      }

      const result = await apiRequest(`/sources/${sourceId}`, {
        method: "PATCH",
        body: JSON.stringify(changedFields),
      });

      setShowEditForm(false);
      setSourceFeedback({
        type: "success",
        message: "Source updated successfully.",
      });

      if (result?.data) {
        setSource(result.data);
      } else {
        setSource((currentSource) =>
          currentSource ? { ...currentSource, ...changedFields } : currentSource
        );

        try {
          const refreshedSource = await loadSource();
          if (refreshedSource?.data) {
            setSource(refreshedSource.data);
          }
        } catch (refreshError) {
          setSourceFeedback({
            type: "success",
            message: `Source updated successfully, but fresh details could not be loaded: ${refreshError.message}`,
          });
        }
      }
    } catch (requestError) {
      setEditError(getManagementError(requestError, "update"));
    } finally {
      editLock.current = false;
      setSaving(false);
    }
  }

  async function handleDeleteSource() {
    if (deleteLock.current) {
      return;
    }

    deleteLock.current = true;
    setDeleting(true);
    setDeleteError(null);

    try {
      await apiRequest(`/sources/${sourceId}`, { method: "DELETE" });
      router.push("/sources");
    } catch (requestError) {
      setDeleteError(getManagementError(requestError, "delete"));
    } finally {
      deleteLock.current = false;
      setDeleting(false);
    }
  }

  async function handleDiscovery(operation) {
    if (discoveryLock.current) {
      return;
    }

    discoveryLock.current = true;
    setActiveDiscovery(operation.id);
    setDiscoveryFeedback({
      type: "progress",
      message: `Discovering ${operation.label.toLowerCase()}...`,
    });

    let feedback;

    try {
      const result = await apiRequest(
        `/sources/${sourceId}/${operation.endpoint}`,
        { method: "POST" }
      );
      const status = result?.discovery?.status;
      const operationMessage =
        result?.message || `${operation.label} discovery finished.`;

      if (status === "success") {
        feedback = { type: "success", message: operationMessage };
      } else if (status === "partial") {
        feedback = {
          type: "warning",
          message: operationMessage,
          errors: result.discovery.errors,
        };
      } else {
        feedback = {
          type: "error",
          message: operationMessage,
          errors: result?.discovery?.errors,
        };
      }
    } catch (requestError) {
      const payload = requestError.payload;
      const status = requestError.status;
      const discoveryErrors = payload?.discovery?.errors;
      let message;

      if (payload?.discovery?.status === "failed") {
        message = payload.message || `${operation.label} discovery failed.`;
      } else if (status === 400) {
        message = `The request was rejected: ${requestError.message}`;
      } else if (status === 404) {
        message = "This source could not be found.";
      } else if (status) {
        message = `The discovery request failed (HTTP ${status}): ${requestError.message}`;
      } else {
        message = `Network error: ${requestError.message || "Unable to reach the API."}`;
      }

      feedback = {
        type: "error",
        message,
        errors: discoveryErrors,
      };
    }

    try {
      const refreshedSource = await loadSource();
      setSource(refreshedSource.data);
    } catch (refreshError) {
      feedback = {
        ...feedback,
        type: "error",
        message: `${feedback.message} Source details could not be refreshed: ${refreshError.message}`,
      };
    } finally {
      setDiscoveryFeedback(feedback);
      discoveryLock.current = false;
      setActiveDiscovery(null);
    }
  }

  if (loading) {
    return (
      <main className="p-8 text-slate-400">
        Loading source details...
      </main>
    );
  }

  if (error) {
    return (
      <main className="p-8">
        <Link
          href="/sources"
          className="text-blue-400 hover:text-blue-300"
        >
          ← Back to Sources
        </Link>

        <div className="mt-6 rounded-xl border border-red-500/30 bg-red-500/10 p-5 text-red-300">
          {error}
        </div>
      </main>
    );
  }

  if (!source) {
    return (
      <main className="p-8">
        Source not found.
      </main>
    );
  }

  const articleDiscovery = source.discovery?.articles;
  const latestArticles = Array.isArray(articleDiscovery?.latest)
    ? articleDiscovery.latest
    : [];
  const articlePatterns = Array.isArray(articleDiscovery?.patterns)
    ? articleDiscovery.patterns
    : [];
  const hasArticleDiscovery =
    Boolean(articleDiscovery?.status) ||
    Boolean(articleDiscovery?.discoveredAt) ||
    latestArticles.length > 0 ||
    articlePatterns.length > 0;
  const statusBadgeClasses = {
    success: "bg-emerald-500/10 text-emerald-400",
    partial: "bg-amber-500/10 text-amber-400",
    failed: "bg-red-500/10 text-red-400",
  };
  const statusClass =
    statusBadgeClasses[articleDiscovery?.status] ||
    "bg-slate-800 text-slate-300";

  const feedbackClasses = {
    progress: "border-blue-500/30 bg-blue-500/10 text-blue-300",
    success: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
    warning: "border-amber-500/30 bg-amber-500/10 text-amber-300",
    error: "border-red-500/30 bg-red-500/10 text-red-300",
  };

  return (
    <main className="space-y-6 p-8">
      <Link
        href="/sources"
        className="text-sm text-blue-400 hover:text-blue-300"
      >
        ← Back to Sources
      </Link>

      {/* Header */}
      <section>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-sm text-slate-400">Source Details</p>

            <h1 className="mt-2 text-3xl font-semibold text-white">
              {source.name}
            </h1>

            <p className="mt-2 text-slate-400">{source.domain}</p>
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={openEditForm}
              disabled={Boolean(activeDiscovery) || saving || deleting}
              className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-100 transition hover:border-blue-500 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Edit Source
            </button>
            <button
              type="button"
              onClick={() => {
                setDeleteError(null);
                setSourceFeedback(null);
                setShowDeleteDialog(true);
              }}
              disabled={Boolean(activeDiscovery) || saving || deleting}
              className="rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2 text-sm font-medium text-red-300 transition hover:border-red-400 hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Delete Source
            </button>
          </div>
        </div>
      </section>

      {sourceFeedback && (
        <div
          className={`rounded-lg border p-4 text-sm ${feedbackClasses[sourceFeedback.type]}`}
          role="status"
          aria-live="polite"
        >
          {sourceFeedback.message}
        </div>
      )}

      {/* Overview */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
        <h2 className="mb-5 text-lg font-semibold text-white">
          Overview
        </h2>

        <div className="grid gap-5 sm:grid-cols-2">
          <InfoItem label="Name" value={source.name} />

          <InfoItem label="Slug" value={source.slug} />

          <InfoItem label="Website" value={source.site} />

          <InfoItem label="Domain" value={source.domain} />

          <InfoItem label="Type" value={source.type} />

          <InfoItem label="Status" value={source.status} />

          <InfoItem
            label="Created At"
            value={
              source.createdAt
                ? new Date(source.createdAt).toLocaleString()
                : "—"
            }
          />

          <InfoItem
            label="Updated At"
            value={
              source.updatedAt
                ? new Date(source.updatedAt).toLocaleString()
                : "—"
            }
          />
        </div>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
        <div className="mb-5">
          <h2 className="text-lg font-semibold text-white">
            Discovery Actions
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Run discovery for this source. Only one operation can run at a time.
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          {discoveryOperations.map((operation) => (
            <button
              key={operation.id}
              type="button"
              onClick={() => handleDiscovery(operation)}
              disabled={Boolean(activeDiscovery) || saving || deleting}
              className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-100 transition hover:border-blue-500 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Discover {operation.label}
            </button>
          ))}
        </div>

        {activeDiscovery && (
          <p className="mt-4 text-sm text-blue-300" role="status" aria-live="polite">
            Discovering{" "}
            {discoveryOperations.find((operation) => operation.id === activeDiscovery)?.label}
            ...
          </p>
        )}

        {discoveryFeedback && (
          <div
            className={`mt-4 rounded-lg border p-4 text-sm ${feedbackClasses[discoveryFeedback.type]}`}
            role={discoveryFeedback.type === "error" ? "alert" : "status"}
            aria-live="polite"
          >
            <p>{discoveryFeedback.message}</p>
            {Array.isArray(discoveryFeedback.errors) && discoveryFeedback.errors.length > 0 && (
              <ul className="mt-2 list-inside list-disc space-y-1">
                {discoveryFeedback.errors.map((discoveryError, index) => (
                  <li key={`${discoveryError.stage}-${discoveryError.code}-${index}`}>
                    {discoveryError.stage}: {discoveryError.code}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* Discovery placeholder */}

{/* Website Discovery */}
<section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
  <div className="mb-5">
    <h2 className="text-lg font-semibold text-white">
      Website Discovery
    </h2>

    <p className="mt-1 text-sm text-slate-400">
      Website information discovered from the source homepage.
    </p>
  </div>

  {source.discovery?.website ? (
    <div className="grid gap-5 sm:grid-cols-2">
      <InfoItem
        label="Website Title"
        value={source.discovery.website.title}
      />

      <InfoItem
        label="Language"
        value={source.discovery.website.language}
      />

      <InfoItem
        label="Canonical URL"
        value={source.discovery.website.canonicalUrl}
      />

      <InfoItem
        label="Description"
        value={source.discovery.website.description}
      />
    </div>
  ) : (
    <div className="rounded-lg border border-dashed border-slate-700 p-5">
      <p className="text-sm text-slate-400">
        Website discovery information is not available.
      </p>
    </div>
  )}
</section>


{/* Feed Discovery */}
<section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
  <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
    <div>
      <h2 className="text-lg font-semibold text-white">
        RSS / Atom Feeds
      </h2>

      <p className="mt-1 text-sm text-slate-400">
        Discovered feed endpoints for this source.
      </p>
    </div>

    <span className="rounded-full bg-blue-500/10 px-3 py-1 text-sm text-blue-400">
      {source.discovery?.feeds?.length || 0} feeds
    </span>
  </div>

  {source.discovery?.feeds?.length > 0 ? (
    <div className="space-y-4">
      {source.discovery.feeds.map((feed) => (
        <div
          key={feed._id || feed.url}
          className="rounded-lg border border-slate-800 bg-slate-950/50 p-4"
        >
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h3 className="font-medium text-white">
              {feed.title || "Untitled Feed"}
            </h3>

            <span className="rounded bg-emerald-500/10 px-2 py-1 text-xs uppercase text-emerald-400">
              {feed.type}
            </span>
          </div>

          <div className="space-y-3 text-sm">
            <div>
              <p className="mb-1 text-slate-400">Feed URL</p>

              <a
                href={feed.url}
                target="_blank"
                rel="noopener noreferrer"
                className="break-all text-blue-400 hover:text-blue-300"
              >
                {feed.url}
              </a>
            </div>

            {feed.description && (
              <div>
                <p className="mb-1 text-slate-400">Description</p>
                <p className="text-slate-300">
                  {feed.description}
                </p>
              </div>
            )}

            {feed.siteUrl && (
              <div>
                <p className="mb-1 text-slate-400">Website URL</p>

                <a
                  href={feed.siteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="break-all text-blue-400 hover:text-blue-300"
                >
                  {feed.siteUrl}
                </a>
              </div>
            )}

            <div>
              <p className="mb-1 text-slate-400">Discovered At</p>

              <p className="text-slate-300">
                {feed.discoveredAt
                  ? new Date(feed.discoveredAt).toLocaleString()
                  : "—"}
              </p>
            </div>
          </div>
        </div>
      ))}
    </div>
  ) : (
    <div className="rounded-lg border border-dashed border-slate-700 p-5">
      <p className="text-sm text-slate-400">
        No RSS or Atom feeds have been discovered yet.
      </p>
    </div>
  )}
</section>


{/* Sitemap Discovery */}
<section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
  <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
    <div>
      <h2 className="text-lg font-semibold text-white">
        Sitemap Discovery
      </h2>

      <p className="mt-1 text-sm text-slate-400">
        Sitemap endpoints discovered for this source.
      </p>
    </div>

    <span className="rounded-full bg-blue-500/10 px-3 py-1 text-sm text-blue-400">
      {source.discovery?.sitemaps?.length || 0} sitemaps
    </span>
  </div>

  {/* Robots Information */}
  {source.discovery?.robots && (
    <div className="mb-5 rounded-lg border border-slate-800 bg-slate-950/50 p-4">
      <h3 className="mb-3 font-medium text-white">
        Robots.txt
      </h3>

      <div className="space-y-3 text-sm">
        <div>
          <p className="mb-1 text-slate-400">URL</p>

          <a
            href={source.discovery.robots.url}
            target="_blank"
            rel="noopener noreferrer"
            className="break-all text-blue-400 hover:text-blue-300"
          >
            {source.discovery.robots.url}
          </a>
        </div>

        <div>
          <p className="mb-1 text-slate-400">Status</p>

          <span className="rounded-full bg-emerald-500/10 px-2 py-1 text-xs text-emerald-400">
            {source.discovery.robots.status}
          </span>
        </div>

        <div>
          <p className="mb-1 text-slate-400">Discovered At</p>

          <p className="text-slate-300">
            {source.discovery.robots.discoveredAt
              ? new Date(
                  source.discovery.robots.discoveredAt
                ).toLocaleString()
              : "—"}
          </p>
        </div>
      </div>
    </div>
  )}

  {/* Sitemap List */}
  {source.discovery?.sitemaps?.length > 0 ? (
    <div className="space-y-4">
      {source.discovery.sitemaps.map((sitemap) => (
        <div
          key={sitemap._id || sitemap.url}
          className="rounded-lg border border-slate-800 bg-slate-950/50 p-4"
        >
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <span className="rounded bg-purple-500/10 px-2 py-1 text-xs text-purple-400">
              {sitemap.type}
            </span>

            <span className="rounded bg-slate-800 px-2 py-1 text-xs text-slate-300">
              {sitemap.discoveredFrom}
            </span>
          </div>

          <div className="space-y-3 text-sm">
            <div>
              <p className="mb-1 text-slate-400">Sitemap URL</p>

              <a
                href={sitemap.url}
                target="_blank"
                rel="noopener noreferrer"
                className="break-all text-blue-400 hover:text-blue-300"
              >
                {sitemap.url}
              </a>
            </div>

            <div>
              <p className="mb-1 text-slate-400">Discovered At</p>

              <p className="text-slate-300">
                {sitemap.discoveredAt
                  ? new Date(
                      sitemap.discoveredAt
                    ).toLocaleString()
                  : "—"}
              </p>
            </div>
          </div>
        </div>
      ))}
    </div>
  ) : (
    <div className="rounded-lg border border-dashed border-slate-700 p-5">
      <p className="text-sm text-slate-400">
        No sitemaps have been discovered yet.
      </p>
    </div>
  )}
</section>


{/* Asset Discovery */}
<section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
  <div className="mb-5">
    <h2 className="text-lg font-semibold text-white">
      Favicon & Logo
    </h2>

    <p className="mt-1 text-sm text-slate-400">
      Visual assets discovered for this source.
    </p>
  </div>

  <div className="grid gap-5 sm:grid-cols-2">
    {["favicon", "logo"].map((assetType) => {
      const asset = source.discovery?.assets?.[assetType];

      return (
        <div
          key={assetType}
          className="rounded-lg border border-slate-800 bg-slate-950/50 p-4"
        >
          <h3 className="mb-4 font-medium capitalize text-white">
            {assetType}
          </h3>

          {asset?.url ? (
            <>
              <div className="mb-4 flex h-32 items-center justify-center rounded-lg bg-slate-900 p-4">
                <img
                  src={asset.url}
                  alt={`${source.name} ${assetType}`}
                  className="max-h-full max-w-full object-contain"
                  onError={(event) => {
                    event.currentTarget.style.display = "none";
                  }}
                />
              </div>

              <div className="space-y-3 text-sm">
                <div>
                  <p className="mb-1 text-slate-400">Asset URL</p>

                  <a
                    href={asset.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="break-all text-blue-400 hover:text-blue-300"
                  >
                    {asset.url}
                  </a>
                </div>

                <div>
                  <p className="mb-1 text-slate-400">
                    Discovered From
                  </p>

                  <span className="rounded bg-slate-800 px-2 py-1 text-xs text-slate-300">
                    {asset.discoveredFrom}
                  </span>
                </div>

                <div>
                  <p className="mb-1 text-slate-400">
                    Discovered At
                  </p>

                  <p className="text-slate-300">
                    {asset.discoveredAt
                      ? new Date(
                          asset.discoveredAt
                        ).toLocaleString()
                      : "—"}
                  </p>
                </div>
              </div>
            </>
          ) : (
            <div className="rounded-lg border border-dashed border-slate-700 p-5">
              <p className="text-sm text-slate-400">
                No {assetType} discovered.
              </p>
            </div>
          )}
        </div>
      );
    })}
  </div>
</section>


{/* Article Discovery */}
<section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
  <div className="mb-5">
    <h2 className="text-lg font-semibold text-white">
      Article Discovery
    </h2>

    <p className="mt-1 text-sm text-slate-400">
      Discovered article URL samples and URL patterns for this source.
    </p>
  </div>

  <div className="mb-5 grid gap-5 sm:grid-cols-2">
    <div>
      <p className="text-sm text-slate-400">Discovery Status</p>
      <span className={`mt-1 inline-flex rounded-full px-3 py-1 text-sm ${statusClass}`}>
        {articleDiscovery?.status || "Not discovered"}
      </span>
    </div>

    <div>
      <p className="text-sm text-slate-400">Last Discovered</p>
      <p className="mt-1 text-sm text-slate-200">
        {articleDiscovery?.discoveredAt
          ? new Date(articleDiscovery.discoveredAt).toLocaleString()
          : "—"}
      </p>
    </div>
  </div>

  {!hasArticleDiscovery ? (
    <div className="rounded-lg border border-dashed border-slate-700 p-5">
      <p className="text-sm text-slate-400">
        Article discovery data is not available yet.
      </p>
    </div>
  ) : (
    <div className="space-y-6">
      <div>
        <h3 className="mb-3 font-medium text-white">
          Latest Discovered Articles
        </h3>

        {latestArticles.length > 0 ? (
          <div className="space-y-4">
            {latestArticles.map((article) => (
              <article
                key={article._id}
                className="rounded-lg border border-slate-800 bg-slate-950/50 p-4"
              >
                <h4 className="mb-3 font-medium text-white">
                  {article.title || "Untitled article"}
                </h4>

                <div className="space-y-3 text-sm">
                  <div>
                    <p className="mb-1 text-slate-400">Article URL</p>
                    {article.url ? (
                      <a
                        href={article.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="break-all text-blue-400 hover:text-blue-300"
                      >
                        {article.url}
                      </a>
                    ) : (
                      <p className="text-slate-300">Article URL unavailable.</p>
                    )}
                  </div>

                  {article.canonicalUrl && (
                    <div>
                      <p className="mb-1 text-slate-400">Canonical URL</p>
                      <a
                        href={article.canonicalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="break-all text-blue-400 hover:text-blue-300"
                      >
                        {article.canonicalUrl}
                      </a>
                    </div>
                  )}

                  {article.publishedAt && (
                    <div>
                      <p className="mb-1 text-slate-400">Published</p>
                      <p className="text-slate-300">
                        {new Date(article.publishedAt).toLocaleString()}
                      </p>
                    </div>
                  )}

                  <div>
                    <p className="mb-1 text-slate-400">Date Source</p>
                    <p className="text-slate-300">
                      {article.dateSource || "—"}
                    </p>
                  </div>

                  <div>
                    <p className="mb-1 text-slate-400">Discovered From</p>
                    <p className="text-slate-300">
                      {article.discoveredFrom || "—"}
                    </p>
                  </div>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-slate-700 p-5">
            <p className="text-sm text-slate-400">
              No article URL samples have been discovered yet.
            </p>
          </div>
        )}
      </div>

      <div>
        <h3 className="mb-3 font-medium text-white">
          URL Patterns
        </h3>

        {articlePatterns.length > 0 ? (
          <div className="space-y-4">
            {articlePatterns.map((pattern) => {
              const examples = Array.isArray(pattern.examples)
                ? pattern.examples
                : [];

              return (
                <div
                  key={pattern._id}
                  className="rounded-lg border border-slate-800 bg-slate-950/50 p-4"
                >
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <span className="rounded bg-purple-500/10 px-2 py-1 text-xs text-purple-400">
                      {pattern.confidence || "Confidence unavailable"}
                    </span>
                    <span className="rounded bg-slate-800 px-2 py-1 text-xs text-slate-300">
                      {pattern.sampleCount ?? "—"} samples
                    </span>
                  </div>

                  <div className="space-y-3 text-sm">
                    <div>
                      <p className="mb-1 text-slate-400">Pattern</p>
                      <code className="block break-all text-slate-200">
                        {pattern.pattern || "Pattern unavailable"}
                      </code>
                    </div>

                    {pattern.regex && (
                      <div>
                        <p className="mb-1 text-slate-400">Regex</p>
                        <code className="block break-all text-slate-300">
                          {pattern.regex}
                        </code>
                      </div>
                    )}

                    {pattern.discoveredAt && (
                      <div>
                        <p className="mb-1 text-slate-400">Discovered At</p>
                        <p className="text-slate-300">
                          {new Date(pattern.discoveredAt).toLocaleString()}
                        </p>
                      </div>
                    )}

                    <div>
                      <p className="mb-1 text-slate-400">Examples</p>
                      {examples.length > 0 ? (
                        <ul className="space-y-1">
                          {examples.map((example) => (
                            <li key={`${pattern._id}-${example}`}>
                              <a
                                href={example}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="break-all text-blue-400 hover:text-blue-300"
                              >
                                {example}
                              </a>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-slate-300">No examples recorded.</p>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-slate-700 p-5">
            <p className="text-sm text-slate-400">
              No URL patterns have been discovered yet.
            </p>
          </div>
        )}
      </div>
    </div>
  )}
</section>

  {showEditForm && editFormData && (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-source-title"
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 p-6 shadow-2xl"
      >
        <div className="mb-6">
          <h2
            id="edit-source-title"
            className="text-xl font-semibold text-white"
          >
            Edit Source
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Update the source metadata. Discovery data is not changed.
          </p>
        </div>

        <form onSubmit={handleUpdateSource} className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            {[
              ["name", "Name", true],
              ["slug", "Slug", true],
              ["site", "Website URL", true],
              ["domain", "Domain", true],
              ["language", "Language", false],
              ["country", "Country", false],
            ].map(([field, label, required]) => (
              <div key={field}>
                <label
                  htmlFor={`source-${field}`}
                  className="mb-1 block text-sm font-medium text-slate-300"
                >
                  {label}
                </label>
                <input
                  id={`source-${field}`}
                  type="text"
                  value={editFormData[field]}
                  onChange={(event) =>
                    setEditFormData((current) => ({
                      ...current,
                      [field]: event.target.value,
                    }))
                  }
                  required={required}
                  disabled={saving}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none transition focus:border-blue-500 disabled:opacity-60"
                />
                {!required && (
                  <p className="mt-1 text-xs text-slate-500">
                    Leave blank to clear this value.
                  </p>
                )}
              </div>
            ))}

            <div>
              <label
                htmlFor="source-type"
                className="mb-1 block text-sm font-medium text-slate-300"
              >
                Type
              </label>
              <select
                id="source-type"
                value={editFormData.type}
                onChange={(event) =>
                  setEditFormData((current) => ({
                    ...current,
                    type: event.target.value,
                  }))
                }
                disabled={saving}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none transition focus:border-blue-500 disabled:opacity-60"
              >
                <option value="">No type</option>
                {!["news", "blog", "other", ""].includes(editFormData.type) && (
                  <option value={editFormData.type}>
                    Current: {editFormData.type}
                  </option>
                )}
                <option value="news">News</option>
                <option value="blog">Blog</option>
                <option value="other">Other</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="source-status"
                className="mb-1 block text-sm font-medium text-slate-300"
              >
                Status
              </label>
              <select
                id="source-status"
                value={editFormData.status}
                onChange={(event) =>
                  setEditFormData((current) => ({
                    ...current,
                    status: event.target.value,
                  }))
                }
                disabled={saving}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none transition focus:border-blue-500 disabled:opacity-60"
              >
                <option value="">No status</option>
                {!["active", "inactive", ""].includes(editFormData.status) && (
                  <option value={editFormData.status}>
                    Current: {editFormData.status}
                  </option>
                )}
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
          </div>

          {editError && (
            <div
              className={`rounded-lg border p-4 text-sm ${
                editError.type === "info"
                  ? "border-slate-700 bg-slate-800/60 text-slate-300"
                  : "border-red-500/30 bg-red-500/10 text-red-300"
              }`}
              role={editError.type === "info" ? "status" : "alert"}
            >
              <p>{editError.message}</p>
              {editError.details?.length > 0 && (
                <ul className="mt-2 list-inside list-disc space-y-1">
                  {editError.details.map((detail, index) => (
                    <li key={`${detail}-${index}`}>{detail}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-3 border-t border-slate-800 pt-4">
            <button
              type="button"
              onClick={() => setShowEditForm(false)}
              disabled={saving}
              className="rounded-lg border border-slate-700 px-4 py-2 text-sm font-medium text-slate-300 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save Changes"}
            </button>
          </div>
        </form>
      </section>
    </div>
  )}

  {showDeleteDialog && (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-source-title"
        className="w-full max-w-lg rounded-xl border border-red-500/30 bg-slate-900 p-6 shadow-2xl"
      >
        <h2
          id="delete-source-title"
          className="text-xl font-semibold text-white"
        >
          Delete Source?
        </h2>
        <p className="mt-3 text-sm text-slate-300">
          You are about to permanently delete{" "}
          <span className="font-semibold text-white">{source.name}</span>.
        </p>
        <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-sm">
          <p className="break-all text-slate-300">
            Website: {source.site || "—"}
          </p>
          <p className="mt-1 break-all text-slate-300">
            Domain: {source.domain || "—"}
          </p>
        </div>
        <p className="mt-4 text-sm text-red-300">
          This action cannot be undone. All embedded discovery information
          for this source will also be deleted.
        </p>

        {deleteError && (
          <div
            className="mt-4 rounded-lg border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300"
            role="alert"
          >
            <p>{deleteError.message}</p>
            {deleteError.details?.length > 0 && (
              <ul className="mt-2 list-inside list-disc space-y-1">
                {deleteError.details.map((detail, index) => (
                  <li key={`${detail}-${index}`}>{detail}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="mt-6 flex flex-wrap justify-end gap-3 border-t border-slate-800 pt-4">
          <button
            type="button"
            onClick={() => setShowDeleteDialog(false)}
            disabled={deleting}
            className="rounded-lg border border-slate-700 px-4 py-2 text-sm font-medium text-slate-300 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleDeleteSource}
            disabled={deleting}
            className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {deleting ? "Deleting..." : "Permanently Delete"}
          </button>
        </div>
      </section>
    </div>
  )}

    </main>
  );
}

function getManagementError(error, action) {
  const validationErrors = Array.isArray(error?.payload?.error)
? error.payload.error.filter((message) => typeof message === "string")
: [];
  const actionLabel = action === "update" ? "update this source" : "delete this source";

  if (error?.status === 400 && validationErrors.length > 0) {
return {
  message: "The source details could not be saved. Please review these validation messages:",
  details: validationErrors,
};
  }

  if (error?.status === 400) {
return {
  message: `The request was rejected. ${error.message || "Please check the source details."}`,
};
  }

  if (error?.status === 409) {
return {
  message: "A source with this slug already exists. Choose a different slug.",
  details: validationErrors,
};
  }

  if (error?.status === 404) {
return { message: "This source could not be found." };
  }

  if (error?.status) {
return {
  message: `Unable to ${actionLabel} (HTTP ${error.status}). ${error.message || ""}`.trim(),
  details: validationErrors,
};
  }

  return {
message: `Unable to ${actionLabel} because the server could not be reached. ${error?.message || "Please try again."}`,
  };
}

function InfoItem({ label, value }) {
  return (
    <div>
      <p className="text-sm text-slate-400">{label}</p>

      <p className="mt-1 break-all text-sm text-slate-200">
        {value || "—"}
      </p>
    </div>
  );
}
