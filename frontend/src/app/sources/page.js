
"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "@/lib/api";
import Link from "next/link";

export default function SourcesPage() {
  const [sources, setSources] = useState([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showCreateForm, setShowCreateForm] = useState(false);
const [creating, setCreating] = useState(false);
const [createError, setCreateError] = useState("");

const [formData, setFormData] = useState({
  name: "",
  slug: "",
  site: "",
  domain: "",
  type: "news",
  status: "active",
});

function handleWebsiteChange(value) {
  let domain = "";

  try {
    domain = new URL(value).hostname.replace(/^www\./, "");
  } catch {
    domain = "";
  }

  setFormData((previous) => ({
    ...previous,
    site: value,
    domain,
  }));
}

function handleNameChange(value) {
  const slug = value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

  setFormData((previous) => ({
    ...previous,
    name: value,
    slug,
  }));
}

async function handleCreateSource(event) {
  event.preventDefault();

  try {
    setCreating(true);
    setCreateError("");

    await apiRequest("/sources", {
      method: "POST",
      body: JSON.stringify(formData),
    });

    setShowCreateForm(false);

    setFormData({
      name: "",
      slug: "",
      site: "",
      domain: "",
      type: "news",
      status: "active",
    });

    await loadSources();
  } catch (error) {
    setCreateError(error.message);
  } finally {
    setCreating(false);
  }
}

  async function loadSources() {
    try {
      setLoading(true);
      setError("");

      const response = await apiRequest("/sources");



      // Your API returns data as an array.
      setSources(response.data);
    } catch (error) {
      setError(error.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadSources();
  }, []);


  const filteredSources = sources.filter((source) => {
    const query = search.toLowerCase();

    return (
      source.name.toLowerCase().includes(query) ||
      source.domain.toLowerCase().includes(query)
    );
  });



  return (
    <main className="min-h-screen bg-slate-950 p-5 text-slate-100 sm:p-8">
      <div className="mx-auto max-w-7xl space-y-8">
        {/* Page Header */}
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm text-slate-500"><Link className="text-blue-300" href="/">Workspace</Link> / Sources</p>
            <h1 className="mt-2 text-2xl font-semibold">
              Sources
            </h1>
            <p className="mt-2 text-sm text-slate-400">
              Manage and inspect your registered websites.
            </p>
          </div>

          <button
  onClick={() => {
    setCreateError("");
    setShowCreateForm(true);
  }}
  className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium transition hover:bg-blue-500"
>
  + Add Source
</button>
        </header>

        {/* Source Statistics */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard label="Total Sources" value={sources.length} />
          <StatCard
            label="Active Sources"
            value={sources.filter((s) => s.status === "active").length}
          />
          <StatCard
            label="News Sources"
            value={sources.filter((s) => s.type === "news").length}
          />
        </div>

        {/* Source Table */}
        <section className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 p-5">
            <h2 className="font-semibold">All Sources</h2>

            <input
              type="search"
              placeholder="Search name or domain..."
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm outline-none placeholder:text-slate-500 focus:border-blue-500 sm:w-72"
            />
          </div>

          {loading ? (
            <div className="p-10 text-center text-sm text-slate-400">
              Loading sources...
            </div>
          ) : error ? (
            <div className="p-10 text-center">
              <p className="text-sm text-rose-400">{error}</p>

              <button
                onClick={loadSources}
                className="mt-4 rounded-lg border border-slate-700 px-4 py-2 text-sm hover:bg-slate-800"
              >
                Retry
              </button>
            </div>
          ) : filteredSources.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-400">
              No sources found.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-950/50 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-5 py-4 font-medium">Source</th>
                    <th className="px-5 py-4 font-medium">Type</th>
                    <th className="px-5 py-4 font-medium">Status</th>
                    <th className="px-5 py-4 font-medium">Domain</th>
                    <th className="px-5 py-4 font-medium">Created</th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-800">
                  {filteredSources.map((source) => (
                    <tr
                      key={source._id}
                      className="transition hover:bg-slate-800/40"
                    >
                      <td className="px-5 py-4">
                        <div className="font-medium"><Link
  href={`/sources/${source._id}`}
  className="font-medium text-blue-400 hover:text-blue-300"
>
  {source.name}
</Link></div>
                        <div className="mt-1 text-xs text-slate-500">
                          {source.site}
                        </div>
                      </td>

                      <td className="px-5 py-4 text-slate-400">
                        {source.type}
                      </td>

                      <td className="px-5 py-4">
                        <StatusBadge status={source.status} />
                      </td>

                      <td className="px-5 py-4 text-slate-400">
                        {source.domain}
                      </td>

                      <td className="px-5 py-4 text-slate-500">
                        {new Date(source.createdAt).toLocaleDateString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {!loading && !error && (
            <div className="border-t border-slate-800 px-5 py-4 text-xs text-slate-500">
              Showing {filteredSources.length} of {sources.length} sources
            </div>
          )}
        </section>
      </div>
      {/* Source creating form modal */}

{showCreateForm && (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
    <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-xl font-semibold">Create Source</h2>
          <p className="mt-1 text-sm text-slate-400">
            Register a new website in SIDE.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowCreateForm(false)}
          className="rounded-lg px-2 py-1 text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          ✕
        </button>
      </div>

      <form onSubmit={handleCreateSource} className="mt-6 space-y-4">
        <div>
          <label className="mb-2 block text-sm text-slate-300">
            Source Name
          </label>
          <input
            required
            value={formData.name}
            onChange={(event) => handleNameChange(event.target.value)}
            placeholder="Example news"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm outline-none focus:border-blue-500"
          />
        </div>

        <div>
          <label className="mb-2 block text-sm text-slate-300">
            Website URL
          </label>
          <input
            required
            type="url"
            value={formData.site}
            onChange={(event) => handleWebsiteChange(event.target.value)}
            placeholder="https://example.com"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm outline-none focus:border-blue-500"
          />
        </div>

        <div>
          <label className="mb-2 block text-sm text-slate-300">
            Domain
          </label>
          <input
            required
            value={formData.domain}
            onChange={(event) =>
              setFormData((previous) => ({
                ...previous,
                domain: event.target.value,
              }))
            }
            placeholder="example.com"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm outline-none focus:border-blue-500"
          />
        </div>

        <div>
          <label className="mb-2 block text-sm text-slate-300">
            Slug
          </label>
          <input
            required
            value={formData.slug}
            onChange={(event) =>
              setFormData((previous) => ({
                ...previous,
                slug: event.target.value,
              }))
            }
            placeholder="example-news"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm outline-none focus:border-blue-500"
          />
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="mb-2 block text-sm text-slate-300">
              Type
            </label>
            <select
              value={formData.type}
              onChange={(event) =>
                setFormData((previous) => ({
                  ...previous,
                  type: event.target.value,
                }))
              }
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm outline-none focus:border-blue-500"
            >
              <option value="news">News</option>
              <option value="blog">Blog</option>
              <option value="other">Other</option>
            </select>
          </div>

          <div>
            <label className="mb-2 block text-sm text-slate-300">
              Status
            </label>
            <select
              value={formData.status}
              onChange={(event) =>
                setFormData((previous) => ({
                  ...previous,
                  status: event.target.value,
                }))
              }
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm outline-none focus:border-blue-500"
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
        </div>

        {createError && (
          <div className="rounded-lg border border-rose-500/20 bg-rose-500/10 p-3 text-sm text-rose-400">
            {createError}
          </div>
        )}

        <div className="flex justify-end gap-3 pt-3">
          <button
            type="button"
            disabled={creating}
            onClick={() => setShowCreateForm(false)}
            className="rounded-lg border border-slate-700 px-4 py-2.5 text-sm hover:bg-slate-800 disabled:opacity-50"
          >
            Cancel
          </button>

          <button
            type="submit"
            disabled={creating}
            className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {creating ? "Creating..." : "Create Source"}
          </button>
        </div>
      </form>
    </div>
  </div>
)}

    </main>
  );
}

function StatCard({ label, value }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <p className="text-sm text-slate-400">{label}</p>
      <p className="mt-3 text-2xl font-semibold">{value}</p>
    </div>
  );
}

function StatusBadge({ status }) {
  const styles = {
    active: "bg-emerald-500/10 text-emerald-400",
    inactive: "bg-slate-500/10 text-slate-400",
    disabled: "bg-rose-500/10 text-rose-400",
  };

  return (
    <span
      className={`rounded-full px-2.5 py-1 text-xs font-medium ${
        styles[status] || styles.inactive
      }`}
    >
      {status}
    </span>
  );
}
