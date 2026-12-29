import pg from "pg";
import type { SqliteDb } from "./automation/sqliteDb.ts";

const MIXED_CASE = [
  "workMode",
  "reminderDate",
  "fullName",
  "resumeText",
  "resumeFileName",
  "resumeFile",
  "updatedAt",
  "accessToken",
  "refreshToken",
  "expiresAt",
  "tokenType",
  "chatgptAccountId",
  "chatgptPlanType",
  "lastRefreshAt",
  "lastError",
  "messageId",
  "threadId",
  "processedAt",
  "decisionId",
  "decisionJson",
  "evidenceJson",
  "createdAt",
  "proposedApplicationJson",
  "matchedApplicationId",
  "failureReason",
];

function rewriteSql(sql: string): string {
  let out = sql.replace(/\bBEGIN TRANSACTION\b/gi, "BEGIN");
  out = out.replace(/ON CONFLICT\s*\(/gi, "ON CONFLICT (");
  for (const name of MIXED_CASE) {
    out = out.replace(new RegExp(`(?<!")\\b${name}\\b(?!")`, "g"), `"${name}"`);
  }
  let index = 0;
  return out.replace(/\?/g, () => `$${++index}`);
}

function normalizeRow<T>(row: T): T {
  if (!row || typeof row !== "object") return row;
  const record = row as Record<string, unknown>;
  if (record.expiresAt != null) record.expiresAt = Number(record.expiresAt);
  return row;
}

export function openPostgresDb(connectionString: string): SqliteDb {
  const pool = new pg.Pool({ connectionString, max: 5 });
  let client: pg.PoolClient | null = null;

  const runner = () => client ?? pool;

  return {
    async run(sql: string, params: unknown[] = []) {
      const trimmed = sql.trim();
      if (/^BEGIN\b/i.test(trimmed)) {
        if (client) throw new Error("transaction already open");
        client = await pool.connect();
        await client.query("BEGIN");
        return { changes: 0 };
      }
      if (/^COMMIT\b/i.test(trimmed) || /^ROLLBACK\b/i.test(trimmed)) {
        if (!client) return { changes: 0 };
        try {
          await client.query(/^COMMIT\b/i.test(trimmed) ? "COMMIT" : "ROLLBACK");
        } finally {
          client.release();
          client = null;
        }
        return { changes: 0 };
      }
      const result = await runner().query(rewriteSql(sql), params ?? []);
      return { changes: result.rowCount ?? 0 };
    },
    async get<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
      const result = await runner().query(rewriteSql(sql), params ?? []);
      return result.rows[0] ? normalizeRow(result.rows[0] as T) : undefined;
    },
    async all<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
      const result = await runner().query(rewriteSql(sql), params ?? []);
      return result.rows.map((row) => normalizeRow(row as T));
    },
    async exec(sql: string) {
      await runner().query(rewriteSql(sql));
    },
    async close() {
      if (client) {
        client.release();
        client = null;
      }
      await pool.end();
    },
  } as SqliteDb;
}
