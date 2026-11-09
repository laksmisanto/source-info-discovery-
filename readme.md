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
