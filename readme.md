Source Info Discovery Engine
Root Folder inside
-------------------
folder
src
---------
file
.env, .gitignore, package-lock.json, package.json, readme.md
--------------
folder create complete
src/ config, controllers, middleware, models, routes, services, utils
-----------------
file complete
src/ app.js, server.js

app.js creates/configures the Express application.
server.js starts the Express server.

app.js
│
├── create Express application
├── configure application
└── export application

server.js
│
├── import application
├── determine startup configuration
└── start listening
--------------
how the request lifecycle work:

Terminal
   ↓
npm run dev
   ↓
package.json
   ↓
node --watch src/server.js
   ↓
Node.js starts
   ↓
server.js executes
   ↓
require("./app")
   ↓
app.js executes
   ↓
express()
   ↓
Express application created
   ↓
Routes configured
   ↓
module.exports = app
   ↓
server.js receives app
   ↓
app.listen(5000)
   ↓
HTTP server listening
then a browser request arrived
Browser
   ↓
GET /
   ↓
Node HTTP server
   ↓
Express
   ↓
Route matching
   ↓
app.get("/")
   ↓
(req, res)
   ↓
res.json()
   ↓
HTTP response
   ↓
Browser
---------------
npm install mongoose
config/ database.js
mongodb connection complete
const connectDatabase = async()=>{
  try{
    await mongoose.connect(process.env.MONGODB_URI);
  }catch(error){
    console.error("MongoDB error:", error);
    process.exit(1);
  }
}
----------------
Models Create start

Model/ source.model.js
create source attribute
name, slug, site, domain, language, country, type, status
---------------
controllers/sources.controller.js
create function getSource() for check data;
---------------
routes/source.route.js
create the basic route.

Article URL and pattern discovery
----------------------------------

`POST /api/sources/:id/discover-articles` discovers recent article URL
candidates for a source. Candidates are collected from same-source links on
the homepage, RSS/Atom feeds advertised by the homepage, and sitemap entries.
The discovered candidates are deduplicated and capped at 100.

The service attempts to validate at most 20 candidate pages per run. It asks
for HTML and sends `Range: bytes=0-262143`, with an Axios response-size limit
of 256 KiB. The server may ignore the Range header; the current implementation
does not check for a `206` response or validate `Content-Range`. An ignored
range can therefore still result in a response-size-limit error. This is a
known limitation, not a reason to bypass the shared safe HTTP request utility.

Outbound discovery requests use the shared safe HTTP utility, which validates
the URL and public DNS addresses, pins the connection to a validated address,
and revalidates redirects before following them.

Article classification limitations
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

The current acceptance rule is based on having a usable, non-future
publication date. A date may come from the candidate's feed or sitemap, or
from page metadata. Page metadata inspected includes Schema.org JSON-LD types
`Article`, `NewsArticle`, `BlogPosting`, and `Reportage`, publication dates,
Open Graph article publication time, and selected date metadata. These
Schema.org types are not required for acceptance; they help select metadata.
Canonical URLs are optional and same-source canonical URLs are preferred when
available.

Consequently, a dated candidate can qualify without successful page
validation, including when its page request fails or it is beyond the
20-request validation limit. Sitemap membership alone does not qualify an
undated candidate, but a sitemap publication date can. RSS and Atom entries
are candidate sources, not a stronger article-type guarantee. Video, gallery,
category, and other non-written pages may qualify if they have a usable date.
URL path segments are not used to decide whether a page is an article.

Candidate and result counts
~~~~~~~~~~~~~~~~~~~~~~~~~~~

The discovery response reports `candidateCount` in `discovery.results`; it is
the number of unique candidates collected, up to 100. At most 20 article-page
requests are attempted per run, but the response does not report that attempt
count. `discoveredCount` is the number of articles returned in `latest` (at
most five), not the total number accepted internally. `failedCount` counts
recorded error entries, which can include errors from different stages and does not
necessarily equal the number of failed candidates. Candidates can be skipped
without an error, for example when they lack a usable date, have a future
date, or duplicate an accepted URL. Candidates beyond the page-validation
request cap are not validated, but can still qualify using a candidate date.

The response `status` is `success`, `partial`, or `failed`. Partial results can
contain errors; page-validation errors do not necessarily prevent an article
from qualifying through a candidate-provided date. A failed discovery has
`results: null`; otherwise results include the latest articles, inferred URL
patterns, candidate count, discovery time, and whether a snapshot was
persisted.

Upstream HTTP failures are reported using specific codes when possible:
`UPSTREAM_FORBIDDEN` means the website denied the request, `UPSTREAM_NOT_FOUND`
means the requested resource was not found, `UPSTREAM_RATE_LIMITED` means the
site is throttling requests, and `UPSTREAM_SERVER_ERROR` means the site returned
a server error. Discovery does not bypass access restrictions; retry later for
rate limits or check the source site's access policy for forbidden responses.
