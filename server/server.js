// server/server.js (ESM + Express 5 safe)
import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import helmet from "helmet";
import compression from "compression";
import morgan from "morgan";

import entriesRouter from "./routes/entries.js";
import { simpleAuth } from "./middleware/auth.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

// Security & perf
app.use(helmet());
app.use(compression());
app.use(morgan("tiny"));
app.use(express.json());

// API (protected by simple password if APP_PASSWORD is set)
app.use("/api", simpleAuth, entriesRouter);

// Static frontend
const webDir = path.join(__dirname, "..", "web");
app.use(express.static(webDir));

// ✅ Express 5 catch-all (exclude /api) — use a RegExp
app.get(/^\/(?!api).*$/, (_req, res) => {
  res.sendFile(path.join(webDir, "index.html"));
});

// (Alternatively: named splat works too)
// app.get("/:path(*)", (_req, res) => res.sendFile(path.join(webDir, "index.html")));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Hours Logger running on http://localhost:${PORT}`);
});
