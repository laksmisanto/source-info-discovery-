# SIDE Browser Egress Security Architecture Specification v1.4

**Project:** Source Info Discovery Engine (SIDE)

**Document Type:** Technical Architecture Specification

**Version:** 1.4

**Status:** Draft — Pending Review — Not Authorized for Implementation

**Supersedes:** Browser Egress Security Architecture Specification v1.3

**Scope:** Secure browser-based website discovery

**Technology Context:** Node.js, Express.js, JavaScript, Playwright, Chromium, Linux, systemd

**Implementation Authorization:** Not granted

**Verification Status:** No browser security control in this document is implemented or verified unless separately supported by evidence.

## Short revision summary

v1.4 resolves the remaining blocking findings without changing the accepted architecture. It makes socket activation and restart behavior explicit; separates worker, Chromium, and relay network permissions; defines context-bound local relay ports; distinguishes HTTP requests, CONNECT tunnels, upstream connections, concurrency, and bytes; replaces the ambiguous 20/22-second deadline; adds request creation and canonicalization rules; unifies website metadata fallback eligibility; separates network and origin policy; and adds worker quarantine and reproducible production evidence requirements.

---

# 1. Revision Summary

This revision turns the v1.1 architecture direction into a more precise and independently verifiable design. The revision adds explicit Unix-domain socket identity and protocol requirements, namespace and routing rules, proxy authentication and DNS policy, fallback eligibility, browser output validation, redirect policy, measurable cgroup ownership, outcome matrices, and production approval evidence.

v1.3 additionally resolves the blocking review findings: concrete socket identity and ACL behavior, Chromium-blind proxy authentication, the selected namespace process boundary, corrected communication direction, separate redirect classes, deterministic app-shell fixtures, a complete deadline hierarchy, per-context proxy quotas, replay semantics, temporary-storage ownership, operation-specific persistence, and reproducible evidence requirements.

The key architectural decisions are unchanged:

- HTTP-first discovery remains mandatory.
- Existing `safeHttpGet` remains the direct HTTP mechanism and must not be weakened or bypassed.
- Browser discovery requires a separate Linux worker and process.
- Chromium may access only an approved policy-enforcing egress proxy.
- Browser request interception is defense in depth, not the security boundary.
- Sitemap and robots discovery remain HTTP/XML-only.
- Browser discovery remains disabled until independent verification is complete.

This revision does not authorize implementation, proxy deployment, Playwright or Chromium installation, firewall changes, systemd changes, namespace changes, host configuration, or live external testing.

# 2. Architectural Position

SIDE will preserve direct HTTP discovery in the main application process. Browser rendering may later be used only as an optional, operation-specific fallback for approved discovery services.

The browser worker is a separate non-privileged service with an isolated network namespace or equivalent enforceable network boundary. It must communicate with the main application over a restricted Unix-domain socket and reach public destinations only through the mandatory egress proxy.

The architecture uses the following order of authority:

1. The Linux network policy prevents direct browser egress and unauthorized host access.
2. The mandatory proxy is the final destination-security authority.
3. The browser worker independently validates requests, navigation, redirects, and output.
4. The main application validates browser fallback results and preserves existing HTTP semantics.

Failure of the network boundary, proxy policy, socket authorization, Chromium isolation, or resource-control evidence means browser fallback remains unavailable and fail closed.

# 3. Scope and Boundaries

## 3.1 Included

- Dedicated browser worker architecture.
- Linux peer credential and Unix socket requirements.
- Network namespace, routing, veth, and firewall requirements.
- Mandatory egress proxy architecture.
- DNS, CNAME, pinning, cache, and HTTPS CONNECT requirements.
- Chromium sandbox and protocol restrictions.
- Browser fallback eligibility and redirect policy.
- Browser output validation and resource limits.
- Outcome and persistence behavior.
- Verification and production approval evidence.

## 3.2 Excluded

- News article collection or full article scraping.
- Article scheduling, deduplication, classification, publishing, or queues.
- Feed replacement by browser rendering.
- Sitemap or robots browser fallback.
- Implementation of the proxy, worker, namespace, firewall, or systemd units.

# 4. Existing HTTP Architecture

The existing HTTP discovery path uses `safeHttpGet` and must remain unchanged. Required existing protections include:

- HTTP and HTTPS only.
- Credential-bearing URL rejection.
- Loopback and internal destination rejection.
- DNS resolution and validation of all returned addresses.
- Connection pinning to a validated address.
- Hostname preservation for HTTP Host and TLS verification.
- Redirect validation.
- Request timeouts.
- Response-size limits.
- Axios proxy disabling.

The main SIDE process must retain direct HTTP networking. Browser-only proxy configuration must not be applied to the entire Node.js application.

# 5. Target Architecture

```text
SIDE Node.js Application (side-app)
        |
        | Connect + SO_PEERCRED authorization
        | via authorized Unix-domain stream socket
        v
Browser Worker (side-browser)
        |
        | Playwright child-process controller
        v
Chromium (same dedicated worker namespace)
        |
        | Only loopback to authenticated local proxy relay
        v
Local Proxy Relay (side-relay)
        |
        | Mutual TLS + per-context ephemeral proxy identity
        v
Policy-Enforcing Remote Egress Proxy
        |
        | Validated DNS and pinned connection
        v
Public Websites
```

The socket arrow is application-to-worker. The worker never initiates application control connections.

The worker must not write directly to MongoDB and must not receive MongoDB credentials or application secrets.

# 6. Unix-Domain Socket Authorization

## 6.1 Isolation and ownership

The implementation shall use a dedicated Unix-domain stream socket at `/run/side/browser/worker.sock`.

The concrete baseline identities are:

| Identity | Primary group | Purpose |
|---|---|---|
| `side-app` | `side-app` | SIDE Node.js application service |
| `side-browser` | `side-browser` | Browser worker and Chromium process tree |
| `side-relay` | `side-relay` | Authenticated proxy relay |

For the initial design:

- `root:root` creates `/run/side/browser/` and assigns `root:side-app`, mode `0750`.
- `side-app` may traverse the directory and may connect to the socket.
- `side-browser` shall not be able to create or replace files in the directory.
- The socket is created by a root-owned setup service or systemd socket activation. `side-browser` is not permitted to unlink or recreate `/run/side/browser/worker.sock`.
- The socket is owned by `side-browser:side-app`, mode `0660`.
- A POSIX ACL shall not be required. If an ACL is used, it shall add only `side-app:rwx` on the directory and `side-app:rw` on the socket, with `mask::rwx` or `mask::rw` and `other::---`.
- The worker process shall accept connections as UID/GID `side-browser`/`side-browser`.
- If systemd socket activation is selected, systemd shall create the listening socket with the exact ownership and mode, pass it to the worker by a known activation descriptor, and the worker shall accept on that descriptor.
- The directory is not writable by `side-browser`, so worker startup shall not recreate it. A pre-start root-owned setup unit shall validate the directory and socket path before worker activation.

On worker restart, an activated listening socket shall remain bound and systemd shall preserve it. With the setup-procedure alternative, the setup unit shall remove a stale socket, then atomically create or bind a replacement before the worker starts. The setup unit shall never authorize a worker-owned socket. Existing connections shall be closed when the worker restarts, and only new operations may use the replacement service instance.

## 6.2 Peer credential verification

The worker shall verify each connection using Linux `SO_PEERCRED`:

- Peer UID shall equal the numeric UID assigned to `side-app`; it is not compared to a username or environment variable.
- Peer GID shall equal the numeric primary GID assigned to `side-app`; the supplementary GID list is not used as authorization evidence.
- An accepted peer may also supply supplementary GIDs, but none shall authorize the connection unless the primary peer GID is the approved `side-app` GID.
- SO_PEERCRED supplementary credentials are not part of Linux Unix-socket peer credential authorization for this design.
- Numeric UID/GID values and service identity mappings shall be recorded in the production inventory and configuration hashes.
- The peer credential shall be checked for every accepted connection, not only at worker startup.
- Any allowed peer PID shall be checked as connection metadata only and shall not be the sole authorization mechanism.
- Credentials shall be captured at accept time and associated with the connection state.
- A mismatch shall close the connection without processing any request.

The application shall expose no fallback to hostname or environment-variable-only authorization.

## 6.3 Protocol framing

The socket protocol shall use deterministic length-prefixed JSON frames:

```text
[4-byte unsigned big-endian frame length]
[1-byte protocol type]
[1-byte protocol version]
[16-byte request ID]
[JSON payload of exactly frame length bytes]
```

`frame length` describes only the JSON payload. Maximum JSON payload size is 64 KiB for requests and 2 MiB for responses. The protocol shall reject trailing bytes, duplicate JSON keys, unknown fields, unknown protocol versions, invalid UTF-8, invalid types, inconsistent frame and request IDs, and frame lengths outside the limit. Partial frames shall use bounded read deadlines. Only one in-flight logical operation per connection is permitted initially.

Each frame is the complete unit of a JSON message. A connection has at most one request frame in flight. The worker shall wait for the complete payload before parsing. It shall process no bytes after the declared payload until the next four-byte length prefix. A partial header or payload shall remain in the connection read buffer only until the frame deadline, after which the connection shall be closed. A response shall contain exactly one frame, and no text terminator or newline is permitted.

Duplicate JSON keys shall be rejected before parsing semantic values. The decoder shall maintain a set of encountered key strings at every JSON object level and shall reject the second occurrence of an exact string key. Escaped and unescaped forms that decode to the same key shall be considered duplicates.

The protocol shall not allow proxy settings, launch arguments, Chromium flags, arbitrary filesystem paths, raw headers, cookie injection, or unrestricted navigation directives.

## 6.4 Request contract

A browser request shall contain only:

- Protocol version.
- Operation identifier.
- Request ID.
- Allowed discovery operation.
- Target URL.
- Shared monotonic deadline in nanoseconds.
- Request creation timestamp in Unix milliseconds.
- Correlation ID.

The outer 16-byte request ID and JSON `requestId` shall be identical. `requestId` shall be a random 128-bit value generated by the caller, not a sequential counter or target-derived value. The JSON payload shall include a canonical SHA-256 hash of the request fields for replay comparison.

The request deadline shall be encoded as a signed 64-bit integer containing the same process-independent monotonic deadline representation. All components shall convert it to their local monotonic clock using the deadline value and a deployment clock epoch published in the protocol version descriptor. Alternatively, the design shall transmit an absolute wall-clock deadline with a maximum clock-skew bound; a process-relative monotonic value alone is not sufficient across the application and worker. The selected v1.4 baseline is `deadlineUnixNs`, an unsigned 64-bit UTC nanosecond deadline. The deadline shall be checked by both the application and worker. Values more than 22 seconds in the future or in the past shall be rejected.

The canonical request hash shall use JSON Canonicalization Scheme (RFC 8785) after these precise transformations:

1. Decode and validate the JSON payload with duplicate-key rejection.
2. Required fields are `protocolVersion`, `operationId`, `requestId`, `allowedOperation`, `targetUrl`, `deadlineUnixNs`, `createdAtUnixMs`, and `correlationId`.
3. Missing fields and JSON `null` are different: a missing required field is rejected, and a present `null` is rejected for every required field.
4. Normalize each string with Unicode NFC. The target URL shall be normalized to its accepted canonical URL form before hashing and shall not contain credentials.
5. `protocolVersion`, `operationId`, `requestId`, `allowedOperation`, `targetUrl`, and `correlationId` are strings.
6. `deadlineUnixNs` and `createdAtUnixMs` are unsigned integers encoded as RFC 8785 JSON numbers.
7. Property names and values shall then follow RFC 8785 ordering and number serialization.
8. `SHA-256` shall be computed over the canonical UTF-8 bytes, and the hash shall be represented in the JSON payload as 64 lowercase hexadecimal characters.

The outer 16-byte request ID, JSON `requestId`, and hash input `requestId` shall be the same value.

The operation identifier and request ID shall be unique within the worker's retention window. Request IDs shall be copied into the response and controlled logs.

The target URL shall be independently revalidated by the worker even if it originated from the approved application process.

## 6.5 Deadline and concurrency limits

- Queue wait: 2 seconds maximum.
- Browser startup and context creation: 3 seconds maximum.
- Navigation: 8 seconds maximum.
- Proxy request budget included in navigation: 8 seconds maximum.
- Rendered HTML extraction: 2 seconds maximum.
- Worker output validation: 1 second maximum.
- Main-application output validation: 2 seconds maximum.
- Guaranteed cleanup: 4 seconds minimum reserve.
- End-to-end fallback stage: 22 seconds maximum.

The queue owns the first 2 seconds, the worker browser controller owns startup and navigation, the worker owns extraction and worker validation, the proxy and relay own their navigation-budget network work, the main application owns application validation, and the browser worker owns cleanup and final socket response.

The deadline hierarchy is:

```text
0-2 s     bounded queue
2-5 s     browser startup and context
5-13 s    navigation and proxy requests
13-15 s   extraction
15-16 s   worker validation
16-18 s   main-application validation
18-22 s   cleanup and final response
```

Socket read and write calls shall have deadlines derived from the remaining operation deadline and shall never extend it.
- Maximum active browser contexts per worker: 2.
- Maximum active operations per worker: 2.
- Maximum queued operations: 8.
- Queue saturation shall return a controlled busy response.

The exact values require load and timeout testing before authorization. A request shall not begin if the worker cannot guarantee the navigation and cleanup deadlines.

When proxy or browser infrastructure is unavailable, the worker shall reject immediately and return a controlled infrastructure-unavailable error rather than attempting direct networking.

## 6.6 Replay and duplicate requests

The worker shall maintain an operation deduplication table keyed by authorized peer UID, operation ID, and request ID. Each entry contains the canonical payload hash, status, creation timestamp, terminal result, and expiry timestamp.

`createdAtUnixMs` shall be the caller-generated request creation timestamp and shall be copied into the entry. A request shall be rejected as `REQUEST_EXPIRED` if the worker receives it more than 5 minutes after `createdAtUnixMs`, or if the deadline is already expired. Entries for a request shall be retained for 5 minutes after its creation; pending entries may not be evicted earlier.

- An in-flight request with the same request ID and canonical payload hash shall receive `DUPLICATE_PENDING`. The caller shall not start another context.
- An in-flight request with the same request ID and a different payload hash shall receive `REQUEST_ID_CONFLICT` immediately.
- A completed request with the same request ID and payload hash shall return the same terminal result only until the 5-minute creation-based retention expires.
- A completed request with a different payload hash shall receive `REQUEST_ID_CONFLICT`.
- A request ID never seen before shall be evaluated by `createdAtUnixMs`; an invalid or expired timestamp shall receive `REQUEST_EXPIRED`, not execute, and need not create a table entry.
- A clock outside the deployment clock-skew policy shall make the request `INVALID_DEADLINE`.
- The deduplication table shall hold at most 4096 entries.
- Expired entries shall be removed by creation time before evaluating table capacity.
- No unexpired pending or completed entry shall be silently evicted.
- If the table is full after expired-entry removal, a new request shall receive `DEDUPLICATION_TABLE_FULL` and shall not execute or replace an existing entry.
- A duplicate response shall not replay a browser side effect or create a second context.
- A request may execute only once for a request-ID/payload-hash pair.

# 7. Browser Worker Network Reachability

## 7.1 Proxy endpoint resolution

Chromium shall not use unrestricted system DNS to discover the proxy.

The approved proxy shall be represented to the browser worker by one of:

- A fixed, literal IPv4 or IPv6 proxy address in the namespace; or
- A fixed proxy hostname resolved once into an address list using the deployment's protected resolver, with the result pinned in configuration or routing.

If a proxy hostname is used:

- Resolution shall occur in the proxy configuration plane, not by Chromium.
- The approved address or address set shall be inventory-controlled and immutable during an operation.
- DNS and CNAME rebinding shall not be allowed to change the proxy address after validation.
- Direct hostname resolution by Chromium for the proxy shall be blocked.

The deployed proxy certificate or mutually authenticated proxy mechanism shall identify the approved proxy endpoint.

## 7.2 Worker routing

The browser worker shall communicate with the proxy over a dedicated network namespace or equivalent enforceable boundary.

Only the namespace interface used for browser traffic shall exist. Loopback is permitted solely for namespace-local services approved by the deployment inventory.

The proxy endpoint shall be outside Chromium's namespace reachability except for the narrow approved route. The browser shall not be able to reach the proxy host's arbitrary services.

# 8. Network Namespace Topology

The implementation shall use a dedicated network namespace shared by the browser worker service, its Playwright controller, Chromium, and the local proxy relay. The namespace shall not be shared with the SIDE application, MongoDB, or host application services.

The local relay is a separate `side-relay` process or sandboxed thread with no Chromium child relationship and no browser page socket. It holds proxy credentials and per-context ephemeral proxy identities. Chromium never receives, reads, or can query those credentials.

## 8.1 Default topology

The preferred starting topology is:

```text
Browser Network Namespace
  side-browser: Playwright + Chromium
  side-relay: local authenticated relay
  Loopback only for Chromium -> local relay
  Default route -> browser veth
        |
Browser Veth Pair
        |
Host/Router Network Boundary
        |
Approved Remote Policy Proxy
        |
Policy-Enforcing Public Egress
```

The processes shall have the following effective network identities:

| Process | UID/GID | Allowed network actions | Enforced by |
|---|---|---|---|
| Playwright/browser worker controller | `side-browser` | Connect only to worker socket peers and the relay control IPC | Dedicated namespace firewall, Unix peer credentials, service credentials |
| Chromium process tree | Chromium child UID or `side-browser` where OS policy requires | Connect only to that context's local relay listener | Linux cgroup/namespace firewall plus dedicated loopback listener and proxy binding |
| `side-relay` | `side-relay` | Listen only on namespace loopback context ports and connect only to the approved remote proxy | Separate relay UID, namespace firewall, no Chromium credentials |

The namespace shall enforce a default-deny egress policy. `side-browser` shall not receive the relay private key or remote proxy address as a browser environment variable. `side-relay` shall not share the Chromium process UID or accept process inheritance from Chromium.

The exact interface names, addresses, CIDRs, route tables, and firewall marks require a deployment-specific review. These values shall not be inferred from application environment variables.

## 8.2 Routing and veth requirements

Where veth is used:

- The namespace shall contain no default route except the route to the proxy endpoint or proxy gateway.
- The host end shall not expose unrelated host routes or services to the namespace.
- Reverse path filtering and route isolation shall be enabled or equivalent controls shall be verified.
- The browser namespace shall receive no access to host application networks.
- IPv4 and IPv6 routing shall be separately restricted.
- IPv6 link-local, multicast, private, unique-local, and unapproved routes shall be blocked.

The browser worker shall receive no privileged host namespace, Docker socket, container runtime socket, systemd socket, or host control interface.

## 8.3 Firewall enforcement

The firewall shall fail closed and enforce packet policy independently of Chromium:

- Default policy for browser-originated traffic shall be deny.
- Chromium shall have no direct route to public IPv4 or IPv6 destinations.
- Chromium shall allow only TCP connections to its one assigned loopback local relay listener.
- The browser worker controller shall be denied direct network connections except approved namespace-local relay control IPC.
- `side-relay` shall allow outbound TCP only to the approved remote proxy endpoint.
- The proxy port shall be explicitly inventory-controlled.
- Unauthorized UDP, TCP alternate ports, direct DNS, QUIC, SCTP, ICMP, and raw sockets shall be denied.
- Loopback, private, link-local, multicast, reserved, metadata, SIDE API, MongoDB, and other host-service destinations shall be denied.
- DNS traffic to unauthorized resolvers shall be denied.
- Proxy fallback or bypass attempts shall be denied.
- The rules shall cover both IPv4 and IPv6.

Allowed communication paths shall be limited to:

| Source | Destination | Protocol | Purpose |
|---|---|---|---|
| SIDE application `side-app` -> Browser worker `side-browser` | Worker Unix socket | Unix stream | Browser operation requests and responses |
| Chromium -> assigned context relay listener | Loopback TCP | HTTP proxy protocol | Browser HTTP/HTTPS egress |
| Local proxy relay -> remote policy proxy | Approved TCP port | Mutual-TLS HTTP proxy protocol | Authenticated policy-enforced egress |
| Browser worker -> local proxy relay | Namespace-local IPC | Approved control protocol | Context IDs and operation lifecycle |

No table row permits Chromium to communicate directly with the remote proxy or host services.

No network path to MongoDB, the SIDE API, host SSH, metadata services, or unrelated host services is permitted.

## 8.4 Permitted browser protocols

Initial policy shall permit:

- HTTP through the approved proxy on destination port 80.
- HTTPS through CONNECT on destination port 443.

Unsupported schemes, protocols, ports, and browser-local schemes shall be rejected.

WebSockets, service workers, downloads, QUIC, WebRTC/STUN, direct DNS, raw UDP, and unapproved network APIs shall remain disabled initially. Adding any of these requires separate threat analysis and verification.

# 9. Mandatory Egress Proxy

The proxy is the final destination-security authority. Generic proxy support does not satisfy this specification.

## 9.1 Proxy authentication

The browser worker shall not receive or configure upstream proxy credentials. A dedicated `side-relay` process in the worker namespace shall connect to the remote policy proxy using mutual TLS.

- The relay shall receive the relay-only mTLS private key from an approved service credential store.
- Chromium shall be configured to use only `http://127.0.0.1:<approved-port>`; it shall receive no username, password, proxy secret, relay private key, or remote proxy identity.
- The relay shall verify the remote proxy by pinned CA chain and approved server certificate identity.
- The relay shall authenticate as a deployment-unique relay identity for worker-wide quota enforcement.
- For every browser context, the relay shall create a short-lived ephemeral proxy client identity or signed context credential. Its private key and certificate shall exist only in `side-relay` memory; Chromium shall not receive them.
- The remote proxy shall use the relay identity plus context credential to enforce worker and per-context quotas.
- Authentication failure, certificate failure, relay credential failure, or missing context identity shall fail closed.

Before Chromium starts, the worker shall ask `side-relay` to reserve a context on loopback. The relay shall allocate a dedicated TCP listener port per context, for example `127.0.0.1:<deployment-assigned-port>`, and shall bind only that loopback address. It shall associate the connection source credentials and context listener with exactly one context ID.

Chromium for that context shall receive only that listener as its HTTP proxy endpoint. It shall not receive the remote proxy endpoint or credentials. The listener shall accept only an approved HTTP proxy grammar:

- Plain HTTP absolute-form requests.
- HTTPS `CONNECT authority:port`.
- No credentials in authority or proxy headers.
- No WebSocket upgrade, tunnel upgrade, FTP, custom schemes, or proxy-protocol extension.

The relay shall require a context activation token sent through worker-to-relay namespace-local IPC. Chromium shall not receive this token. Local listener connections shall be accepted from the Chromium process identity or a verified child process UID/Cgroup ID only. Other local processes shall fail peer credential, socket, or cgroup verification.

Chromium's local listener credentials may be linked to the context's cgroup ID and process UID. The relay shall close connections whose peer cgroup or peer credential differs from the active Chromium context. A context listener shall be closed at context cleanup and shall not be reused until a new context ID and nonce are issued.

## 9.2 Proxy client identity

The remote proxy shall identify the relay with mTLS and shall identify each browser context with a relay-issued ephemeral context credential.

Quota classes shall be assigned to components that can actually observe them:

| Quota | Enforced by | Observable unit |
|---|---|---|
| Plain HTTP request count | Local relay and remote proxy | Relay HTTP method/absolute-form request count and upstream proxy request count |
| HTTPS individual HTTP request count | Not claimed; no ordinary CONNECT proxy has encrypted visibility | Not measurable under CONNECT |
| CONNECT tunnel count | Local relay and remote proxy | `CONNECT` line count and tunnel object count |
| Upstream TCP connection count | Remote proxy | New upstream sockets per context credential |
| Concurrent upstream connections | Remote proxy | Active upstream sockets per context credential |
| Transferred bytes | Remote proxy and local relay | Upstream bytes plus loopback relay bytes |
| Context duration | Worker, relay and remote proxy | Monotonic context deadline and proxy token lifetime |
| Worker-wide concurrency/bytes/requests | Remote proxy across relay identities | Relay identity plus aggregate context accounting |

Initial measurable limits shall be context-specific:

- 50 plain HTTP requests per context.
- 50 CONNECT tunnel attempts per context, with a deployment-approved concurrent tunnel limit.
- 20 concurrent upstream TCP connections per context.
- 10 MiB aggregate upstream transferred bytes per context.
- 8 seconds of remote upstream request/tunnel establishment budget within navigation.
- 30 seconds maximum upstream TCP connection lifetime.
- Deployment-approved worker-wide limits across all context credentials.
- Deployment-approved limits across multiple worker instances and relay identities.

The remote proxy shall not claim to count encrypted HTTPS page requests inside a CONNECT tunnel. It shall enforce tunnel count, upstream connection count, concurrent connections, bytes, destination policy, and duration. The local relay shall count plain HTTP requests and CONNECT requests it can observe.

For a context to consume an upstream connection, the relay shall present the context credential. Credentials shall be short-lived and context-bound. Reuse by another context shall be rejected. A context limit shall terminate or deny only that context's credential.

Worker-wide and multi-worker quota:

- The remote proxy shall aggregate active contexts under each relay identity.
- The deployment shall define and test a worker-wide maximum for concurrent upstream connections, aggregate bytes, and aggregate request/tunnel operations.
- Multiple worker instances shall share no implicit unrestricted quota. The proxy shall enforce each worker relay identity and an optional deployment-wide aggregate quota.
- A saturated worker or context shall not consume capacity reserved for another worker. A worker-wide limit shall reject new context credentials with `QUOTA_EXHAUSTED` and shall not reset context credentials merely to bypass the limit.

## 9.3 Allowed ports and schemes

Initial proxy policy shall allow only:

- `http` destination port 80.
- `https` destination port 443 using HTTP CONNECT.

The proxy shall reject:

- `ftp`, `file`, `gopher`, `ws`, `wss`, and arbitrary custom schemes.
- Destination ports other than 80 or 443.
- Authority strings containing credentials.
- Encoded host bypasses, alternate IP representations, and ambiguous CNAME or DNS results.

The browser worker shall reject the same classes of requests as defense in depth.

## 9.4 DNS and CNAME validation

The proxy shall own DNS resolution for public destinations and shall:

1. Receive the requested hostname and port.
2. Reject credentials, unsupported schemes, and malformed authority values.
3. Resolve A and AAAA records.
4. Follow CNAME chains to a bounded depth.
5. Validate every terminal address and every public-CNAME hop according to policy.
6. Reject the destination if any answer, CNAME target, or address is non-public.
7. Reject mixed public/private address sets.
8. Reject reserved, link-local, multicast, loopback, private, metadata, and otherwise prohibited ranges.
9. Select an approved public address and preserve the original hostname for HTTP Host or TLS SNI.

A valid public hostname resolved to multiple addresses must not pass if any address is prohibited. DNS validation shall not depend on a shared preflight lookup followed by unrestricted connection establishment.

## 9.5 Connection pinning

The proxy shall pin the exact validated address used for the upstream socket. A second independent DNS lookup during socket establishment is prohibited.

The implementation shall demonstrate that the actual connected peer address matches the selected validated address. DNS cache or resolver behavior shall not permit an address to change after validation.

## 9.6 DNS cache behavior

The proxy shall define and document:

- Maximum DNS cache lifetime.
- Address expiration behavior.
- Revalidation interval.
- Negative cache lifetime.
- CNAME cache lifetime.
- Cache poisoning or stale-entry invalidation behavior.
- Revalidation for each redirect destination.

Cache entries shall never convert a later private or reserved answer into an allowed public destination.

## 9.7 DNS failure handling

If resolution:

- Times out.
- Returns no addresses.
- Returns malformed answers.
- Returns mixed public/private answers.
- Fails CNAME validation.
- Exceeds CNAME depth.
- Cannot be pinned.

the proxy shall reject the destination and fail closed.

Browser fallback shall distinguish proxy or DNS infrastructure failure from an ordinary website HTTP failure.

## 9.8 HTTPS CONNECT behavior

The proxy shall validate the CONNECT destination hostname and port before opening the upstream connection.

The proxy shall:

- Validate DNS and pin the connection.
- Preserve the original hostname for TLS verification.
- Enforce TLS certificate validation.
- Reject unsupported or invalid CONNECT targets.
- Apply revalidation to every new CONNECT destination.

An encrypted HTTPS redirect cannot be inspected by an ordinary proxy. Destination security therefore depends on proxy and network enforcement for the new destination. The browser worker shall enforce navigation policy and redirect limits.

For HTTPS redirects:

- Chromium creates a new `CONNECT` destination for the redirected HTTPS origin.
- The relay counts and forwards the new CONNECT attempt and presents the context credential.
- The remote proxy validates the new hostname, DNS/CNAME answers, port, and pinned upstream socket independently.
- The remote proxy does not inspect encrypted method, path, or response headers.
- TLS interception is prohibited in the baseline architecture. Adding interception requires a separate threat model, certificate policy, disclosure, and security approval.

## 9.9 Proxy resource limits

Initial limits require validation:

- Maximum request duration: 8 seconds.
- Maximum overall context duration: 22 seconds.
- Maximum concurrent connections per client: implementation-defined and bounded.
- Maximum aggregate subresource transfer per browser context: 10 MiB.
- Maximum upstream requests per browser context: 50.
- Maximum response size: 2 MiB for serialized browser output.
- Maximum bandwidth for a browser context: implementation-defined and measured.

The proxy shall return controlled errors and drain or terminate unauthorized or resource-exhausted connections.

# 10. Chromium and Browser Policy

## 10.1 Sandbox

Chromium sandboxing shall be explicitly enabled. The implementation shall not use `--no-sandbox`.

Where the selected Playwright version supports an explicit Chromium sandbox configuration, it shall be evaluated and enabled if supported. Effective sandbox activation shall be verified in the target Linux environment.

The browser worker shall run with least privilege and shall receive no application secrets.

## 10.2 Browser context policy

Each operation shall use an isolated browser context and temporary profile. Persistent profiles are prohibited initially.

The worker shall block or disable:

- Downloads.
- Service workers.
- WebSockets unless separately authorized.
- Browser extensions.
- Persistent cookies.
- Persistent storage beyond the operation context.
- Geolocation, notifications, clipboard access, camera, microphone, and media devices.
- Local file and privileged browser schemes.

## 10.3 Browser interception

Chromium request interception shall:

- Reject non-network and privileged schemes.
- Reject credentials in URLs.
- Reject destination ports outside 80 and 443.
- Reject navigation and subresources that have not passed worker and proxy policy.
- Limit top-level redirects.
- Separate top-level navigation from subresource, iframe, and popup policy.
- Block cross-origin popup or iframe navigation unless explicitly required by an approved discovery operation.

Top-level navigation policy:

- HTTP to HTTPS or HTTPS to HTTPS public-to-public redirects are initially permitted.
- Cross-origin top-level navigation is denied unless the approved operation has an explicit origin allowlist.
- Maximum top-level redirects is 5.
- Redirect to credentials, private destinations, unsupported schemes or ports, or browser-local schemes is denied.

Subresources:

- Same-origin subresources are permitted within the 50-request and 10 MiB limits.
- Cross-origin subresources are denied unless the operation's approved fixture contract explicitly allows the origin.
- Requests shall not include credentials, cookies, or ambient authentication.

Iframes:

- Iframes are denied initially unless the operation-specific policy explicitly allows named origins.
- Iframe navigation shall not count as top-level redirect policy and shall be independently limited to the operation allowlist.

Popups:

- Popups are denied by default.
- A popup window shall not replace or expand the top-level navigation policy.
- If an operation is separately authorized for a popup, it shall use a popup allowlist and shall remain within the same context and redirect limits.

Request interception is not a substitute for OS-level egress control or proxy enforcement.

# 11. Browser Fallback Eligibility

## 11.1 Eligibility classes

Browser fallback is initially eligible only after:

1. `safeHttpGet` completes with a successful 2xx HTTP status.
2. The final HTTP content type is `text/html` or `application/xhtml+xml`.
3. The response size is within its existing HTTP limit.
4. For website metadata, at least one approved field is missing or invalid but at least one HTTP result remains protected and useful. For article URL discovery, no usable HTTP candidate exists.
5. The HTML satisfies a deterministic operation-specific app-shell fixture rule.
6. The browser worker is known available and the security boundary has passed startup validation.

A 4xx, 5xx, redirect failure, timeout, DNS failure, SSRF/security rejection, malformed-response rejection, unsupported content type, or response-size failure shall not trigger browser fallback initially.

Any exception requires separate operation-specific authorization and shall not be inferred from a valid empty result.

## 11.2 App-shell indicators

App-shell eligibility shall be deterministic and operation-specific. Each browser-enabled operation shall define a fixture contract containing:

- Fixture format version and fixture contract hash.
- Exact HTML fixture ID and source classification.
- A minimum HTML feature set.
- Required or prohibited HTML elements and attributes.
- Allowed framework markers.
- Required JavaScript bundle hostname or path pattern.
- Required DOM bootstrap selector.
- Maximum bootstrap-only HTML size.
- Explicit prohibited pages such as 404, CAPTCHA, login, consent, maintenance, and generic error shells.
- The exact post-render selectors or extraction fields that prove usefulness.

A fixture passes only if all required rules and at least one approved structural marker pass. A fixture shall not pass based only on script count, document size, or absence of server text.

Initial app-shell eligibility for `website metadata`:

- Successful HTML response.
- A recognized root mount plus at least one framework marker or explicitly approved application-shell marker.
- At least one approved browser-enrichable field is absent or invalid in the HTTP result.
- No usable HTTP field may be replaced solely by the fallback decision.
- No prohibited page marker.

Initial app-shell eligibility for `article URL discovery`:

- Successful HTML response.
- A recognized root mount plus at least one framework marker or approved route-shell marker.
- No usable article URL candidates in the initial HTML or approved HTTP parser result.
- No prohibited page marker.
- Post-render extraction shall produce only URLs from the approved article URL contract.

Fixture-based tests shall include:

- At least one positive fixture for each browser-enabled operation.
- At least one negative fixture for a valid server-rendered page.
- At least one generic blank page.
- 404, CAPTCHA, login, consent, maintenance, and generic error pages.
- A fixture for mixed framework text that does not contain usable discovery fields.
- Tests for every prohibited marker and for missing framework markers.

The fixture output shall be deterministic: `ELIGIBLE`, `NOT_ELIGIBLE`, or `INDETERMINATE`; only `ELIGIBLE` permits browser fallback.

## 11.3 Exclusions

Browser fallback shall not occur for:

- DNS, TLS, SSRF, destination-blocked, or other HTTP security failures.
- Sitemap or robots discovery.
- RSS or Atom feed discovery.
- Unsupported content types.
- HTML without explicit app-shell indicators.
- HTTP response status 4xx or 5xx unless the operation has a separately documented and authorized retry rule.
- Websites requiring authentication or access to arbitrary protected pages.
- Downloaded binaries, archives, media, or executable content.

# 12. Browser Output Validation

Browser output is untrusted and shall pass three distinct validation layers:

1. **Worker validation:** target URL and scheme, redirect count, browser status, render completion, HTML size, DOM size, request and transfer counts, prohibited interactions, and operation-specific extraction schema.
2. **Proxy enforcement:** destination DNS, CNAME, IP range, port, scheme, pinning, and per-context network quotas. The proxy decides whether actual network destinations are authorized.
3. **Main-application validation:** existing response shape, discovery field schema, URL normalization, final persistence eligibility, operation-specific duplicate or snapshot rules.

The worker shall not infer destination security from final URL text or browser redirect metadata. The proxy decision and network logs are authoritative for network destination security. The main application shall not receive proxy credentials or proxy policy details.

## 12.1 Final URL validation

The worker shall validate:

- Final scheme is `http` or `https`.
- Final port is 80 or 443.
- Hostname is public according to the proxy's policy.
- No credentials are present.
- Redirect chain remains within the explicit redirect policy.
- Final URL has not been removed or rewritten to a browser-local or privileged scheme.

The proxy remains the authoritative destination validator.

## 12.2 Redirect limits

Initial redirect policy shall permit:

- HTTP to HTTPS public-to-public redirect.
- HTTPS to HTTPS public-to-public redirect.

The initial policy shall reject:

- Public to private, loopback, link-local, multicast, reserved, or metadata destination.
- Redirect to unsupported schemes or ports.
- Redirect to credentials-bearing URLs.
- Redirect to browser-local or privileged schemes.
- More than 5 redirects.
- Origin-policy violations unless the approved operation explicitly allows cross-origin discovery resources.

The origin policy shall default to no cross-origin navigation. Subresources may be controlled separately if the operation requires them.

An approved cross-origin navigation shall require an explicit allowlist and documented discovery purpose. It shall not automatically allow arbitrary origins.

## 12.2.1 Network destination and origin policy separation

Network destination security is enforced by the remote proxy and OS firewall:

- The proxy validates every destination hostname, DNS/CNAME answer, IP range, port, and actual upstream socket.
- The namespace firewall prevents Chromium and the relay from contacting destinations other than assigned loopback relay listeners or the remote proxy.
- Proxy allow/deny decisions are independent of browser HTML metadata and origin policy.

Operation-specific origin policy is separately enforced by the worker and browser:

- Top-level redirects, subresources, iframes, popups, and cross-origin navigation use operation allowlists.
- Browser interception may prevent a navigation or resource before the network, but it is not itself the network security boundary.
- A same-origin browser request is not proof that the proxy approved the destination; proxy logs remain authoritative.
- Cross-origin resource policy does not alter proxy public-destination or private-address enforcement.

## 12.3 HTML and DOM limits

- Maximum rendered HTML serialization: 2 MiB.
- Maximum DOM nodes: implementation-defined, starting proposal 100,000.
- Maximum DOM depth: implementation-defined, starting proposal 100.
- Maximum text extraction: implementation-defined and below serialized HTML limits.
- Maximum concurrent document resource count: 50 browser requests.
- Maximum aggregate subresource transfer: 10 MiB.

Limits shall be enforced by browser lifecycle, proxy transfer limits, and/or process controls. A limit failure shall produce a controlled browser resource-limit result.

## 12.4 Extracted result and metadata limits

- Extracted field counts shall be bounded.
- Extracted URL counts shall be bounded per operation.
- Metadata strings shall have field-specific lengths.
- Invalid URLs shall be rejected.
- Results shall contain no HTML payload unless that is an existing contract.
- Metadata shall not include credentials, cookies, authentication tokens, or environment variables.
- Final response metadata shall use the existing response schema and shall not introduce mandatory new fields.

## 12.5 Resource and interaction limits

The browser shall:

- Reject downloads and discard partial downloads.
- Block popups and limit no more than one approved window for an operation.
- Deny service-worker creation.
- Reject WebSockets.
- Limit frames and iframes to an operation-specific allowlist.
- Reject or cancel resource loads after aggregate transfer or request limits are reached.
- Prevent an operation from exhausting shared proxy or worker capacity.

# 13. Resource Ownership and Enforcement

## 13.1 Control boundary

The browser worker shall have a dedicated cgroup or equivalent OS process-control boundary. The control scope shall include:

- Chromium parent and renderer processes.
- Playwright Node.js process.
- All operation-specific browser processes.
- Relevant temporary worker state.

The main SIDE application shall not share the browser worker's cgroup.

## 13.2 Required limits

Before implementation authorization, the deployment shall define measurable values for:

- Memory limit for worker and Chromium process trees.
- Memory high/watermark behavior.
- CPU quota and CPU weight.
- Maximum process and task count.
- Maximum concurrent browser contexts.
- Maximum queued operations.
- Execution timeout.
- Open-file limit.
- Temporary-storage limit.
- Network bandwidth limit where enforceable.

Temporary storage shall be controlled independently of cgroup CPU, memory, and process limits:

- The browser worker shall use a dedicated, operation-independent temporary directory owned by `side-browser:side-browser`, mode `0700`.
- A temporary directory shall be created for each context, owned by `side-browser:side-browser`, mode `0700`.
- Temporary profiles, caches, screenshots, downloads, and scratch files shall remain in those directories.
- Per-operation storage shall be limited to 64 MiB. The worker-wide temporary-storage limit shall be 256 MiB.
- The filesystem or mount used for temporary storage shall enforce a quota or dedicated partition. A cgroup memory limit shall not be used as a substitute.
- Downloads shall be disabled and partial files shall be deleted immediately.
- Cleanup shall remove and verify removal of each context directory. An unremovable directory shall trigger a controlled resource-cleanup failure and service quarantine.

Starting proposals require controlled measurement:

| Resource | Starting Proposal |
|---|---|
| Active contexts | 2 |
| Browser requests per context | 50 |
| Aggregate subresource transfer | 10 MiB |
| Rendered HTML | 2 MiB |
| Navigation timeout | 8 seconds |
| Complete fallback stage | 22 seconds |
| Browser crash retry | 1 |

These proposals are not approved limits until measured and signed off.

## 13.3 Enforcement behavior

Memory or process limits shall fail the operation and isolate browser resources rather than degrading shared application capacity.

CPU quota shall be enforceable and observable.

Execution deadlines shall be enforced independently from navigation timeouts.

Network limits shall be enforced at the proxy and, where available, at the OS boundary.

## 13.4 Cleanup

Every operation shall execute cleanup in a guaranteed finalization path:

- Close pages and popups.
- Close browser contexts.
- Terminate browser process trees that remain after normal close.
- Remove temporary profiles and operation state.
- Clear credentials and operation-specific proxy state.
- Release queue and concurrency slots.
- Produce a cleanup outcome in diagnostics.

Cleanup success requires verification that the context, temporary directory, listener port, proxy context credential, and browser process tree are absent. If normal cleanup fails, the worker shall retry once and then terminate the remaining process tree and revoke the context credential. If verification still fails, the worker shall enter a quarantined state: reject new operations, close the Unix socket listener, close all browser contexts and relay context ports, stop and restart the dedicated service instance if the service manager permits, and emit a resource-cleanup quarantine event.

The quarantined state shall be manually recovered or restarted under deployment-approved supervision. It shall not accept fallback operations until cleanup is reverified and health checks pass.

The worker shall support graceful shutdown and shall not leave browser processes running after service termination.

# 14. Outcome and Persistence Matrix

The browser fallback shall not change existing API envelopes or persistence rules.

| HTTP outcome | Browser outcome | Required SIDE behavior |
|---|---|---|
| Complete success | Not invoked | Keep existing HTTP success; persist normally |
| Useful partial success | Not invoked | Preserve useful HTTP result and existing partial semantics |
| Valid complete empty | Not invoked | Preserve existing valid-empty behavior; report no fallback where policy requires |
| Valid empty app-shell | Browser success | Preserve or replace data according to the existing operation's snapshot rules |
| Valid empty app-shell | Browser partial success | Preserve useful browser and HTTP data; report controlled partial fallback outcome |
| Valid empty app-shell | Browser infrastructure unavailable | Preserve existing HTTP result; report fallback unavailable separately |
| Valid empty app-shell | Browser timeout | Preserve existing HTTP result; report timeout separately |
| Valid empty app-shell | Browser security rejection | Reject browser operation; preserve useful HTTP result; do not retry |
| HTTP security or DNS failure | Not invoked | Preserve existing HTTP failure semantics |
| HTTP timeout | No browser fallback initially | Preserve existing HTTP timeout behavior unless operation policy explicitly permits fallback |
| HTTP response-size or unsupported type | Not invoked | Preserve existing failure or skip semantics |
| HTTP 4xx/5xx or redirect failure | No browser fallback initially | Use existing HTTP failure semantics |
| HTTP timeout or DNS/TLS/SSRF failure | No browser fallback initially | Use existing HTTP failure semantics |
| HTTP and browser both fail | Total failure | Use existing operation failure semantics; do not add unrelated fields |

Browser fallback diagnostics shall be optional, operation-aware diagnostics. No existing success, failure, or snapshot field shall be removed or reinterpreted.

Initially approved browser-enabled operations:

| Operation | HTTP result required | Browser success behavior | Partial behavior | Failure behavior |
|---|---|---|---|---|
| Website metadata | 2xx HTML; at least one approved field missing and eligible for browser enrichment; approved app-shell fixture passes | Fill only missing or explicitly non-authoritative approved fields; never replace an existing usable HTTP field | Preserve every usable HTTP field; add only browser fields not present or not already usable; persist existing partial metadata semantics | Preserve existing HTTP success/partial semantics; browser failure is separate diagnostic |
| Article URL discovery | 2xx HTML; no usable HTTP candidates; approved app-shell fixture passes | Add browser-approved article URLs to the existing discovery snapshot; apply existing URL normalization and deduplication | Preserve HTTP candidates and browser candidates; persist existing partial-result shape | Preserve existing partial-result and snapshot-preservation behavior |

Website metadata field merge:

- HTTP title, description, canonical URL, and existing approved metadata fields are protected from browser replacement when the HTTP field is usable.
- Browser fallback may fill only fields absent or invalid under the existing field rules.
- Browser values shall pass field-specific type, length, URL, encoding, and credential checks.
- The merge shall preserve existing snapshot timestamp and persistence semantics.
- A browser-only field shall not cause an existing HTTP field to be deleted or overwritten.

Until separately authorized, browser fallback is not enabled for feed discovery, sitemap and robots discovery, or asset discovery.

# 15. Sitemap and Robots Constraint

Sitemap and robots discovery shall remain HTTP/XML-only. Browser fallback shall not be called for:

- robots.txt discovery.
- Sitemap XML discovery.
- Sitemap index traversal.
- Sitemap URL extraction.
- Conventional `/sitemap.xml`.

Any standalone sitemap request-count and aggregate operation limit shall be tracked as a separate HTTP-discovery concern and shall not depend on browser isolation.

# 16. Discovery Integration

## 16.1 Service strategy

| Discovery service | Strategy |
|---|---|
| Website metadata | HTTP first; conditional browser fallback |
| Feed discovery | HTTP/RSS/Atom only |
| Sitemap discovery | HTTP/XML only |
| Asset discovery | HTTP first; no independent browser fallback initially |
| Article URL discovery | HTTP first; conditional browser fallback |

The browser fallback shall not turn SIDE into a news collection or article-scraping service.

## 16.2 Application integration

The main application shall:

- Continue using `safeHttpGet`.
- Preserve existing API contracts and persistence semantics.
- Validate browser responses independently.
- Isolate browser failures from HTTP discovery.
- Avoid replacing useful HTTP results merely because browser fallback produced lower-quality data.
- Bound fallback concurrency and queue depth.
- Remove or not expose proxy credentials and browser internals.

# 17. Failure and Observability

The browser worker shall emit structured, controlled diagnostics containing:

- Operation ID.
- Request ID.
- Browser worker state.
- Proxy connection state.
- Navigation outcome.
- Redirect count.
- Final permitted URL category.
- Failure category.
- Timeout category.
- Resource-limit event.
- Cleanup outcome.
- Execution duration.

Sensitive information shall not be logged:

- Proxy credentials.
- Authentication tokens.
- Cookies or session state.
- Environment secrets.
- Unrestricted page content.
- Raw request headers.
- Unnecessary HTML or extracted personal data.

Security rejection shall be distinguishable from ordinary website errors and proxy infrastructure failures.

# 18. Security Verification

No control is considered verified until evidence is reviewed in the target environment.

## 18.1 Destination tests

Test public HTTP and HTTPS destinations plus:

- Loopback.
- Private IPv4.
- Private IPv6.
- Link-local.
- Multicast.
- Reserved and otherwise non-public addresses.
- Cloud metadata endpoints.
- Internal hostnames.
- Mixed public/private DNS answers.

## 18.2 DNS and connection tests

Test:

- Multiple A and AAAA records.
- Mixed public/private answers.
- CNAME chains and CNAME depth limits.
- DNS rebinding.
- DNS changes between validation and connection.
- Actual upstream socket address.
- Connection pinning.
- Cache expiration and stale entries.
- Proxy DNS failure.

## 18.3 Redirect tests

Test:

- Public-to-public redirects.
- HTTP-to-HTTPS redirects.
- Public-to-private and public-to-loopback redirects.
- Redirect to internal hostnames.
- Unsupported ports and schemes.
- Credential-bearing redirects.
- Redirect limit exhaustion.
- Cross-origin navigation.

## 18.4 Browser network tests

Test navigation, fetch/XHR, images, scripts, fonts, iframes, popups, downloads, WebSockets, service workers, direct DNS, UDP, QUIC, WebRTC/STUN, proxy bypass, browser-local schemes, and privilege schemes.

## 18.5 Operational tests

Test:

- Proxy unavailable.
- Proxy authentication failure.
- Invalid proxy configuration.
- Browser crash.
- Navigation timeout.
- Overall fallback timeout.
- Queue saturation.
- Concurrent operations.
- Memory limit.
- CPU limit.
- Process limit.
- Temporary-storage limit.
- Cleanup failure and retry.
- Worker graceful shutdown.
- Main application shutdown.
- Multiple worker instances.

## 18.6 Test exception isolation

Network test exceptions shall exist only in an isolated test harness.

The production configuration shall contain no switch that permits unrestricted localhost or private-network browser access.

# 19. Production Verification Evidence

Browser discovery shall remain disabled until all evidence is reviewed and approved independently.

## 19.1 Configuration review

Required evidence includes:

- Signed proxy configuration.
- DNS and CNAME policy review.
- Firewall and namespace configuration exports.
- Routing and veth topology diagram.
- systemd unit and sandbox configuration.
- cgroup configuration and effective values.
- Unix socket ownership, mode, UID, GID, and `SO_PEERCRED` implementation review.
- Chromium launch policy review.
- Proxy credential lifecycle and rotation procedure.
- Browser worker environment and secret inventory.

No configuration shall be described as secure solely because its unit tests pass.

## 19.2 Deployment inventory

The inventory shall identify:

- Host, environment, and deployment owner.
- Browser worker UID/GID and service unit.
- Worker process and cgroup scope.
- Namespace name and network interfaces.
- Proxy endpoint address and approved port.
- Proxy client identity.
- DNS resolver used by the proxy.
- Firewall rule set and rule ordering.
- Application service identities.
- MongoDB endpoint and credentials.
- SIDE API endpoints.
- Host services reachable from the namespace.
- Chromium and Playwright versions.
- Resource limits.

## 19.3 Network-boundary evidence

Required evidence includes:

- Packet-capture or firewall-log proof of proxy-only browser egress.
- Direct egress denial tests.
- IPv4 and IPv6 internal destination denial tests.
- DNS bypass denial tests.
- Proxy bypass denial tests.
- DNS rebinding and mixed-answer tests.
- Redirect and pinning tests.
- Side-service isolation tests.

## 19.4 Operational evidence

Required evidence includes:

- Proxy failure and authentication failure tests.
- Resource-limit measurement.
- Cleanup and crash tests.
- Queue saturation tests.
- Concurrency tests across multiple workers.
- Graceful shutdown tests.
- Log redaction review.
- Recovery and rollback procedure.

## 19.5 Independent approval

Approval shall require:

- A named infrastructure owner.
- A named security reviewer independent of implementation.
- Evidence for every mandatory acceptance criterion.
- Signed exception log for any unresolved item.
- A documented decision that browser discovery is disabled or enabled.
- Separate approval for production deployment.

A working development setup does not prove production security.

## 19.6 Reproducible evidence package

The production evidence package shall be a deterministic, versioned archive containing:

- Environment identity: hostnames, environment name, region or site, deployment owner, and change ticket.
- Software inventory: OS build, kernel, systemd, nftables or firewalld, Chromium, Playwright, Node.js, proxy, and socket library versions.
- Service identities: UIDs, primary GIDs, supplementary GIDs, service units, and socket ownership.
- Configuration: complete namespace, route, veth, firewall, systemd, cgroup, proxy, Chromium, socket, and proxy relay configuration exports.
- Cryptographic hashes: SHA-256 hashes for configuration exports, unit files, binaries, proxy policy, and test harness source.
- Test evidence: immutable test names, fixture IDs, pass/fail status, timestamps, durations, target addresses, and expected/actual outcomes.
- Logs: proxy allow/deny decisions, firewall denials, worker diagnostics, cleanup outcomes, and resource-limit events, with secrets and sensitive HTML redacted.
- Network evidence: packet captures or equivalent firewall evidence showing proxy-only Chromium egress and direct-destination denial.
- Resource evidence: cgroup effective limits, measured CPU/memory/process usage, temporary storage quota, and queue saturation results.
- Verification sign-off: named infrastructure approver, named independent security reviewer, and recorded approval date.
- Exceptions: no production exception may remain unresolved; an exception requires scope, expiry, risk owner, compensating control, and sign-off.

# 20. Acceptance Criteria

## 20.1 Infrastructure

- The browser worker is a separate process and service identity.
- The browser worker uses a restricted namespace or equivalent enforceable boundary.
- The browser worker has a dedicated cgroup or equivalent.
- The main application retains direct HTTP networking through `safeHttpGet`.
- Chromium cannot directly reach MongoDB, the SIDE API, host services, or public destinations.
- Chromium can reach only the approved proxy endpoint.
- The namespace, routing, firewall, and proxy endpoint are documented and inventory-controlled.

## 20.2 Unix socket

- `SO_PEERCRED` authorization is implemented and tested.
- Socket UID/GID and mode prohibit unauthorized clients.
- Protocol framing is bounded and versioned.
- Request and response limits are enforced.
- Request IDs and deadlines are enforced.
- Queue and concurrency limits are enforced.
- Unauthorized connections are rejected.

## 20.3 Proxy

- Proxy authentication is scoped and tested.
- Client identity and quotas are enforced.
- Only ports 80 and 443 are permitted.
- Unsupported schemes and ports are rejected.
- Every DNS answer and CNAME is validated.
- Mixed public/private answers are rejected.
- Upstream connections use exact pinned addresses.
- DNS cache behavior is documented and revalidates redirects.
- DNS failure fails closed.
- HTTPS CONNECT validates each new destination.
- Proxy resource limits are enforced.

## 20.4 Browser

- Chromium sandbox is explicitly enabled and effective activation is verified.
- `--no-sandbox` is absent.
- Persistent profiles are absent.
- Downloads, WebSockets, service workers, QUIC, WebRTC/STUN, and local schemes are blocked or separately denied.
- Request interception and output validation enforce operation limits.
- Browser resources are cleaned on success, failure, and shutdown.

## 20.5 Fallback

- HTTP discovery is always attempted first.
- Eligibility is based on objective app-shell conditions.
- Valid empty pages are not automatically sent to the browser.
- Website metadata fallback is field-level and protects usable HTTP metadata.
- App-shell fixtures are versioned and operation-specific.
- Security, unsupported type, timeout, and HTTP infrastructure failures are classified separately.
- Sitemap and robots discovery remain HTTP/XML-only.
- Browser fallback does not alter unrelated API contracts or persistence semantics.

## 20.6 Resource enforcement

- Memory, CPU, process, and concurrency limits are measured and enforceable.
- The cgroup scope includes Chromium's process tree.
- Temporary storage is quota-enforced independently with 64 MiB per context and 256 MiB per worker as the starting limits.
- Queue saturation is controlled.
- Cleanup occurs in guaranteed finalization paths.
- Resource-limit failures are observable.

## 20.7 Replay and redirect classes

- Duplicate replay behavior returns a terminal cached response or `DUPLICATE_PENDING` as specified.
- Conflicting or expired request IDs are rejected.
- The request hash uses the exact RFC 8785 and string-normalization algorithm in this document.
- The 22-second deadline is enforced and allocates queue, startup, navigation, extraction, validation, and cleanup.
- Top-level redirects, subresources, iframes, and popups follow separate policies.
- Cross-origin navigation and resources require explicit approved origin allowlists.

## 20.8 Proxy separation

- Chromium receives only loopback relay configuration and no upstream proxy credential.
- The relay's mTLS credential and context credentials remain outside Chromium.
- The proxy proves destination authorization; browser final-URL metadata does not prove network destination security.
- The worker, proxy, and main application enforce independent validation layers.

## 20.9 Verification

- Network-boundary tests pass.
- DNS rebinding, mixed-answer, and pinning tests pass.
- Redirect security tests pass.
- Proxy bypass tests pass.
- Internal destination blocking is verified.
- Browser resource tests pass.
- Failure and cleanup tests pass.
- Production configuration review and inventory are complete.
- Independent security approval is recorded.

Failure of any mandatory criterion means browser discovery remains disabled.

# 21. Revision History

| Version | Date | Change |
|---|---|---|
| 1.0 | Prior draft | Initial browser egress security architecture |
| 1.1 | Prior draft | Expanded worker, proxy, namespace, sandbox, fallback, and verification requirements |
| 1.2 | 2026-11-18 | Added peer credential IPC, secure proxy reachability, namespace topology, proxy DNS and quota policy, objective fallback criteria, browser output limits, redirect policy, cgroup ownership, outcome matrix, and production evidence requirements |
| 1.3 | 2026-11-18 | Resolved socket ACL and peer authorization, browser-blind proxy mTLS architecture, namespace process boundaries, communication direction, redirect classes, fixture-based eligibility, complete deadline hierarchy, context quotas, replay semantics, temporary storage, operation persistence, and reproducible evidence |
| 1.4 | 2026-11-18 | Resolved socket lifecycle and credential semantics, process network permissions, context-specific relay listeners, HTTP/CONNECT quota distinctions, the 22-second deadline, replay timestamps and canonical hashing, field-level metadata merge, and cross-origin policy separation |

# 22. Updated Architecture Decision Register

| Decision | Status |
|---|---|
| HTTP-first discovery | Accepted |
| Preserve existing `safeHttpGet` | Accepted; unchanged |
| Dedicated browser worker | Required |
| Separate service identity | Required |
| Unix-domain socket IPC | Accepted direction |
| `SO_PEERCRED` authorization | Required design |
| Socket directory `/run/side/browser/`, group `side-app` | Selected baseline |
| Proxy relay | Required separate `side-relay` mTLS process |
| Per-context proxy identity | Required; credentials remain relay-only |
| Dedicated network namespace | Preferred isolation mechanism |
| One namespace shared by worker, Chromium and relay | Selected |
| Network namespace equivalent | Allowed only if equally enforceable |
| Dedicated cgroup | Required |
| systemd-managed worker | Preferred deployment |
| Mandatory egress proxy | Required |
| Proxy as final destination authority | Required |
| DNS and CNAME validation | Required |
| Exact upstream connection pinning | Required |
| Proxy authentication | Required |
| HTTP port 80 / HTTPS port 443 | Initial permitted policy |
| Direct browser DNS | Forbidden |
| QUIC, WebRTC/STUN, WebSockets | Forbidden initially |
| Downloads | Forbidden |
| Chromium sandbox | Required; effective activation pending evidence |
| Browser request interception | Defense in depth only |
| Fail-closed fallback | Required |
| Existing API compatibility | Required |
| Existing persistence compatibility | Required |
| Sitemap and robots browser fallback | Forbidden |
| Playwright installation | Not authorized |
| Browser worker implementation | Not authorized |
| Proxy implementation | Not authorized |
| Firewall or namespace modification | Not authorized |
| Production deployment | Not authorized until evidence and approval |

# 23. Remaining Assumptions and Unresolved Decisions

1. The exact proxy implementation remains to be selected and validated.
2. The proxy DNS resolver, cache, CNAME policy, certificate behavior, and CNAME depth remain to be defined.
3. The exact namespace topology and host-side route remain to be selected.
4. The exact veth addresses, route tables, firewall implementation, and IPv4/IPv6 rules remain unresolved.
5. The exact numeric browser worker UID/GID and application peer UID/GID remain unresolved; the identities and ownership model are selected.
6. The socket activation implementation remains unresolved; systemd activation or root-owned setup is selected as an implementation choice rather than both being deployed.
7. The proxy relay credential issuance, rotation, and context-certificate lifetime remain unresolved.
8. Worker-wide proxy quota values and cross-worker aggregation remain unresolved.
9. The exact Playwright and Chromium versions remain unresolved.
10. The explicit Chromium sandbox launch form remains unresolved and subject to runtime verification.
11. The DOM node, DOM depth, popup, frame, text, and metadata limits require design validation.
12. The exact cgroup memory, CPU, process, storage, and network values require measurement.
13. Cross-worker and main-application queue limits require load testing.
14. The website metadata and article URL persistence fixtures require implementation review against existing snapshots.
15. The approved app-shell framework markers require service-specific fixture approval.
16. Fedora development behavior remains unverified.
17. Production infrastructure remains independently unresolved.
18. Independent security approval authority has not been assigned.

# 24. Final Architectural Position

SIDE will continue to use its existing secure HTTP-first discovery architecture. Browser rendering remains disabled and may be considered only for narrow, approved operations after infrastructure is implemented and independently verified.

Chromium shall run outside the main application process in a restricted network namespace or equivalent isolated boundary. Its only approved network path shall lead to an authenticated, policy-enforcing egress proxy.

The proxy shall validate DNS and CNAME chains, reject mixed or prohibited addresses, pin the upstream connection, restrict ports and schemes, enforce quotas, and fail closed. OS policy shall independently prevent direct browser egress.

Browser request interception, socket authorization, sandboxing, and resource limits provide defense in depth but do not replace network and proxy controls.

Sitemap and robots discovery shall remain HTTP/XML-only. Browser discovery shall not become an article collection or news scraping mechanism.

**Draft — Pending Review — Not Authorized for Implementation**

**Browser Discovery Status:** Disabled

**Security Gate:** NO-GO

# 25. Blocking Review Findings Resolution

| Finding | v1.4 resolution |
|---|---|
| B1. Unix socket creation and ownership | Section 6.1 selects root/systemd socket setup or socket activation, exact directory/socket ownership and restart behavior. Section 6.2 defines numeric UID/GID `SO_PEERCRED` authorization. |
| B2. Process-level network permissions | Section 8.1 defines process identities and network actions. Section 8.3 assigns Chromium-to-relay, relay-to-proxy, and worker control-only paths with default-deny firewall rules. |
| B3. Per-context relay identity | Section 9.1 assigns one loopback listener per browser context, binds it to that context, validates context activation and Chromium peer identity, and rejects unrelated local processes. |
| B4. HTTPS CONNECT quota limitations | Section 9.2 assigns request counts to observable plain HTTP/proxy components and tunnel, connection, concurrency, byte, and lifetime quotas to the relay or remote proxy. It explicitly does not count encrypted HTTPS page requests and prohibits baseline TLS interception. |
| B5. Deadline hierarchy | Section 6.5 assigns queue 2 s, startup 3 s, navigation 8 s, extraction 2 s, worker validation 1 s, application validation 2 s, and cleanup 4 s inside a 22-second end-to-end budget. |
| B6. Replay expiration | Section 6.6 uses `createdAtUnixMs`, 5-minute retention, 4096-entry capacity, expired-entry removal, no eviction of unexpired entries, and `DEDUPLICATION_TABLE_FULL` for a saturated table. |
| B7. Canonical request hashing | Section 6.4 specifies RFC 8785 canonicalization after NFC string normalization, required/null rules, integer representation, SHA-256, and lowercase hexadecimal encoding. |
| B8. Website metadata fallback eligibility | Section 11.1 uses field-level incompleteness consistently. Section 11.2 protects usable HTTP fields and allows only missing/invalid field enrichment. Section 14 defines field merge behavior. |
| B9. Cross-origin enforcement | Section 12.2.1 separates remote-proxy destination security and OS firewall enforcement from browser-level operation origin allowlists for redirects, subresources, iframes, and popups. |
