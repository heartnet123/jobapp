import express from "express";
import http from "http";
import { WebSocketServer, WebSocket } from "ws";
import path from "path";
import fs from "node:fs";
import { fileURLToPath } from "url";
import { getIdentity } from "../../cursor/identity.ts";
import { openPostgresDb } from "./postgresDb.ts";
import type { SqliteDb } from "./automation/sqliteDb.ts";

// ES Module dirname resolution
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env file manually into process.env if it exists.
// Existing process env always wins so test/dev scripts can override PORT safely.
for (const envPath of [
  path.resolve(__dirname, "../../.env"),
  path.resolve(process.cwd(), ".env"),
]) {
  try {
    if (fs.existsSync(envPath)) {
      const envContent = fs.readFileSync(envPath, "utf8");
      for (const line of envContent.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const index = trimmed.indexOf("=");
        if (index > 0) {
          const key = trimmed.slice(0, index).trim();
          let val = trimmed.slice(index + 1).trim();
          // Strip quotes if any
          if (
            (val.startsWith('"') && val.endsWith('"')) ||
            (val.startsWith("'") && val.endsWith("'"))
          ) {
            val = val.slice(1, -1);
          }
          if (process.env[key] === undefined) {
            process.env[key] = val;
          }
        }
      }
    }
  } catch (err) {
    console.warn("Failed to load .env file:", err);
  }
}
import { createApplicationsRouter } from "./routes/applicationsRouter.ts";
import {
  createAutomationRouter,
  registerCodexAuthCallback,
} from "./routes/automationRouter.ts";
import { extractTextFromPdf, parseResumeText } from "./resumeParser";
import {
  canStartGmailAutomation,
  ensureEmailAutomationTables,
  isAutomationPollingEnabled,
  runEmailAutomationScan,
} from "./automation/emailAutomationService";
import { validateNimEnvConfig } from "./automation/nimClassifier";

// Port and DB settings
const PORT = process.env.PORT || 3001;
function getDbPath(): string {
  return path.resolve(
    __dirname,
    process.env.NODE_ENV === "test"
      ? `../../jobs.test.${process.pid}.db`
      : process.env.JOBS_DB_PATH || "../../jobs.db",
  );
}

let DB_PATH = getDbPath();

const app = express();
const defaultJson = express.json();
const largeJson = express.json({ limit: process.env.JSON_BODY_LIMIT || "10mb" });
app.use((req, res, next) => {
  if (
    req.path === "/api/parse-resume" ||
    (req.path === "/api/profiles" && req.method === "POST") ||
    (req.path === "/api/import" && req.method === "POST")
  ) {
    return largeJson(req, res, next);
  }
  return defaultJson(req, res, next);
});

let db: SqliteDb;
let automationInterval: NodeJS.Timeout | undefined;

let writeQueue: Promise<unknown> = Promise.resolve();
function withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = writeQueue.then(fn, fn);
  writeQueue = next.then(
    () => {},
    () => {},
  );
  return next;
}

function oauthSuccessHtml(provider: string) {
  const safeProvider = provider.replace(/[<>&"']/g, "");
  return `
    <html>
      <body style="font-family: system-ui; padding: 2rem;">
        <h1>${safeProvider} connected</h1>
        <p>This tab will close automatically. If it stays open, return to Tracker.</p>
        <script>
          setTimeout(() => window.close(), 500);
        </script>
      </body>
    </html>
  `;
}

// Initialize database
function usesPostgres(): boolean {
  return (
    process.env.NODE_ENV !== "test" &&
    Boolean(process.env.DATABASE_URL?.trim())
  );
}

async function initDb(customDbPath?: string) {
  if (usesPostgres()) {
    db = openPostgresDb(process.env.DATABASE_URL!.trim());
    const schema = await fs.promises.readFile(
      path.resolve(__dirname, "../../migrations/001_init.sql"),
      "utf8",
    );
    await db.exec(schema);
    await ensureEmailAutomationTables(db);
    return;
  }

  if (process.env.CURSOR_APP_ID?.trim() && process.env.NODE_ENV !== "test") {
    throw new Error(
      "DATABASE_URL is not set: declare the database in cursor-app.json and publish again",
    );
  }

  if (customDbPath) {
    DB_PATH = customDbPath;
  } else {
    DB_PATH = getDbPath();
  }
  const { open } = await import("sqlite");
  const sqlite3 = (await import("sqlite3")).default;
  db = (await open({
    filename: DB_PATH,
    driver: sqlite3.Database,
  })) as SqliteDb;

  await db.exec(`
    CREATE TABLE IF NOT EXISTS applications (
      id TEXT PRIMARY KEY,
      company TEXT NOT NULL,
      role TEXT NOT NULL,
      stage TEXT NOT NULL,
      date TEXT NOT NULL,
      salary TEXT NOT NULL,
      location TEXT NOT NULL,
      workMode TEXT NOT NULL,
      url TEXT NOT NULL,
      notes TEXT NOT NULL,
      reminderDate TEXT,
      checklist TEXT NOT NULL, -- JSON string
      contacts TEXT NOT NULL,  -- JSON string
      history TEXT NOT NULL   -- JSON string
    );

    CREATE TABLE IF NOT EXISTS profiles (
      id TEXT PRIMARY KEY,
      fullName TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      title TEXT NOT NULL,
      bio TEXT NOT NULL,
      resumeText TEXT,
      resumeFileName TEXT,
      resumeFile TEXT,
      updatedAt TEXT NOT NULL
    );
  `);

  await ensureEmailAutomationTables(db);
}

let ready: Promise<void> | null = null;
export function ensureReady() {
  ready ??= (async () => {
    if (db) return;
    validateNimEnvConfig();
    await initDb();
  })().catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}

app.use(async (_req, res, next) => {
  try {
    await ensureReady();
    next();
  } catch (error) {
    console.error("Backend failed to initialize:", error);
    res.status(500).json({ error: "Backend failed to initialize" });
  }
});

app.use("/api", async (req, res, next) => {
  if (!process.env.CURSOR_APP_ID?.trim() || req.path === "/health") {
    return next();
  }
  const identity = await getIdentity(req);
  if (!identity.verified) {
    return res.status(401).json({ error: "Sign in to open this tracker" });
  }
  return next();
});

// REST API Endpoints

// GET /api/health - Health check endpoint
app.get("/api/health", (req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

app.use("/api", createApplicationsRouter({ getDb: () => db, withWriteLock }));
app.use(
  "/api",
  createAutomationRouter({
    getDb: () => db,
    withWriteLock,
    oauthSuccessHtml,
  }),
);
registerCodexAuthCallback(app, { getDb: () => db, oauthSuccessHtml });
// POST /api/parse-resume - Parse PDF resume base64 string
app.post("/api/parse-resume", async (req, res) => {
  try {
    const { resumeFile } = req.body;
    if (!resumeFile) {
      return res
        .status(400)
        .json({ error: "Missing required field: resumeFile (base64 string)" });
    }

    const text = await extractTextFromPdf(resumeFile);
    const parsed = parseResumeText(text);

    res.json({
      text,
      parsed,
    });
  } catch (error: any) {
    console.error("Error parsing PDF resume:", error);
    res
      .status(500)
      .json({ error: `Failed to parse PDF resume: ${error.message}` });
  }
});

// GET /api/profiles - Get all profiles
app.get("/api/profiles", async (req, res) => {
  try {
    const rows = await db.all("SELECT * FROM profiles ORDER BY updatedAt DESC");
    res.json(rows);
  } catch (error: any) {
    console.error("Error fetching profiles:", error);
    res.status(500).json({ error: error.message });
  }
});

// POST /api/profiles - Create or update a profile
app.post("/api/profiles", async (req, res) => {
  try {
    const profile = req.body;
    if (!profile.id || !profile.fullName) {
      return res
        .status(400)
        .json({ error: "Missing required fields (id, fullName)" });
    }

    const isExisting = await withWriteLock(async () => {
      const existing = await db.get("SELECT id FROM profiles WHERE id = ?", [
        profile.id,
      ]);
      if (existing) {
        // Update
        await db.run(
          `UPDATE profiles SET
            fullName = ?,
            email = ?,
            phone = ?,
            title = ?,
            bio = ?,
            resumeText = ?,
            resumeFileName = ?,
            resumeFile = ?,
            updatedAt = ?
          WHERE id = ?`,
          [
            profile.fullName,
            profile.email,
            profile.phone,
            profile.title,
            profile.bio,
            profile.resumeText || null,
            profile.resumeFileName || null,
            profile.resumeFile || null,
            new Date().toISOString(),
            profile.id,
          ],
        );
      } else {
        // Insert
        await db.run(
          `INSERT INTO profiles (
            id, fullName, email, phone, title, bio, resumeText, resumeFileName, resumeFile, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            profile.id,
            profile.fullName,
            profile.email,
            profile.phone,
            profile.title,
            profile.bio,
            profile.resumeText || null,
            profile.resumeFileName || null,
            profile.resumeFile || null,
            new Date().toISOString(),
          ],
        );
      }
      return Boolean(existing);
    });

    const saved = await db.get("SELECT * FROM profiles WHERE id = ?", [
      profile.id,
    ]);
    res.status(isExisting ? 200 : 201).json(saved);
  } catch (error: any) {
    console.error("Error saving profile:", error);
    res.status(500).json({ error: error.message });
  }
});

// DELETE /api/profiles/:id - Delete a profile
app.delete("/api/profiles/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await db.get("SELECT id FROM profiles WHERE id = ?", [id]);
    if (!existing) {
      return res.status(404).json({ error: `Profile with ID ${id} not found` });
    }

    await withWriteLock(() =>
      db.run("DELETE FROM profiles WHERE id = ?", [id]),
    );
    res.json({ message: `Successfully deleted profile ${id}` });
  } catch (error: any) {
    console.error("Error deleting profile:", error);
    res.status(500).json({ error: error.message });
  }
});

app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err?.type === "entity.too.large" || err?.status === 413) {
    const errorMsg =
      req.path === "/api/import"
        ? "Import payload exceeds maximum size limit"
        : "Payload exceeds maximum size limit";
    return res.status(413).json({ error: errorMsg });
  }
  next(err);
});

const frontendDist = path.resolve(__dirname, "../../frontend/dist");
const publicDir = path.resolve(__dirname, "../../public");
for (const dir of [publicDir, frontendDist]) {
  if (fs.existsSync(dir)) {
    app.use(express.static(dir));
  }
}
app.get(/.*/, (req, res, next) => {
  if (req.path.startsWith("/api") || req.path === "/auth/callback") {
    return next();
  }
  const index = [publicDir, frontendDist]
    .map((dir) => path.join(dir, "index.html"))
    .find((file) => fs.existsSync(file));
  if (!index) {
    return res.status(404).json({ error: "Not Found" });
  }
  return res.sendFile(index);
});

// Create combined HTTP & WebSocket server
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

// WebSocket server logic
wss.on("connection", (ws: WebSocket) => {
  console.log("Backend: client connected via WebSocket");

  // Emit 'daemon.ready' handshake event to client on connection
  const readyEnvelope = {
    schemaVersion: "1.0",
    eventId: `evt-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    sessionId: `sess-${Date.now()}`,
    emittedAt: new Date().toISOString(),
    type: "daemon.ready",
    payload: { message: "SQLite Backend is ready and running" },
  };
  ws.send(JSON.stringify(readyEnvelope));

  // Set up periodic heartbeat messages
  const heartbeatInterval = setInterval(() => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          schemaVersion: "1.0",
          eventId: `evt-hb-${Date.now()}`,
          sessionId: readyEnvelope.sessionId,
          emittedAt: new Date().toISOString(),
          type: "heartbeat",
          payload: {},
        }),
      );
    }
  }, 30000);

  ws.on("message", (message: string) => {
    try {
      const data = JSON.parse(message);
      console.log("Backend: received message", data);

      // Echo it back or handle specialized commands if needed
      ws.send(
        JSON.stringify({
          schemaVersion: "1.0",
          eventId: `evt-echo-${Date.now()}`,
          sessionId: readyEnvelope.sessionId,
          emittedAt: new Date().toISOString(),
          type: "heartbeat",
          payload: { echo: true, original: data.type || "unknown" },
        }),
      );
    } catch (err) {
      console.error("Backend: error parsing message:", err);
    }
  });

  ws.on("error", (err) => {
    console.error("Backend: WebSocket error:", err);
    clearInterval(heartbeatInterval);
  });

  ws.on("close", () => {
    console.log("Backend: client disconnected");
    clearInterval(heartbeatInterval);
  });
});

// Graceful shutdown handler
function setupGracefulShutdown() {
  const shutdown = () => {
    console.log("Backend: shutting down gracefully...");
    if (automationInterval) {
      clearInterval(automationInterval);
    }
    server.close(() => {
      console.log("Backend: server closed");
      process.exit(0);
    });
    // Force exit after 10 seconds if graceful shutdown didn't complete
    setTimeout(() => {
      console.error("Backend: forced shutdown after timeout");
      process.exit(1);
    }, 10000);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

// Start the server
export async function startServer() {
  try {
    await ensureReady();
    console.log(
      usesPostgres()
        ? "Backend: Postgres database initialized"
        : `Backend: SQLite database initialized at ${DB_PATH}`,
    );
    if (!server.listening) {
      server.listen(PORT, () => {
        console.log(`Backend: REST and WS Server listening on port ${PORT}`);
      });
    }
    if (process.env.NODE_ENV !== "test" && canStartGmailAutomation()) {
      const pollIntervalMs = Number(
        process.env.GMAIL_POLL_INTERVAL_MS || 10 * 60 * 1000,
      );
      automationInterval = setInterval(async () => {
        try {
          if (!(await isAutomationPollingEnabled(db))) {
            return;
          }

          await runEmailAutomationScan(db);
        } catch (error) {
          console.error("Gmail automation scan failed:", error);
        }
      }, pollIntervalMs);
      automationInterval.unref?.();
      console.log(`Backend: Gmail automation polling every ${pollIntervalMs}ms`);
    }
    setupGracefulShutdown();
  } catch (err) {
    console.error("Backend failed to start:", err);
    process.exit(1);
  }
}

// Support executing directly or being imported for testing
if (
  process.argv[1]?.replaceAll("\\", "/").endsWith("/backend/src/server.ts")
) {
  startServer();
}

export { app, server, initDb, db, DB_PATH, getDbPath };
export default app;
