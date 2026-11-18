# SIDE Browser Discovery Isolation Architecture v1.5 Revision Report

## Executive review verdict

The v1.4 document was technically insufficient for implementation review in areas involving TCP relay identity, relay isolation, deadline sequencing, timestamp safety, replay storage, and fallback specificity. v1.5 makes these items explicit and separates proposed or unresolved deployment mechanics from accepted architecture direction.

The documentation-level blockers are addressed, but implementation and independent runtime verification have not occurred.

**Final verdict:** CONDITIONAL GO — Documentation revision complete; implementation review remains NO-GO.

## B1–B12 resolution status

| Finding | Status | Resolution |
|---|---|---|
| B1 | Resolved | Systemd socket activation and effective UID/GID `SO_PEERCRED` semantics |
| B2 | Resolved | Dedicated `side-relay` process, separate identity, cgroup, IPC and credential boundary |
| B3 | Resolved | Separate relay and Chromium context cgroups; aggregate limits require explicit accounting |
| B4 | Resolved | Unix socket lifecycle is systemd-owned; stale socket and restart behavior are defined |
| B5 | Resolved | Effective UID/GID semantics replace primary-GID assumptions |
| B6 | Resolved | Physical deadline order: queue, startup, navigation, extraction, validation, cleanup, delivery, application handling |
| B7 | Resolved | Decimal Unix-millisecond strings, RFC 8785 request hash, separate WHATWG URL canonicalization |
| B8 | Resolved | Replay tuple, duplicate/conflict cases, 4096-entry/64 MiB bounded cache |
| B9 | Resolved | Successful 2xx HTML and operation-specific field/candidate/app-shell rules |
| B10 | Resolved | Browser, relay, CONNECT, connection, byte, and result limits are separately defined |
| B11 | Resolved | 8-second aggregate network budget and individual connection/response limits |
| B12 | Resolved | Separate top-level, subresource, iframe, popup, RSS, sitemap and cross-origin policies |

## Important decisions retained

- HTTP-first discovery remains mandatory.
- `safeHttpGet` remains unchanged.
- Browser fallback is exceptional and operation-specific.
- Chromium remains separately isolated.
- A dedicated relay process is required.
- Destination security remains proxy/OS-enforced and fail closed.
- Sitemap and robots discovery remain HTTP/XML-only.
- No article scraping or collection capability is authorized.

## New or changed decisions

- Per-Chromium-context network namespaces replace the shared-browser-namespace model.
- Systemd socket activation is selected for worker IPC.
- Relay and Chromium TCP peer identity is not treated as available from ordinary TCP.
- Unix timestamps are decimal strings, not nanosecond JSON numbers.
- Replay cache memory is bounded independently from entry count.
- Website metadata fallback is field-level; usable HTTP fields are protected.
- Ordinary CONNECT cannot count encrypted HTTPS page requests.

## Remaining unresolved questions

- Numeric service identities and exact systemd units.
- Context namespace/cgroup/eBPF relay binding implementation.
- Proxy implementation, DNS/CNAME policy and certificate lifecycle.
- Relay credential and context-certificate format/lifetime.
- Worker-wide and cross-worker quotas.
- Runtime limits and Chromium/Playwright versions.
- Independent production infrastructure and security approval.

## Assumptions requiring verification

- Context namespace/eBPF or equivalent enforcement is feasible on the target kernel.
- systemd socket activation is supported in the deployment.
- Chromium can use the selected context-specific proxy transport.
- The relay cgroup and systemd hardening rules are effective against Chromium and worker processes.
- The remote proxy can enforce all specified tunnel, connection, byte and lifetime quotas.

## Final implementation-readiness assessment

The architecture is more internally coherent, but no implementation or runtime evidence exists. The security gate remains NO-GO.

**Implementation authorization has not been granted.**

# Phase 0 Repository Inspection Addendum

**Inspection type:** Read-only repository evidence consolidation

**Architecture baseline:** [SIDE_Browser_Discovery_Isolation_Architecture_v1.7.md](/home/santo/Projects/Running-project/source-info-discovery-engine/docs/SIDE_Browser_Discovery_Isolation_Architecture_v1.7.md)

**Authorization status:** Inspection and planning only. No implementation is authorized.

## Repository evidence

- Repository root: `/home/santo/Projects/Running-project/source-info-discovery-engine`
- Branch: `master`
- Commit: `750a92f`
- Node.js: `v22.23.1`
- npm: `10.9.8`
- Backend package: `source-info-discovery-engine@1.0.0`, entry point [src/server.js](/home/santo/Projects/Running-project/source-info-discovery-engine/src/server.js:1)
- Package scripts and dependencies: [package.json](/home/santo/Projects/Running-project/source-info-discovery-engine/package.json:6)
- Existing unit suite: `npm test`; 55 tests passed and 0 failed
- MongoDB integration suite: not run because `TEST_MONGODB_URI` is required and the test mutates a dedicated test database; its guardrails are in [sourcePersistence.integration.test.js](/home/santo/Projects/Running-project/source-info-discovery-engine/src/test/integration/sourcePersistence.integration.test.js:1)

No live external website test, browser launch, proxy launch, relay launch, host configuration change, dependency installation, database integration test, or source-file edit was performed during Phase 0.

## Current HTTP-first implementation

The Express route/controller/service/model call graph is:

```text
POST /api/sources/:id/discover*
  -> src/routes/source.routes.js
  -> src/controllers/source.controller.js
  -> src/services/source.service.js
  -> operation-specific discovery service
  -> safeHttpGet
  -> validated and pinned Axios HTTP/HTTPS dispatch
  -> parser
  -> Mongoose Source persistence
```

Confirmed route definitions are in [src/routes/source.routes.js](/home/santo/Projects/Running-project/source-info-discovery-engine/src/routes/source.routes.js:31). Controller response envelopes are in [src/controllers/source.controller.js](/home/santo/Projects/Running-project/source-info-discovery-engine/src/controllers/source.controller.js:1). Persistence orchestration is in [src/services/source.service.js](/home/santo/Projects/Running-project/source-info-discovery-engine/src/services/source.service.js:138).

The existing `safeHttpGet` implementation in [src/utils/safeHttpRequest.js](/home/santo/Projects/Running-project/source-info-discovery-engine/src/utils/safeHttpRequest.js:228) confirms:

- HTTP and HTTPS only.
- Credential-bearing URL rejection.
- Localhost and internal hostname suffix rejection.
- IPv4 and IPv6 address parsing.
- Validation of every resolved A/AAAA answer.
- Mixed public/private address rejection.
- One selected address for a pinned HTTP/HTTPS agent lookup.
- Hostname preservation for HTTPS SNI.
- Manual redirect handling and revalidation for each hop.
- Aggregate request timeout across DNS and dispatch.
- Axios `proxy: false` at [safeHttpRequest.js](/home/santo/Projects/Running-project/source-info-discovery-engine/src/utils/safeHttpRequest.js:266).
- Axios `maxContentLength` response-size enforcement.

The dedicated unit coverage in [src/test/safeHttpRequest.test.js](/home/santo/Projects/Running-project/source-info-discovery-engine/src/test/safeHttpRequest.test.js:51) covers private, reserved, mixed-DNS, redirect, pinning, timeout, IPv6, and proxy-disabled behavior.

## CNAME finding correction

The v1.7 browser architecture requires a browser egress proxy to resolve DNS, validate the complete CNAME chain, reject loops/excessive chains, inspect every A/AAAA answer, and pin the actual upstream connection.

The repository's application-side `safeHttpGet` does not implement CNAME-chain inspection. It resolves the hostname through `dns.lookup(..., { all: true, verbatim: true })` and validates the returned addresses in [safeHttpRequest.js](/home/santo/Projects/Running-project/source-info-discovery-engine/src/utils/safeHttpRequest.js:131). It does not expose or validate CNAME hops, because Node.js's `dns.lookup` result is the resolved address set.

These are separate security boundaries:

- **Repository evidence:** Application-side HTTP destination validation performed by `safeHttpGet`.
- **Mandatory architecture evidence:** Browser remote-proxy DNS/CNAME validation and actual upstream connection pinning.

The CNAME gap in `safeHttpGet` may not be safely described as a current browser control because no browser path exists. Modifying `safeHttpGet` is not recommended from repository evidence alone and remains outside the current authorization. It requires separate security review and explicit implementation authorization.

## Deadline contradiction

v1.7 contains a deadline contradiction:

- [Section 6.5](/home/santo/Projects/Running-project/source-info-discovery-engine/docs/SIDE_Browser_Discovery_Isolation_Architecture_v1.7.md:243) states that the application owns and starts the overall 22-second deadline at application admission.
- [Section 10](/home/santo/Projects/Running-project/source-info-discovery-engine/docs/SIDE_Browser_Discovery_Isolation_Architecture_v1.7.md:717) starts the 22-second deadline after Chromium/BrowserContext launch.
- [Section 33.1](/home/santo/Projects/Running-project/source-info-discovery-engine/docs/SIDE_Browser_Discovery_Isolation_Architecture_v1.7.md:1735) states that application admission is authoritative and launch work cannot restart or create a separate deadline.

Repository status: **architecture contradiction recorded, no document edit performed**.

The authoritative rule remains: the 22-second monotonic deadline begins at application admission, before queue wait, and is not restarted by worker, supervisor, Chromium launch, navigation, redirect, retry or cleanup. This rule should remain only as an architectural recommendation until the specification itself is separately revised.

The application currently has independent operation-level HTTP timeouts:

- Website discovery: 15 seconds in [websiteDiscovery.service.js](/home/santo/Projects/Running-project/source-info-discovery-engine/src/services/websiteDiscovery.service.js:5).
- Feed discovery: 15 seconds in [feedDiscovery.service.js](/home/santo/Projects/Running-project/source-info-discovery-engine/src/services/feedDiscovery.service.js:98).
- Sitemap discovery: 15 seconds in [sitemapDiscovery.service.js](/home/santo/Projects/Running-project/source-info-discovery-engine/src/services/sitemapDiscovery.service.js:70).
- Asset discovery: 15 seconds in [assetDiscovery.service.js](/home/santo/Projects/Running-project/source-info-discovery-engine/src/services/assetDiscovery.service.js:5).
- Article discovery: homepage and page requests use separate limits in [articleDiscovery.service.js](/home/santo/Projects/Running-project/source-info-discovery-engine/src/services/articleDiscovery.service.js:123) and [articleDiscovery.service.js](/home/santo/Projects/Running-project/source-info-discovery-engine/src/services/articleDiscovery.service.js:324).

There is no current 22-second aggregate operation deadline or monotonic deadline propagation.

## Existing discovery behavior

| Operation | Confirmed behavior | Persistence behavior |
|---|---|---|
| Website metadata | Homepage `safeHttpGet`, 15-second timeout, 8 MiB, Cheerio title/description/canonical/language extraction | Success replaces `discovery.website`; upstream failures preserve previous snapshot |
| Feeds | Homepage and feed `safeHttpGet`, RSS/Atom parsing | Complete success replaces feeds; partial and failure behavior preserve the snapshot when no complete success |
| Sitemap/robots | HTTP robots.txt and XML sitemap parsing | Complete success replaces snapshot; partial sitemap returns data and preserves previous snapshot |
| Assets | Homepage HTML, favicon fallback and logo extraction | Successful asset discovery persists the result |
| Article URLs | Homepage, feed, sitemap/news-sitemap and article-page discovery; 100 candidates, 20 sitemap, 10 feed and 20 page validation limits | Success/partial persistence follows existing snapshot-preservation rules |

The operation-specific behavior is implemented in [source.service.js](/home/santo/Projects/Running-project/source-info-discovery-engine/src/services/source.service.js:138). Article candidate and validation behavior is in [articleDiscovery.service.js](/home/santo/Projects/Running-project/source-info-discovery-engine/src/services/articleDiscovery.service.js:324).

## Browser and infrastructure findings

Confirmed repository absence:

- No Playwright or Chromium dependency in [package.json](/home/santo/Projects/Running-project/source-info-discovery-engine/package.json:13).
- No browser launch or process spawning code.
- No Unix socket or `SO_PEERCRED` implementation.
- No worker generation handshake or replay cache.
- No privileged supervisor or launcher.
- No relay or remote proxy implementation.
- No operation network namespace, cgroup, veth, source-IP, firewall or anti-spoofing implementation.
- No browser temporary-profile or download cleanup implementation.
- No systemd, firewall, Docker, namespace or cgroup deployment files.
- No browser fixture, operation allowlist or browser fallback implementation.

The frontend lockfile has an optional `@playwright/test` peer reference, but [frontend/package.json](/home/santo/Projects/Running-project/source-info-discovery-engine/frontend/package.json:1) does not declare Playwright and the backend package does not use it.

## Final repository traceability

| Requirement | Repository evidence | Status | Remaining gap | Required approval or verification |
|---|---|---|---|---|
| HTTP-first unchanged `safeHttpGet` | Discovery services call `safeHttpGet`; dedicated implementation and tests exist | PRESENT — CODE EVIDENCE | Preserve existing behavior | Security review before any `safeHttpGet` change |
| Browser fallback eligibility | No fixture or allowlist implementation | ABSENT — REPOSITORY SEARCHED | Add operation-specific positive/negative fixtures | Architecture and operation approval |
| Website metadata merge | Existing HTTP metadata fields and persistence model | PARTIAL — CODE EVIDENCE | Protect HTTP fields; define browser merge | Explicit application-contract authorization |
| Article URL fallback | HTTP-only article discovery; no browser candidate source | ABSENT — REPOSITORY SEARCHED | Authorize only an app-shell fallback and preserve snapshot rules | Architecture and operation approval |
| Main-app validation/persistence | Existing result validation and snapshot rules | PARTIAL — CODE EVIDENCE | Browser worker response schema and correlation are absent | Separate application-stage authorization |
| Worker and Unix socket | No implementation | ABSENT — REPOSITORY SEARCHED | IPC protocol, framing, peer verification and generation handshake required | Independent IPC threat-model approval |
| Replay protection | No replay cache | ABSENT — REPOSITORY SEARCHED | `(peer UID, requestId)` lookup and bounded cache required | Protocol and security review |
| Privileged supervisor/launcher | No implementation | ABSENT — REPOSITORY SEARCHED | Launch, privilege drop, namespaces, cgroups and recovery required | Independent design and host deployment approval |
| Chromium process isolation | No Playwright/Chromium dependency | ABSENT — REPOSITORY SEARCHED | One process tree, BrowserContext, namespace and cgroup per operation | Runtime and independent security verification |
| Relay/remote proxy | No implementation | ABSENT — REPOSITORY SEARCHED | mTLS, operation credential, network mapping and quota enforcement required | Proxy deployment and security approval |
| DNS/CNAME/destination validation | `safeHttpGet` validates A/AAAA and pins HTTP requests | PARTIAL — CODE EVIDENCE | Browser remote proxy CNAME and upstream pinning absent | Deployment evidence and separate HTTP modification review |
| Chromium sandbox | No Chromium integration | ABSENT — REPOSITORY SEARCHED | Effective sandbox activation not testable from repository | Runtime verification |
| Resource/byte accounting | Article discovery has request caps; no relay/browser accounting | PARTIAL — CODE EVIDENCE | Implement relay payload, decoded content and IPC limits | Independent quota/measurement approval |
| Cleanup/quarantine | HTTP server only disconnects MongoDB on shutdown | ABSENT — REPOSITORY SEARCHED | Supervisor reconciliation and orphan cleanup required | Infrastructure and recovery approval |
| Diagnostics/redaction | Sanitized central error logging exists | PARTIAL — CODE EVIDENCE | Browser/proxy credentials and replay audit logs are absent | Redaction and audit review |
| Independent evidence workflow | Unit tests exist; no deployment evidence package | PARTIAL — CODE EVIDENCE | Host, runtime and security evidence required | Independent reviewer approval |

Host-only requirements such as firewall, namespace, cgroup, systemd, proxy, DNS, credential and effective sandbox behavior are **CANNOT VERIFY FROM REPOSITORY**.

## Authorization boundaries

- Browser discovery remains disabled.
- No Playwright or Chromium installation is authorized.
- No browser worker, supervisor or relay deployment is authorized.
- No remote proxy deployment or credential issuance is authorized.
- No firewall, namespace, veth, route, cgroup or systemd changes are authorized.
- No live external security test or website test is authorized.
- No application source file or repository configuration change is authorized for implementation.
- A separate written implementation authorization is required after independent architecture review and runtime evidence.

## Phase 0 final assessment

**Executive verdict:** INSUFFICIENT EVIDENCE for implementation. Existing repository evidence supports HTTP-first discovery and `safeHttpGet`, but does not establish the browser isolation architecture or host security controls.

**No implementation is authorized.**

# v1.8 Revision Consolidation

**Source document:** [SIDE_Browser_Discovery_Isolation_Architecture_v1.8.md](/home/santo/Projects/Running-project/source-info-discovery-engine/docs/SIDE_Browser_Discovery_Isolation_Architecture_v1.8.md)

## Summary of v1.7 to v1.8 changes

- Preserved the v1.7 architecture and existing HTTP-first decisions.
- Made application admission the authoritative start of the 22-second operation deadline.
- Confirmed that queue waiting is inside the overall deadline and no component may restart it.
- Consolidated verified Phase 0 repository evidence.
- Preserved B1-B12 identifiers and added documentation/implementation/runtime review distinctions.
- Added outstanding deployment assumptions and required approvers/evidence.
- Added an independent security review evidence matrix.
- Retained browser discovery disabled and implementation NO-GO.

## Deadline contradiction and correction

v1.7 contained both an admission-start rule and a launch-positioned deadline statement. v1.8 records application admission as authoritative and removes the browser-launch reset interpretation:

```text
application admission
-> queue
-> worker/supervisor startup
-> Chromium and BrowserContext startup
-> navigation and redirects
-> extraction and validation
-> cleanup
-> IPC delivery
-> application response handling
```

The repository has independent 10-second/15-second HTTP request timeouts but no implementation of the browser operation-wide deadline.

## B1-B12 traceability

The original v1.5 resolutions remain the historical documentation column. v1.8 distinguishes:

- **Documentation resolved:** Specification addresses the finding.
- **Implementation unverified:** No implementation evidence exists.
- **Runtime unverified:** The mechanism has not been tested in the target environment.
- **Independent review pending:** No independent approval has been recorded.

| Finding | v1.5 documentation resolution | v1.8 status |
|---|---|---|
| B1 | Unix socket lifecycle and effective peer authorization | Documentation resolved; implementation and runtime unverified |
| B2 | Dedicated relay and process isolation | Documentation resolved; implementation and runtime unverified |
| B3 | Relay resource and aggregate controls | Documentation resolved; implementation and runtime unverified |
| B4 | Systemd-owned socket activation and restart | Documentation resolved; implementation and runtime unverified |
| B5 | Linux peer credential semantics | Documentation resolved; implementation and runtime unverified |
| B6 | Coherent deadline and cleanup order | Documentation resolved; implementation and runtime unverified |
| B7 | Canonical hashing and timestamp safety | Documentation resolved; implementation and runtime unverified |
| B8 | Replay lookup, conflicts and bounded cache | Documentation resolved; implementation and runtime unverified |
| B9 | HTTP-first and app-shell fallback eligibility | Documentation resolved; implementation and runtime unverified |
| B10 | Browser and proxy network accounting separation | Documentation resolved; implementation and runtime unverified |
| B11 | Shared navigation/proxy deadline semantics | Documentation resolved; implementation and runtime unverified |
| B12 | Redirect and cross-origin policies | Documentation resolved; implementation and runtime unverified |

## Independent review evidence matrix

| Evidence category | Current status | Required evidence |
|---|---|---|
| Architecture consistency | Pending v1.8 review | Consistent requirements and lifecycle |
| Repository implementation | Absent for browser path | Reviewed implementation evidence |
| Linux isolation | Unverified | Target-host namespace, veth, cgroup and anti-spoofing evidence |
| systemd lifecycle | Unverified | Unit/socket/restart evidence |
| Chromium sandbox | Unverified | Effective runtime sandbox evidence |
| Relay identity | Unverified | Context/network identity enforcement evidence |
| Proxy destination security | Unverified | DNS/CNAME/pinning/redirect evidence |
| Resource quotas | Unverified | Measurement and enforcement evidence |
| Crash recovery | Unverified | Supervisor, orphan and reboot evidence |
| Credential lifecycle | Unverified | Issuance, expiry, rotation and revocation evidence |
| Independent security review | Pending | Written independent review outcome |

## Remaining deployment assumptions

- Numeric service identities and exact systemd units.
- Context namespace/cgroup/eBPF relay binding.
- Proxy product and DNS/CNAME enforcement.
- Proxy certificate lifecycle.
- Relay credential and context-certificate format and lifetime.
- Worker-wide and cross-worker quotas.
- Runtime resource limits.
- Chromium and Playwright versions.
- Independent production infrastructure approval.
- Independent security approval.

These remain unresolved and cannot be claimed as accepted decisions.

## Final implementation-readiness verdict

**Documentation revision status:** Pending review

**Phase 0 repository inspection:** Completed

**B1-B12 documentation resolution:** Preserved, subject to traceability review

**Browser implementation:** Not present

**Runtime security verification:** Not performed

**Independent security review:** Pending

**Implementation authorization:** Not granted

**Final verdict: CONDITIONAL GO for documentation review preparation; NO-GO for implementation.**
