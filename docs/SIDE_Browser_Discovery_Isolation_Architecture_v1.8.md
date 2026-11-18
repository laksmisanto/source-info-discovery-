# SIDE Browser Discovery Isolation Architecture Specification v1.8

**Project:** Source Info Discovery Engine (SIDE)

**Document Type:** Technical Architecture Specification

**Version:** 1.8

**Status:** Draft — Pending Review — Not Authorized for Implementation

**Implementation Readiness:** NO-GO

**Implementation Authorization:** Not Granted

**Supersedes:** SIDE Browser Discovery Isolation Architecture v1.7

**Scope:** Secure browser-based website discovery

**Technology Context:** Node.js, Express.js, JavaScript, Playwright, Chromium, Linux, systemd

**Implementation Authorization:** Not granted

**Verification Status:** No browser security control in this document is implemented or verified unless separately supported by evidence.

## Short revision summary

v1.8 consolidates the v1.7 architecture and the completed Phase 0 repository evidence. It corrects deadline authority, preserves B1-B12 traceability, and makes the v1.8 review and evidence requirements explicit. It does not convert design decisions into implementation evidence or authorization.

The following statements are design decisions, not evidence of implementation: architecture decisions in this revision are selected at the design level, runtime enforcement has not been demonstrated, independent security review is mandatory, environmental verification is pending, browser discovery remains disabled, and no implementation or infrastructure change is authorized.

---

# 1. Revision Summary

This revision preserves valid v1.5 through v1.7 decisions and adds the v1.8 deadline, repository-evidence, deployment-assumption and independent-review corrections.

No security control is described as implemented or verified unless supported by independent runtime evidence.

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
        | Validates operation and requests supervision
        v
Browser Supervisor/Launcher
        |
        | Creates namespace, veth, cgroup and Chromium placement
        v
Chromium (dedicated context namespace)
        |
        | Context-specific route to relay endpoint
        v
Dedicated Relay (side-relay)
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

For the initial design, systemd socket activation is the selected socket-lifecycle mechanism:

- A root-owned systemd socket unit creates `/run/side/browser/`.
- Directory ownership is `root:side-browser-control`; mode is `0750`. The `side-app` identity is the only application group granted directory traversal and socket access.
- The socket unit creates `/run/side/browser/worker.sock` and owns it as `side-browser:side-browser-control`, mode `0660`.
- `side-app` is a member of `side-browser-control` for socket access. `side-browser`, `side-relay`, Chromium, and unrelated identities receive no socket-write ACL or directory-write permission.
- The worker service receives the already-created listening descriptor through systemd's activation mechanism. It shall call `accept()` on that descriptor and shall not bind or unlink the socket.
- The socket unit, not the worker, owns stale-socket cleanup and restart ordering.
- Systemd starts the socket unit before the worker service. A worker restart preserves or replaces the listener according to systemd socket semantics; no new worker process may independently create or replace the path.
- On worker restart, previously accepted connections are closed. The deduplication table is rebuilt with no terminal-result recovery from the old process; a duplicate in-flight request may be answered `WORKER_RESTARTED` rather than replayed.
- Socket replacement by a setup script or worker is not an accepted alternative in v1.6.

A root-created setup service followed by descriptor handoff is not selected because it would require a custom `SCM_RIGHTS` protocol. If systemd socket activation is unavailable, implementation shall stop at NO-GO until an independently reviewed descriptor handoff design exists.

## 6.2 Peer credential verification

The worker shall verify each connection using Linux `SO_PEERCRED`:

- Peer UID and peer GID shall be the effective UID and effective GID returned by `SO_PEERCRED`.
- Peer GID is not asserted to be a primary or supplementary group. It is a credential field from the socket peer and may differ from the process's passwd primary GID.
- `SO_PEERCRED` does not return the peer's complete supplementary group list.
- Authorization compares the numeric effective UID and effective GID to deployment-inventory values for `side-app`.
- The filesystem socket mode and directory traversal permissions provide an independent access-control layer.
- Numeric UID/GID values and service mappings shall be recorded in the production inventory and configuration hashes.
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
- Absolute `deadlineUnixMs` deadline as a decimal string.
- Request creation timestamp `createdAtUnixMs` as a decimal string.
- Correlation ID.

The outer 16-byte request ID and JSON `requestId` shall be identical. `requestId` shall be a random 128-bit value generated by the caller, not a sequential counter or target-derived value. The JSON payload shall include a canonical SHA-256 hash of the request fields for replay comparison.

Both timestamp fields are decimal ASCII strings representing Unix milliseconds. They shall not be JSON numbers. The application and worker shall validate with decimal-string checks and 53-bit-safe or arbitrary-precision integer parsing. The protocol shall reject signs, whitespace, decimal points, exponent notation, leading zeroes, non-ASCII digits, and values outside the deployment clock-skew window.

The deadline shall be checked by both the application and worker. It shall be at least `createdAtUnixMs` and no more than 22 seconds after it. A request older than 5 minutes or with a deadline already elapsed is expired.

The canonical request hash shall use JSON Canonicalization Scheme (RFC 8785) after these precise transformations:

1. Decode and validate the JSON payload with duplicate-key rejection.
2. Required fields are `protocolVersion`, `operationId`, `requestId`, `allowedOperation`, `targetUrl`, `deadlineUnixMs`, `createdAtUnixMs`, and `correlationId`.
3. Missing fields and JSON `null` are different: a missing required field is rejected, and a present `null` is rejected for every required field.
4. Optional fields are included only if present; `requestHash` is excluded entirely to prevent a circular hash.
5. URL canonicalization is separate from protocol string normalization. Protocol strings are NFC-normalized before JCS. URLs shall be parsed and serialized using WHATWG URL semantics, without NFC-normalizing the entire URL. Scheme and host are normalized by the URL parser, credentials and fragments are rejected, default ports are removed, IDNA is handled by the approved runtime parser, and explicit non-default ports are retained. Dot-segment and query semantics are not rewritten outside URL parser serialization.
6. `protocolVersion`, `operationId`, `requestId`, `allowedOperation`, `targetUrl`, `correlationId`, `deadlineUnixMs`, and `createdAtUnixMs` are strings.
7. Timestamp strings remain strings during canonicalization; they are never converted to JSON numbers.
8. Property names and values shall then follow RFC 8785 ordering and number serialization.
9. `SHA-256` shall be computed over the canonical UTF-8 bytes, and the hash shall be represented in the JSON payload as 64 lowercase hexadecimal characters.

The outer 16-byte request ID, JSON `requestId`, and hash input `requestId` shall be the same value.

The operation identifier and request ID shall be unique within the worker's retention window. Request IDs shall be copied into the response and controlled logs.

The target URL shall be independently revalidated by the worker even if it originated from the approved application process.

## 6.5 Deadline and concurrency limits

The maximum end-to-end duration is 22 seconds:

- Queue wait: 2 seconds maximum.
- Browser startup and context creation: 3 seconds maximum.
- Navigation: 8 seconds maximum aggregate, with 3 seconds per upstream connection establishment and 5 seconds per upstream response, neither restarting independently on shared operation work.
- Proxy and relay activity budget: 8 seconds aggregate.
- Rendered HTML extraction: 1 second maximum.
- Worker output validation: 1 second maximum.
- Worker cleanup and context termination: 4 seconds maximum.
- IPC response serialization and delivery: included in the cleanup/delivery phase.
- Application validation and persistence: 2 seconds after worker delivery.
- End-to-end fallback stage: 22 seconds maximum.

The application owns and starts the overall deadline. At admission it computes remaining time from a monotonic clock and converts the incoming absolute `deadlineUnixMs` into a monotonic deadline once. Wall-clock changes shall not alter remaining time. Every phase receives an absolute remaining-time budget; no nested timeout may restart or extend a parent budget.

Queue admission has 2 seconds and is owned by the application/worker queue. Browser startup has 3 seconds and is owned by the supervisor/browser worker. Navigation/network has 8 seconds and is owned by the worker; the relay/proxy shall enforce subbudgets inside it. Extraction has 1 second, worker validation 1 second, and cleanup 4 seconds. IPC delivery has 1 second and ends no later than 20 seconds. Application validation/persistence owns the final 2 seconds.

The worker delivery total shall not exceed 20 seconds. Cleanup receives the full 4-second budget even after navigation or extraction failure; cleanup expiry shall trigger quarantine or forced termination rather than silently returning success. A 22-second application timer shall terminate persistence handling if validation exceeds 2 seconds.

The queue owns the first 2 seconds. The worker owns startup, navigation, extraction, worker validation, cleanup, and final worker response. The relay and proxy own upstream connection and tunnel deadlines, but cannot extend the worker deadline. The application owns only application-side validation and persistence after worker response delivery.

The deadline hierarchy is:

```text
0-2 s     bounded queue
2-5 s     browser startup and context
5-13 s    navigation and proxy requests
13-14 s   extraction
14-15 s   worker-side result validation
15-19 s   cleanup and browser-context termination
19-20 s   final response serialization and IPC delivery
20-22 s   application-side validation and persistence
```

Socket read and write calls shall have deadlines derived from the remaining operation deadline and shall never extend it.
- Maximum active browser contexts per worker: 2.
- Maximum active operations per worker: 2.
- Maximum queued operations: 8.
- Queue saturation shall return a controlled busy response.

The exact values require load and timeout testing before authorization. A request shall not begin if the worker cannot guarantee the navigation and cleanup deadlines.

When proxy or browser infrastructure is unavailable, the worker shall reject immediately and return a controlled infrastructure-unavailable error rather than attempting direct networking.

## 6.6 Replay and duplicate requests

The authoritative replay lookup key is `(authorized peer UID, requestId)`. `operationId` and `requestHash` are stored record fields, not primary lookup keys.

The record shall include operation ID, request hash, status, cached response when completed, expiration time, and generation context. An OS memory limit shall bound replay-cache and worker memory; 4096 entries and 64 MiB are policy defaults, not substitutes for an OS memory limit.

| Case | Behavior |
|---|---|
| Same peer, same request ID, same operation, same hash, request executing | Return `DUPLICATE_PENDING`; attach no second context |
| Same peer, same request ID, same operation, same hash, request completed | Return the bounded cached terminal result |
| Same peer, same request ID, same operation, different hash | `REQUEST_ID_CONFLICT` |
| Same peer, same request ID, different operation | `REQUEST_ID_CONFLICT` |
| Unauthorized peer UID | Reject without lookup or execution |
| Request ID never seen, expired creation or deadline | Return `REQUEST_EXPIRED` or `INVALID_DEADLINE`; do not create an entry |
| Duplicate request after terminal retention expiry | Return `REQUEST_EXPIRED`; do not execute the old request |
| Duplicate after worker restart | Return `WORKER_RESTARTED`; do not replay a result or attach to an old context |

Entries shall retain only the canonical hash, small controlled status, creation/deadline timestamps, and a terminal response of at most 2 MiB. The cache shall have:

- 4096-entry maximum.
- 64 MiB aggregate replay-cache memory maximum.
- 2 MiB maximum serialized terminal result per entry.
- 5-minute maximum creation-based retention.

Expired entries shall be removed in oldest-entry order. No pending or unexpired completed entry shall be silently evicted. If entry count or aggregate memory is full after expired cleanup, a new request shall receive `DEDUPLICATION_TABLE_FULL` and shall not execute. Cache health and rejected full-table requests shall be observable.

### 6.7 Worker generation and restart

The worker shall generate a cryptographically random `workerGenerationId` at every process startup.

The worker publishes the generation ID during the authenticated socket connection handshake. Requests issued against a generation shall include that generation ID. If it differs from the current generation, the worker shall reject with `WORKER_RESTARTED`.

The worker shall not claim that an in-memory replay cache survives restart. Replay records are not durable across worker restart. A caller's next attempt shall use a new request ID and request hash.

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

The browser worker shall communicate with the dedicated relay over an authorized Unix socket or approved namespace-local IPC. It shall not provide Chromium with unrestricted network access or proxy credentials.

Each Chromium context shall have a dedicated context network namespace and shall have only the namespace route to its approved relay endpoint. The remote proxy endpoint shall remain outside Chromium namespace reachability except through the relay route. The browser shall not be able to reach the proxy host's arbitrary services.

# 8. Network Namespace Topology

The implementation shall use one dedicated network namespace per Chromium context. The browser worker shall remain outside Chromium context namespaces but may have a control namespace. The dedicated relay shall run in a separate relay namespace/process boundary. No browser context namespace is shared with SIDE application services or MongoDB.

The relay is a separate `side-relay` process with no Chromium child relationship and no browser page socket. It holds relay credentials and per-context ephemeral proxy identities. Chromium never receives, reads, or can query those credentials.

## 8.1 Default topology

The preferred starting topology is:

```text
SIDE Application Namespace
  side-app -> Unix socket -> side-browser

Browser Worker Control Namespace
  side-browser: Playwright controller

Per-Context Chromium Namespace
  side-chromium: Chromium process tree
  Default route -> context veth
        |
Context Veth Pair
        |
Relay Namespace
  side-relay: dedicated authenticated relay process
        |
Approved Remote Policy Proxy
        |
Policy-Enforcing Public Egress
```

The v1.6 context-boundary design requires one network namespace per browser context. A shared browser namespace is not sufficient for reliable per-context relay authentication.

| Process | UID/GID | Allowed network actions | Enforced by |
|---|---|---|---|
| Browser worker/controller | `side-browser` | Unix socket to application; approved namespace-local relay IPC | Dedicated namespace or cgroup firewall, Unix peer credentials |
| Chromium process tree | `side-chromium` or a deployment-approved Chromium UID; separate from relay and worker | Connect only to the approved relay endpoint in the host or relay namespace | Context-specific network namespace, dedicated veth or service endpoint, cgroup/firewall policy |
| Dedicated relay | `side-relay` | Accept context-bound relay connections and connect only to approved remote proxy | Separate UID/GID, dedicated cgroup, namespace firewall, Linux capabilities removed |

## 8.1.1 Operation network identity

Each operation receives a unique veth, source IP, relay endpoint, firewall rule set and operation-to-network-identity mapping. Source IP binding is an enforced routing/network property registered by the supervisor, not browser-supplied data.

The relay authenticates the network identity and looks up the registered operation mapping. It selects the corresponding operation credential only after namespace/source identity and firewall provenance are verified. Anti-spoofing prevents a Chromium process or unrelated local process from using another operation's source identity.

Complete identity path:

```text
Chromium process
  -> operation network namespace
  -> operation veth and source IP
  -> operation relay endpoint
  -> supervisor-registered operation mapping
  -> operation proxy credential
  -> authenticated remote proxy
```

BrowserContext IDs, JavaScript headers and Playwright interception are not proof of network identity.

A context-specific namespace and veth pair shall isolate each Chromium process tree. The worker and relay shall remain outside Chromium's context namespace. The relay shall receive the context ID and context credential over Unix IPC after the context namespace and process credentials are created.

Ordinary TCP does not expose a peer UID/GID/PID/cgroup to an application. Therefore loopback binding or TCP source address alone shall not be treated as Chromium authentication. The selected enforceable binding is:

1. Context-specific network namespace.
2. Context-specific egress route and relay endpoint.
3. Context credential issued only after the worker verifies namespace and process identity.
4. Relay verifies source via the context namespace/eBPF/cgroup mechanism.
5. Remote proxy verifies the context credential and relay identity.

If cgroup-aware eBPF or a namespace owner check cannot be supported and verified, the context-specific namespace plus relay endpoint binding is the minimum design. A shared namespace remains unsupported for per-context authentication.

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
- Chromium shall allow TCP only to the context-specific approved relay endpoint in the relay namespace.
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
| Chromium -> context-specific relay endpoint | Context route TCP | HTTP proxy protocol | Browser HTTP/HTTPS egress |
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

The browser worker shall not receive or configure upstream proxy credentials. A dedicated `side-relay` process shall connect to the remote policy proxy using mutual TLS.

- The relay shall receive the relay-only mTLS private key from an approved service credential store.
- The relay shall run as dedicated UID/GID `side-relay` in a separate systemd service and dedicated cgroup.
- The relay shall have no Chromium child relationship and shall not share Chromium or browser-worker credentials or profile directories.
- Chromium shall receive only a context-specific proxy endpoint address. It shall receive no username, password, relay private key, remote proxy identity, or context credential.
- The relay shall verify the remote proxy by pinned CA chain and approved server certificate identity.
- The relay shall authenticate as a deployment-unique relay identity for worker-wide quota enforcement.
- For every browser context, the relay shall create a short-lived ephemeral proxy client identity or signed context credential. Its private key and certificate shall exist only in `side-relay` memory; Chromium shall not receive them.
- The remote proxy shall use the relay identity plus context credential to enforce worker and per-context quotas.
- Authentication failure, certificate failure, relay credential failure, or missing context identity shall fail closed.
- The operation credential is cryptographically random with at least 256 bits of entropy.
- It is valid for one operation, lifetime 30 seconds, and may be used for multiple approved upstream connections in that operation.
- It is associated with the authenticated relay identity and operation/network mapping.
- It is never exposed to Chromium, page content or ordinary logs.
- It shall support expiry and revocation and is revoked at success, failure, timeout, cleanup or replay conflict.

Before Chromium starts, the worker shall create a dedicated context network namespace and request a context credential and relay route from `side-relay` over an authorized Unix socket. The relay shall issue a binding containing context ID, namespace/cgroup/process identity, credential lifetime, and relay identity.

Ordinary TCP source information does not reveal peer UID, PID, GID, or cgroup identity. The relay shall therefore require context isolation by namespace, cgroup-aware firewall/eBPF, or an equivalent verified mechanism. A shared namespace plus TCP loopback listener alone is not an accepted context-authentication mechanism.

Chromium shall receive only the context-specific proxy endpoint and no proxy credentials. The relay endpoint shall accept only:

- Plain HTTP absolute-form requests.
- HTTPS `CONNECT authority:port`.
- No credentials in authority or proxy headers.
- No WebSocket upgrade, tunnel upgrade, FTP, custom schemes, or proxy-protocol extension.

The relay shall require context activation over worker-to-relay IPC. Chromium shall not receive the activation credential. It shall close the context route immediately on cleanup or credential expiry and shall not reuse it for another context.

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

The initial maximum CNAME chain length is 8. CNAME loops, excessive chains and answers containing prohibited special-purpose ranges shall be rejected. DNSSEC may improve resolver authenticity but does not replace address-range validation or connection pinning.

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

Selected initial limits require testing:

- Total navigation deadline: 8 seconds of aggregate network/navigation time.
- Per-upstream connection establishment timeout: 3 seconds.
- Per-upstream response timeout: 5 seconds.
- Maximum aggregate proxy activity: 8 seconds per context; individual requests share this same budget and cannot create independent 8-second timers.
- Maximum upstream TCP connection lifetime: 30 seconds or the remaining operation deadline, whichever is shorter.
- Maximum overall context duration: 22 seconds.
- Maximum concurrent upstream TCP connections per context: deployment-approved and initially 20.
- Maximum aggregate upstream response-body bytes per context: 10 MiB.
- Maximum serialized browser result: 2 MiB.
- Maximum browser-observed plain HTTP request/subresource count: 50, defense-in-depth only.
- Maximum CONNECT tunnel count: 50, enforced at relay/proxy.
 - Relay payload: 10 MiB in both directions per operation.
 - Decoded response content: 20 MiB per operation.
 - Temporary storage: 64 MiB per operation.
 - Worker-wide temporary storage: 256 MiB.
 - Maximum serialized worker response: 2 MiB.
 - Replay retention: 5 minutes.
 - Replay entries: 4,096.
 - Replay accounting budget: 64 MiB, including metadata and index overhead.

The navigation deadline shall be enforced from context navigation start. It shall not restart after redirects or subresource starts. A failed, aborted, or redirected request consumes the aggregate navigation budget and is counted by the browser where observable. Proxy and relay shall reject operations that attempt to extend beyond the shared 8-second network budget or 22-second overall deadline.

The proxy shall return controlled errors and terminate unauthorized or resource-exhausted context credentials.

### 9.10 Network and response byte accounting

The following categories are distinct:

| Category | Definition |
|---|---|
| Relay payload bytes | Bytes forwarded through the operation relay in both directions |
| Network wire bytes | Measured network traffic including applicable protocol overhead |
| Encoded response bytes | Observable compressed or otherwise encoded HTTP content |
| Decoded response bytes | Decompressed response content |
| Request/result bytes | Serialized Unix socket request and response frames |

The relay payload budget of 10 MiB is the enforceable network-transfer boundary. The 20 MiB decoded response budget is an additional browser-result control. The 2 MiB serialized worker response is an IPC frame limit. Loopback, relay payload and upstream wire bytes shall not be conflated.

Ordinary HTTPS CONNECT cannot reveal individual encrypted page requests. Therefore the proxy shall not claim to enforce individual HTTPS request counts. Browser-observed count is defense-in-depth, while the proxy enforces tunnels, upstream connections, wire/response bytes and destination policy.

# 10. Supervisor and Privileged Launcher

The Browser Supervisor/Launcher is a dedicated narrowly scoped privileged system service. It is the only component authorized to create browser network namespaces, veth interfaces, cgroups, and Chromium process trees.

The Node.js browser worker is unprivileged and shall not receive general `CAP_SYS_ADMIN` or unrestricted root access.

The supervisor is responsible for:

- Operation policy and request validation.
- Creating a dedicated Linux network namespace.
- Creating the operation veth pair and assigning the unique source IP.
- Creating the operation cgroup and ensuring Chromium enters it before executing untrusted page content.
- Launching Chromium after namespace and cgroup placement.
- Dropping Chromium's unnecessary privileges.
- Establishing private worker/supervisor and worker/relay control IPC.
- Mapping operation identity to network identity and relay endpoint.
- Revoking operation credentials and terminating process trees.
- Namespace, veth, cgroup, temporary-directory and credential cleanup.
- Orphan detection, quarantine and controlled restart.

The launch sequence is mandatory:

1. Validate the operation and precomputed policy.
2. Reserve operation ID and network identity.
3. Create namespace and veth.
4. Apply firewall, source-address and anti-spoofing rules.
5. Create cgroup v2 and assign resource limits.
6. Create Chromium process in the namespace and cgroup before any browser content executes.
7. Drop nonessential privileges and capabilities.
8. Start Playwright and exactly one isolated `BrowserContext`.
9. Register the context with the relay mapping.
10. Enforce the already-started 22-second operation deadline; launch work consumes startup time and shall not restart or create a second deadline.

Moving an already executing browser process into the namespace or cgroup after it begins untrusted execution is prohibited. The implementation mechanism remains deployment-dependent and requires independent verification.

The supervisor and relay are separate processes and security boundaries. A successful launch does not prove that privilege drop or namespace placement was effective.

# 11. Chromium and Browser Policy

## 11.0 Process-level Chromium isolation

Each discovery operation shall receive exactly:

- One Chromium process tree.
- One dedicated Linux network namespace.
- One dedicated cgroup v2 hierarchy.
- Exactly one Playwright `BrowserContext`.
- One isolated temporary browser profile.
- One operation network source identity.
- One operation relay endpoint.
- One operation-specific proxy credential.

Chromium process trees shall never be reused across operations. Persistent profiles and browser-process reuse are prohibited.

Playwright `BrowserContext` is an application-level isolation mechanism only and does not establish OS process, namespace, or network isolation. It shall not replace the process tree, namespace, cgroup, and relay credential boundaries.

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
- Same-origin redirects remain subject to HTTPS upgrade and top-level redirect limits.
- HTTP-to-HTTP top-level redirects are permitted only under the same-origin/public policy and shall not be rewritten to bypass proxy validation.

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

Operation resource policy:

- Article metadata and URL discovery: cross-origin subresources and navigation require explicit fixture allowlists.
- RSS/Atom discovery: browser fallback prohibited; HTTP parsing remains the only discovery mechanism.
- Sitemap discovery: browser fallback and cross-origin browser navigation prohibited.
- Approved external discovery resources: they may be retrieved only when an operation allowlist names the exact origins and resource roles. Such permission does not authorize top-level cross-origin navigation.

Request interception is not a substitute for OS-level egress control or proxy enforcement.

# 11. Browser Fallback Eligibility

## 11.1 Eligibility classes

Browser fallback is initially eligible only after a successful HTTP/1.1 or HTTP/2 response is received and parsed:

1. `safeHttpGet` completes with a successful 2xx status.
2. The final content type is `text/html` or `application/xhtml+xml`.
3. The response is within the existing size limit and passes existing encoding and HTML parsing rules.
4. The discovery operation has an operation-specific extraction result.
5. The operation qualifies for browser enrichment under exact rules below.
6. The HTML passes a versioned operation-specific app-shell fixture.
7. Browser infrastructure, worker health, relay, proxy, namespace, sandbox, and deadline checks pass startup validation.

Fallback eligibility by operation:

| HTTP result | Fallback rule |
|---|---|
| Valid HTML with sufficient approved metadata or discovery candidates | No fallback |
| Valid HTML with incomplete metadata | Website metadata fallback may run only if at least one approved field is missing or invalid and at least one existing HTTP field is usable |
| Valid HTML with no usable discovery candidates | Article URL fallback may run only if the app-shell fixture is positive |
| Valid HTML app shell with no usable metadata | Metadata fallback may run if the app-shell fixture is positive and the operation's field contract authorizes browser extraction |
| Valid HTML no app shell and no useful result | No fallback; valid empty or extraction failure remains a normal operation outcome |
| 4xx or 5xx | No fallback |
| Transport, DNS, TLS, SSRF, redirect, timeout, response-size or unsupported-content failure | No fallback |

A browser fallback shall never be inferred from an empty body alone, absence of a title, a framework marker alone, or HTTP parser failure. HTTP metadata is usable only if it passes that operation's existing field validation. An article URL candidate is usable only if it passes existing URL normalization and candidate rules.

## 11.2 App-shell indicators

App-shell eligibility shall be deterministic and operation-specific. Each browser-enabled operation shall define a fixture contract containing:

- Fixture contract format version and fixture-set hash.
- Exact operation ID and fallback capability version.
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

Required fixture sets:

- Positive app-shell fixture.
- Negative server-rendered fixture.
- Valid empty HTML fixture.
- Generic blank fixture.
- 404 fixture.
- CAPTCHA fixture.
- Login fixture.
- Consent fixture.
- Maintenance fixture.
- Generic error fixture.
- Mixed framework/incorrect-content fixture.
- Missing framework-marker fixture.

Each fixture result and exact contract hash shall be included in implementation verification evidence. A fixture set may be enabled only for its signed operation and contract version.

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
- Same-origin HTTP/HTTPS top-level redirects.

The initial policy shall reject:

- Public to private, loopback, link-local, multicast, reserved, or metadata destination.
- Redirect to unsupported schemes or ports.
- Redirect to credentials-bearing URLs.
- Redirect to browser-local or privileged schemes.
- More than 5 redirects.
- Origin-policy violations unless the approved operation explicitly allows cross-origin discovery resources.

The origin policy shall default to no cross-origin navigation. Subresources may be controlled separately if the operation requires them.

An approved cross-origin navigation shall require an explicit allowlist and documented discovery purpose. It shall not automatically allow arbitrary origins.

Cross-origin policy matrix:

| Request class | Baseline | Independent enforcement |
|---|---|---|
| Top-level navigation redirect | Same-origin and HTTP-to-HTTPS public public only; cross-origin only by approved allowlist | Worker and proxy/relay validate every hop |
| Subresource | Same-origin only; cross-origin only by fixture allowlist | Browser interception plus proxy destination validation |
| Iframe | Denied | Worker allowlist and OS/proxy destination validation |
| Popup | Denied | Worker popup policy and OS/proxy destination validation |
| RSS/feed | Browser prohibited | HTTP-only parser |
| Sitemap | Browser prohibited | HTTP/XML-only parser |

At every redirect hop the proxy or relay shall revalidate scheme, port, hostname, DNS/CNAME answers, public address policy, and actual upstream socket. Browser interception may stop a request earlier but never substitutes for proxy enforcement.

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
- Maximum browser-observed document/resource requests: 50 per operation as browser best-effort defense-in-depth.
- Maximum upstream response-body bytes: 10 MiB per operation as the hard proxy/relay accounting boundary.

Network accounting shall use this table:

| Limit | Observation point | Enforcement class | Scope | Includes redirects/subresources/failures |
|---|---|---|---|---|
| Browser-observed request count | Playwright/Chromium intercept | Best-effort defense-in-depth | Per context | Includes observed starts, redirects and subresources where Chromium reports them; failed starts where observed |
| Plain HTTP proxy request count | Relay | Hard relay limit | Per context | Includes relay-observed absolute-form requests and redirect fetches |
| CONNECT tunnel count | Relay and remote proxy | Hard destination/network limit | Per context | Includes every new CONNECT line and tunnel attempt |
| Upstream TCP connection count | Remote proxy | Hard | Per context | Includes successful and failed connection attempts |
| Concurrent upstream TCP connections | Remote proxy | Hard | Per context | Active upstream sockets only |
| Upstream response-body bytes | Remote proxy | Hard | Per context | Counts upstream bytes once; response body and redirect response bodies are included; failed requests count bytes received |
| Loopback relay bytes | Relay | Relay resource limit | Per context | Counts separate loopback transport cost and is not double-counted as upstream bytes |
| Serialized browser result | Worker | Hard output IPC limit | Per operation | HTML/output only; excludes proxy and browser transport bytes |

A request count observed by Chromium or the relay is not evidence that a proxy inspected encrypted HTTPS page requests. Ordinary CONNECT cannot observe encrypted HTTP request count. Redirect HTTPS origins appear as new CONNECT tunnels and are counted as tunnels, not as individual encrypted HTTP requests.

Loopback relay bytes and upstream bytes are distinct accounting categories. The remote proxy's 10 MiB limit applies to upstream response-body bytes, while relay loopback transfer may have a separately approved bound. They shall not be reported as the same 10 MiB without clearly labeling their scope.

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

The browser worker, Chromium process trees, dedicated relay, and each helper shall use named separate cgroups or an equally isolated process-control mechanism.

Required boundaries:

| Process | Dedicated boundary | Protected resource |
|---|---|---|
| Browser worker/controller | `side-browser.slice` | CPU, memory, process/tasks, temporary storage, worker queue |
| Chromium parent and children | One context-specific Chromium cgroup per operation | CPU, memory, process/tasks, Chromium temporary storage |
| Dedicated relay | `side-relay.slice` | Relay CPU, memory, process/tasks, open connections, credential memory |
| Helper processes | Dedicated helper cgroup or deny execution | No meaningful helper without an inventory, limit, and threat review |

A browser cgroup limit does not cover relay resource use. Worker-wide limits shall aggregate measurements across each Chromium context, worker, and relay. The deployment shall enforce aggregate limits at the remote proxy and systemd/cgroup level.

Chromium and the worker shall not receive relay credential files, credential environment variables, relay private memory, or ptrace/scope access. The relay systemd unit shall set `NoNewPrivileges=yes`, `ProtectSystem=...`, `ProtectHome=yes`, `PrivateTmp=yes`, `PrivateDevices=yes`, and restrict `PTraceScope`; exact hardened values require target verification. Linux ptrace, proc inspection, debugger attachment, and core-dump policy shall prevent Chromium and side-browser from inspecting relay memory. Separate UIDs alone do not prove memory isolation.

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

## 13.5 Supervisor-owned lifecycle

The independent supervisor owns worker admission, systemd worker/socket lifecycle, Chromium process termination, cgroups, namespaces, veth, temporary directories, operation credentials and orphan reconciliation.

The worker shall not bind or unlink `/run/side/browser/worker.sock`. The systemd socket unit owns the listening descriptor and starts with `Accept=no`; the worker receives the descriptor. The directory is `root:side-browser-control` mode `0750`; the socket is `side-browser:side-browser-control` mode `0660`; `side-app` belongs to `side-browser-control`.

The supervisor reconciles stale namespaces, cgroups, process trees, temporary directories and credentials on startup and after a crash or host reboot. Worker `finally` cleanup is insufficient for forced termination. Supervisor crashes halt browser admission until reconciliation succeeds.

# 14. Outcome and Persistence Matrix

The browser fallback shall not change existing API envelopes or persistence rules.

| HTTP outcome | Browser outcome | Required SIDE behavior |
|---|---|---|
| Sufficient HTTP result | Not invoked | Preserve HTTP result and existing persistence semantics |
| Incomplete approved metadata | Positive app-shell and browser success | Merge only missing/invalid fields; preserve every usable HTTP field |
| Incomplete approved metadata | Positive app-shell and browser partial success | Preserve usable HTTP fields and persist browser-enriched fields only where the existing operation allows partial metadata |
| No usable article candidates but positive app-shell | Browser success | Merge browser candidate URLs with existing candidates using existing URL normalization/deduplication |
| No usable result but valid non-app-shell HTML | Not invoked | Preserve valid-empty or extraction-failure semantics; do not run browser |
| HTTP transport/DNS/TLS/SSRF/timeout/size/type/redirect failure | Not invoked | Preserve existing HTTP failure semantics; no browser fallback |
| Eligible app-shell but browser unavailable | Not invoked | Preserve HTTP result or valid-empty semantics; report infrastructure unavailable |
| Eligible app-shell but browser timeout/security rejection/resource limit | Not invoked | Preserve HTTP result or valid-empty semantics; report controlled browser diagnostic |
| Eligible app-shell but browser extraction failure | Not invoked | Preserve HTTP result or valid-empty semantics; no snapshot overwrite |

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

- Chromium receives only a context-specific relay endpoint and no upstream proxy credential.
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
| 1.5 | 2026-11-18 | Replaced unreliable TCP peer-authentication assumptions with per-context namespaces and enforced context binding; required a dedicated relay process and cgroup; selected systemd socket activation; corrected deadline ordering and timestamp/hash safety; bounded replay cache memory; resolved fallback, quota, and redirect semantics |
| 1.6 | 2026-11-18 | Consolidated authoritative operation-level Chromium isolation, privileged supervisor/launcher, source-IP relay identity, replay restart generation, 22-second deadlines, relay credential lifecycle, resource accounting, and crash recovery decisions |
| 1.7 | 2026-11-18 | Applied normative consistency corrections for deadline ownership, worker generation, context-to-relay identity, proxy credential binding, byte accounting, socket quarantine, service identities, deployment parameters, and final authorization status |
| 1.8 | 2026-11-18 | Consolidated Phase 0 repository evidence, documented application-admission deadline authority, preserved B1-B12 documentation traceability, and added independent review evidence and outstanding deployment assumptions |

# 22. Updated Architecture Decision Register

Status labels: **Previously Accepted**, **Retained**, **Corrected**, **Proposed**, **Unresolved**, and **Not Authorized**.

| Decision | Status |
|---|---|
| HTTP-first discovery | **Previously Accepted** |
| Preserve existing `safeHttpGet` | **Retained**; unchanged |
| Dedicated browser worker | **Retained** |
| Separate service identity | **Retained** |
| Unix-domain socket IPC | **Retained** |
| `SO_PEERCRED` authorization | Required design |
| Socket directory `/run/side/browser/`, group `side-app` | Selected baseline |
| Proxy relay | Required separate `side-relay` mTLS process |
| Per-context proxy identity | Required; credentials remain relay-only |
| Dedicated network namespace | Preferred isolation mechanism |
| One namespace per Chromium context | **Retained and strengthened** in v1.6 |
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
6. The exact systemd socket/service unit names and activation descriptor handoff remain unresolved; root-owned setup is not an accepted alternative.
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
19. The exact context namespace/cgroup/eBPF binding mechanism remains unresolved and must be independently verified.
20. The dedicated relay endpoint, credential format, and relay IPC protocol remain unresolved.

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

The historical B1–B12 identifiers are superseded and shall not be used for new review findings. Their equivalent concerns are represented by the canonical BSA-01–BSA-12 register in Section 28.

# 26. Verification Matrix

| Property | Required evidence |
|---|---|
| Browser context identity | Runtime test proving namespace/cgroup identity binding at the relay; accepted and rejected process identities |
| TCP isolation | Test from unrelated UID/namespace fails; no loopback/TCP identity claim is used as authentication |
| Relay process isolation | Service inventory, separate UID/GID, cgroup, systemd hardening, ptrace/proc restrictions, credential-access test |
| Secret isolation | Chromium and worker cannot open relay keys/configuration or inspect relay memory |
| Network isolation | Packet capture/firewall evidence for default-deny context egress and relay-only proxy route |
| Destination filtering | Public, loopback, private, link-local, reserved, metadata, and mixed-DNS test results |
| Redirect filtering | Positive and negative redirect fixtures at every hop, including HTTPS CONNECT destinations |
| Socket permissions | Ownership, mode, traversal, effective UID/GID, stale-socket, restart and activation tests |
| Replay protection | Peer/operation/request/hash matrix, cache capacity/byte tests, restart and full-cache tests |
| Protocol integrity | Duplicate-key rejection, frame boundaries, timestamp parsing, JCS/hash vectors and URL canonicalization vectors |
| Deadline budgets | Instrumented 22-second test covering queue, startup, navigation, extraction, validation, cleanup, delivery and persistence |
| Quotas | Relay/proxy evidence for plain HTTP, CONNECT, connection, byte and context limits; no encrypted HTTPS request-count claim |
| Fallback | Signed positive/negative app-shell fixture set and outcome/persistence tests |
| Failure handling | Cleanup quarantine, relay/proxy outage, worker restart, cache full and invalid deadline tests |

Evidence categories remain distinct:

- **Documented design:** architecture text and configuration inventory.
- **Implementation evidence:** source/build/package and unit hashes.
- **Runtime test evidence:** captured actual behavior.
- **Security verification evidence:** independent reviewer approval of test results and residual risk.

# 27. Implementation Readiness Assessment

**Documentation status:** v1.7 preserves valid v1.5 and v1.6 decisions and applies the authoritative consistency corrections in Section 33.

**Implementation status:** Not started.

**Verification status:** No runtime or production security control has been implemented or independently verified.

Remaining deployment parameters include numeric service identities, context namespace/cgroup implementation, proxy implementation and DNS policy, relay credential issuance, worker-wide quotas, and exact runtime versions.

**Final readiness:** NO-GO for implementation.

# 28. Stable Finding Resolution Register

Every identifier below is canonical and shall not be reused for another finding.

| ID | Finding and resolution | Design constraints | Verification requirement | Readiness |
|---|---|---|---|---|
| BSA-01 | Chromium process-level isolation: one process tree, namespace, cgroup and BrowserContext per operation | No process reuse or persistent profile | Two-operation separation, sandbox and namespace tests | Resolved at design level; verification pending |
| BSA-02 | Context-to-relay network identity: supervisor registers veth/source IP/relay/operation mapping | Browser ID and headers are not identity | Source spoofing and relay isolation tests | Resolved at design level; verification pending |
| BSA-03 | Replay lookup key `(peer UID, requestId)` with operation/hash conflict checks | No silent eviction of unexpired records | Replay matrix and cache capacity tests | Resolved at design level; verification pending |
| BSA-04 | 22-second monotonic deadline with exact phase budgets | Absolute deadline converted once; no wall-clock extension | Congestion, clock-change and phase tests | Resolved at design level; verification pending |
| BSA-05 | Supervisor and systemd socket lifecycle | Worker receives listener; supervisor owns recovery | Crash, reboot and stale-resource tests | Resolved at design level; verification pending |
| BSA-06 | Separate relay payload, wire, encoded, decoded and IPC accounting | Relay 10 MiB payload; decoded 20 MiB; response 2 MiB | Byte accounting and quota tests | Resolved at design level; verification pending |
| BSA-07 | Worker generation ID and restart replay recovery | New generation rejects old requests; no durable memory claim | Worker restart tests | Resolved at design level; verification pending |
| BSA-08 | Relay payload and network transfer accounting | 10 MiB relay payload is enforceable boundary | Relay transfer and bypass tests | Resolved at design level; verification pending |
| BSA-09 | Supervisor-controlled orphan, crash and quarantine recovery | No reliance solely on JavaScript finally | Forced termination and reboot tests | Resolved at design level; verification pending |
| BSA-10 | Privileged launch and privilege drop sequence | Supervisor only; namespace/cgroup before browser content | Launcher privilege and placement tests | Resolved at design level; verification pending |
| BSA-11 | mTLS relay identity and random one-operation proxy credential | 30-second lifetime; revoke on completion/failure | Credential misuse, expiry and revocation tests | Resolved at design level; verification pending |
| BSA-12 | Redirect and origin policy | Proxy validates every hop; no wildcard cross-origin allowlists | Redirect, downgrade and direct-network tests | Resolved at design level; verification pending |

# 29. Deployment Verification Register

Deployment facts shall not be invented or marked verified. The following values and properties require evidence:

| Item | Required verification |
|---|---|
| Linux kernel | Supported namespace, cgroup v2, eBPF/cgroup, veth and anti-spoofing features |
| systemd | Socket activation with `Accept=no`, descriptor delivery and restart behavior |
| cgroup v2 | Delegation, placement before browser content and aggregate limit behavior |
| Privileged launcher | Capability model, implementation, namespace/cgroup placement and privilege drop |
| Process placement | Chromium process tree, BrowserContext and supervisor placement |
| Firewall | Default-deny, source identities, veth routes and anti-spoofing |
| Relay mapping | Operation/network identity registration and lookup |
| Remote proxy | Product, deployment, tunnel behavior and quota enforcement |
| Proxy authentication | mTLS, credential issuance, expiry and revocation |
| DNS resolver | Resolver trust, CNAME handling, DNSSEC capability and address pinning |
| mTLS certificates | Issuance, storage, rotation and revocation |
| Chromium | Version, sandbox behavior and process-control channel |
| Playwright | Version and exactly-one-BrowserContext behavior |
| Resource enforcement | CPU, memory, storage and network limits |
| Recovery | Worker crash, supervisor crash, forced termination and host reboot |

# 30. Independent Security Verification Plan

The verification plan shall cover:

1. Process-level Chromium isolation.
2. Two simultaneous operations.
3. Namespace and veth isolation.
4. Source identity spoofing.
5. Relay endpoint isolation.
6. Proxy credential cross-operation misuse.
7. DNS rebinding and mixed public/private answers.
8. CNAME loops and prohibited destinations.
9. Redirect and origin policy.
10. Direct network access attempts.
11. Chromium sandbox enforcement.
12. Replay conflicts and duplicates.
13. Worker restart and stale generation IDs.
14. Deadline enforcement under congestion.
15. Wall-clock changes.
16. Worker forced termination.
17. Supervisor crash and machine reboot.
18. Orphan process/resource cleanup.
19. Resource exhaustion.
20. Relay, wire, decoded and IPC byte accounting.
21. HTTP-first fallback eligibility.
22. Fixture approval and rollback.
23. Attempted bypass of browser interception and direct prohibited destinations.

Each result shall include configuration inspection, test setup, expected behavior, actual behavior, timestamps, logs and independent review findings. No test or review is deemed passed by this document.

# 31. Final Status

| Item | Status |
|---|---|
| v1.5 | Reviewed — Corrections Required |
| v1.6 specification | Superseded by v1.7 |
| v1.7 specification | Superseded by v1.8 |
| v1.8 specification | Draft — Pending Review — Not Authorized for Implementation |
| Architecture decisions | Selected at design level |
| BSA-01 to BSA-12 | Resolved at design level; verification pending |
| Architecture approval | Not granted |
| Implementation readiness | NO-GO |
| Implementation authorization | Not granted |
| Chromium/Playwright installation | Not authorized |
| Proxy deployment | Not authorized |
| Firewall changes | Not authorized |
| Namespace implementation | Not authorized |
| cgroup implementation | Not authorized |
| Browser discovery | Disabled |
| Runtime security verification | Not performed |
| Independent security review | Required |

Implementation authorization may be considered only after independent review and required runtime evidence. No implementation action follows from this specification.

# 39. Final v1.8 Verdict

**Documentation revision status:** Pending review

**Phase 0 repository inspection:** Completed

**B1-B12 documentation resolution:** Preserved, subject to traceability review

**Browser implementation:** Not present

**Runtime security verification:** Not performed

**Independent security review:** Pending

**Implementation authorization:** Not granted

**Final verdict: CONDITIONAL GO for documentation review preparation; NO-GO for implementation.**

# 33. v1.8 Normative Consistency Corrections

This section is authoritative. If an earlier paragraph conflicts with this section, this section controls. These corrections clarify the design; they do not constitute implementation evidence, deployment approval, or authorization.

## 33.1 Deadline ownership and launch timing

The 22-second monotonic end-to-end deadline starts at application admission, before queue wait. It shall never be restarted by the worker, supervisor, relay, proxy, Chromium launch, redirect, retry, or cleanup.

The authoritative phase schedule is:

| Phase | Budget | Owner |
|---|---|---|
| Queue | 0-2 seconds | Application/worker queue |
| Supervisor, BrowserContext and Chromium startup | 2-5 seconds | Supervisor/browser worker |
| Navigation/network | 5-13 seconds | Worker, relay and remote proxy |
| Extraction | 13-14 seconds | Worker |
| Worker validation | 14-15 seconds | Worker |
| Cleanup | 15-19 seconds | Supervisor/worker |
| IPC delivery | 19-20 seconds | Worker |
| Application validation/persistence | 20-22 seconds | Main application |

Every component receives a derived remaining budget. Launch work does not create a separate deadline. If launch work cannot fit the remaining startup budget, the operation fails closed.

## 33.2 Worker generation handshake

The worker generation is exchanged in an authenticated Unix-socket connection handshake. Immediately after accepting and authorizing a connection, the worker sends the current cryptographically random `workerGenerationId`. The application includes that value in every request on the connection and in canonical request hashing.

A mismatch is rejected as `WORKER_RESTARTED` before replay lookup. After reconnecting to a new generation, the application creates a new request ID for a retry. In-memory replay entries are not durable across worker restart.

## 33.3 Authoritative context-to-relay identity

The selected identity chain is:

```text
one operation
  -> one Chromium process tree
  -> one network namespace
  -> one veth pair
  -> one exclusive source IP
  -> one relay endpoint registration
  -> one operation credential
```

Host-side anti-spoofing rules bind the source IP to the ingress veth. The relay verifies the observed source IP against the supervisor's active registration and rejects missing, expired, duplicated, or mismatched registrations.

A source IP without exclusive veth enforcement and registration lookup is not authentication. BrowserContext IDs, headers, JavaScript, TCP peer assumptions, or Playwright interception are not proof of identity.

Where a deployment cannot enforce per-operation namespace/veth/source-IP isolation and an active supervisor registration, browser egress remains NO-GO.

## 33.4 Proxy credential contract

The remote proxy authenticates `side-relay` with mutual TLS. Separately, an approved issuer creates one opaque cryptographically random operation token of at least 256 bits.

The relay stores and presents the token as an operation proxy authorization credential inside the mutual-TLS-protected connection. The remote proxy binds the token server-side to:

- Relay identity.
- Operation ID.
- Registered source IP.
- Approved operation policy.
- Absolute expiry no later than 30 seconds after issuance.

The token may authorize multiple upstream connections belonging only to the operation. It is not sent to Chromium, website content, the SIDE application, or ordinary logs. Cross-operation token reuse and mismatched relay/source-IP reuse are rejected.

The proxy product and credential encoding are deployment selections, but the security contract, issuance, association, expiry, replay rejection and revocation behavior are normative.

The token is revoked after operation completion, failure, timeout, cleanup, or credential expiry.

## 33.5 Byte-accounting authority

The hard limits are independent:

| Counter | Limit | Authority |
|---|---|---|
| Relay payload | 10 MiB total in both directions per operation | Relay transport boundary |
| Upstream response body | 10 MiB aggregate per operation | Remote proxy, before decompression; includes redirect and subresource bodies |
| Decoded response content | 20 MiB aggregate per operation | Browser/relay/application control with a reliably measurable implementation |
| Serialized worker response | 2 MiB per IPC response frame | Worker |

Network wire bytes are observable separately and are not a hard limit unless the deployment defines a measurable enforcement point.

No metric is substituted for another. Relay payload, upstream response body, decompressed content, serialized IPC data and network overhead are counted under separate labels. Loopback transport, upstream wire traffic and protocol overhead shall not be double-counted as one 10 MiB limit.

Ordinary HTTPS CONNECT does not expose individual encrypted page requests to the relay or proxy. Individual HTTPS request counts remain browser-observed, best-effort controls unless TLS interception is separately designed and approved.

## 33.6 Socket ownership and quarantine

The systemd socket unit owns `/run/side/browser/worker.sock` and its listening descriptor. The worker may close its inherited descriptor during shutdown, but it shall not unlink or replace the systemd-owned listener.

Quarantine is supervisor-owned. On cleanup failure or supervisor-detected unrecovered state, the supervisor disables admission and stops the socket unit before stopping or restarting the worker service. It then:

- Terminates Chromium process trees.
- Revokes operation credentials.
- Closes relay operation endpoints.
- Reconciles namespaces, veth interfaces, cgroups and temporary directories.
- Verifies that all operation-specific resources are absent.

If recovery cannot be verified, browser admission remains disabled and the socket unit remains stopped. No automatic socket activation bypasses supervisor reconciliation.

## 33.7 Service identity and permissions

The deployment inventory shall define distinct identities for `side-app`, `side-browser`, `side-chromium`, and `side-relay`, plus the restricted `side-browser-control` group.

`side-app` is a member of `side-browser-control` only for access to the application-to-worker socket. Chromium and relay identities are not members.

Numeric IDs remain deployment-specific and shall be inventoried before installation. The baseline socket directory and socket ownership/modes remain:

| Path | Owner | Mode |
|---|---|---|
| `/run/side/browser/` | `root:side-browser-control` | `0750` |
| `/run/side/browser/worker.sock` | `side-browser:side-browser-control` | `0660` |

## 33.8 Replay cache and response accounting

The replay lookup key remains `(authorized peer UID, requestId)`. The record contains `operationId`, `requestHash`, status, completed cached response, and expiration time.

Replay cache limits remain:

- Retention: 5 minutes.
- Entries: 4,096.
- Aggregate accounting budget: 64 MiB, including record metadata and index overhead.
- Maximum completed response: 2 MiB.

Unexpired entries shall not be silently evicted. If capacity is exhausted, new requests are rejected until capacity becomes available.

## 33.9 Design decisions versus unresolved deployment parameters

Selected design requirements include operation-process isolation, one namespace/veth/source IP per operation, host anti-spoofing plus supervisor registration, worker-generation handshake, a 22-second monotonic deadline, relay mutual TLS plus an opaque operation token, distinct byte counters, supervisor-owned quarantine, HTTP-first fallback, and browser-disabled-by-default behavior.

Deployment and implementation selections remain unresolved and require verification, including:

- Remote proxy product.
- Trusted resolver and detailed DNS/CNAME policy.
- Concrete namespace/veth addresses and firewall rules.
- Numeric service IDs.
- Privileged launcher implementation.
- Chromium and Playwright versions and sandbox behavior.
- cgroup v2 implementation and OS memory limits.
- Exact relay endpoint and credential encoding.
- Independent approval and evidence collection.

## 33.10 Status and authorization

**v1.8 documentation:** Draft — Pending Review — Not Authorized for Implementation.

| Item | Status |
|---|---|
| Architecture approval | Not granted |
| BSA-01 through BSA-12 | Resolved at design level only where stated; runtime verification pending |
| Implementation readiness | NO-GO |
| Implementation authorization | Not granted |
| Playwright/Chromium installation | Not authorized |
| Proxy deployment or credential issuance | Not authorized |
| Firewall, namespace, veth, cgroup, systemd or host changes | Not authorized |
| Browser discovery | Disabled |
| Runtime security verification | Not performed |

A separate explicit authorization must identify the approved implementation scope and environment after independent review.

# 34. Phase 0 — Existing Repository Inspection Evidence

**Repository baseline:** `/home/santo/Projects/Running-project/source-info-discovery-engine`; branch `master`; commit `750a92f`.

**Runtime observed:** Node.js `v22.23.1`; npm `10.9.8`. The backend package is `source-info-discovery-engine@1.0.0`.

Repository evidence confirms:

- Express routes, controllers, discovery services, Mongoose persistence and an HTTP-first call path.
- `safeHttpGet` is implemented in [src/utils/safeHttpRequest.js](/home/santo/Projects/Running-project/source-info-discovery-engine/src/utils/safeHttpRequest.js:228).
- The existing unit suite passed 55 tests and failed 0 tests.
- MongoDB integration testing was not run.
- No backend Playwright or Chromium integration is declared.
- No browser worker, relay, remote proxy or privileged supervisor/launcher exists in repository code.
- No namespace, cgroup, veth, firewall or systemd deployment implementation exists in repository files.

Repository absence establishes only that the relevant implementation is not present in the inspected repository. It does not prove that such infrastructure is technically impossible.

No host-level browser, sandbox, relay, proxy, DNS, firewall, namespace or cgroup control was tested. Host-level enforcement is unverified.

## 34.1 CNAME security boundary

Application-side HTTP validation is distinct from browser egress proxy validation.

The existing `safeHttpGet` implementation validates resolved A/AAAA addresses and pins its Axios dispatch to a selected address. It does not implement CNAME-chain traversal or browser-proxy destination authority.

The browser egress proxy, when independently implemented, must validate the complete CNAME chain, reject loops and excessive chains, inspect every A/AAAA answer, reject prohibited destinations, and pin the actual upstream connection. `safeHttpGet` must remain unchanged in this revision.

## 34.2 Deadline correction

The overall 22-second deadline begins at application admission, before queue waiting. It covers launch, queue, Chromium startup, BrowserContext creation, navigation, redirects, extraction, validation, cleanup, IPC delivery and application response handling.

No component may restart or extend this deadline. The start of browser launch is not a reset point.

# 35. B1-B12 Documentation Traceability

The original B1-B12 identifiers remain stable. The following statuses distinguish specification work from implementation evidence:

- **Documentation resolved:** v1.5 addressed the finding.
- **Implementation unverified:** repository implementation evidence is absent or incomplete.
- **Runtime unverified:** target-environment behavior is not tested.
- **Independent review pending:** no independent approval has been recorded.

| Finding | v1.5 documentation resolution | v1.8 status | Implementation evidence | Runtime evidence |
|---|---|---|---|---|
| B1 | Unix socket lifecycle and peer authorization | Documentation resolved; implementation unverified | Absent | Unverified |
| B2 | Dedicated relay and process isolation | Documentation resolved; implementation unverified | Absent | Unverified |
| B3 | Relay resource and aggregate controls | Documentation resolved; implementation unverified | Absent | Unverified |
| B4 | Systemd-owned socket activation and restart | Documentation resolved; implementation unverified | Absent | Unverified |
| B5 | Linux peer credential semantics | Documentation resolved; implementation unverified | Absent | Unverified |
| B6 | Coherent deadline and cleanup order | Documentation resolved; implementation unverified | Absent | Unverified |
| B7 | Canonical hashing and timestamp safety | Documentation resolved; implementation unverified | Absent | Unverified |
| B8 | Replay lookup, conflicts and bounded cache | Documentation resolved; implementation unverified | Absent | Unverified |
| B9 | HTTP-first and app-shell fallback eligibility | Documentation resolved; implementation unverified | Absent | Unverified |
| B10 | Browser and proxy network accounting separation | Documentation resolved; implementation unverified | Absent | Unverified |
| B11 | Shared navigation/proxy deadline semantics | Documentation resolved; implementation unverified | Absent | Unverified |
| B12 | Redirect and cross-origin policies | Documentation resolved; implementation unverified | Absent | Unverified |

# 36. Outstanding Deployment Assumptions

| Assumption | Decision needed | Why it matters | Required evidence | Approval |
|---|---|---|---|---|
| Numeric identities and systemd units | Select IDs, users, groups and unit names | Socket and process authorization depend on exact identities | Deployment inventory and unit/configuration review | Architecture owner and independent reviewer |
| Context namespace/cgroup/eBPF binding | Select and implement the enforced identity mechanism | Prevents operation identity and relay misuse | Target-kernel tests and packet/process evidence | Linux security reviewer |
| Proxy implementation and DNS/CNAME | Select proxy product and resolver policy | Proxy is the final destination authority | DNS/CNAME/pinning and bypass test evidence | Security reviewer |
| Proxy certificate lifecycle | Define issuance, storage, rotation and revocation | Prevents stale or compromised identities | Certificate inventory and revocation test | Security and infrastructure owner |
| Relay credential and operation token | Define format, lifetime and association | Prevents cross-operation reuse | Issuance/reuse/expiry/revoke tests | Security reviewer |
| Worker and cross-worker quotas | Select aggregate limits | Prevents resource exhaustion | Measured quota and load evidence | Architecture owner |
| Runtime resource limits | Select cgroup and OS memory limits | Protects host and worker stability | Target-host measurements | Operations and security owner |
| Chromium/Playwright versions | Select supported versions | Sandbox and process-control behavior vary | Version, launch and sandbox evidence | Browser security reviewer |
| Independent production infrastructure | Identify approved deployment topology | Development evidence cannot prove production security | Deployment inventory and boundary tests | Production owner |
| Independent security approval | Assign reviewers and acceptance authority | Runtime claims require objective approval | Written review outcome | Independent reviewer |

# 37. Independent Review Evidence Matrix

| Evidence category | Current status | Required evidence |
|---|---|---|
| Architecture consistency | Pending v1.8 review | Consistent lifecycle and requirements |
| Repository implementation | Absent for browser path | Reviewed source/build evidence |
| Linux isolation | Unverified | Target-host namespace, veth, cgroup and anti-spoofing evidence |
| systemd lifecycle | Unverified | Unit/socket activation and restart evidence |
| Chromium sandbox | Unverified | Effective runtime sandbox evidence |
| Relay identity | Unverified | Network identity and peer/context enforcement evidence |
| Proxy destination security | Unverified | DNS/CNAME, redirect, pinning and bypass evidence |
| Resource quotas | Unverified | Measurement and enforcement evidence |
| Crash recovery | Unverified | Supervisor, worker, orphan and reboot evidence |
| Credential lifecycle | Unverified | Issuance, expiry, rotation and revocation evidence |
| Independent security review | Pending | Written independent review outcome |

# 38. Authorization Boundary

The current authorization is **documentation and review preparation only**.

Unauthorized:

- Installing Playwright or Chromium.
- Implementing browser discovery.
- Creating a browser worker.
- Creating a privileged supervisor or launcher.
- Implementing or deploying a relay.
- Deploying a remote proxy or issuing credentials.
- Modifying systemd, firewall, namespaces, veth devices, routes or cgroups.
- Performing live external security testing.
- Modifying `safeHttpGet`.
- Modifying existing application discovery services.

Future implementation requires separate explicit written authorization.
