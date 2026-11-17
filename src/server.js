
require("dotenv").config();

const http = require("http");
const mongoose = require("mongoose");

const app = require("./app");
const connectDatabase = require("./config/database");

const PORT = process.env.PORT || 5000;
const HOST = process.env.HOST || "127.0.0.1";

const server = http.createServer(app);

let isShuttingDown = false;

const startServer = async () => {
  try {
    await connectDatabase();

    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(PORT, HOST, resolve);
    });

    console.log(`Server is running on port ${PORT}`);
  } catch (error) {
    console.error("Server startup failed:", error);

    await mongoose.disconnect();

    process.exitCode = 1;
  }
};

const shutdownServer = async (signal) => {
  if (isShuttingDown) return;

  isShuttingDown = true;

  console.log(`${signal} received. Shutting down server...`);

  server.close(async (error) => {
    if (error) {
      console.error("Error closing HTTP server:", error);
      process.exitCode = 1;
    }

    try {
      await mongoose.disconnect();

      console.log("MongoDB disconnected successfully");
      console.log("Server shutdown completed");
    } catch (error) {
      console.error("Error disconnecting MongoDB:", error);
      process.exitCode = 1;
    }
  });
};

process.on("SIGINT", () => shutdownServer("SIGINT"));
process.on("SIGTERM", () => shutdownServer("SIGTERM"));

startServer();
