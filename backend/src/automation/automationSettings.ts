import { nowIso, type SqliteDb } from './sqliteDb.ts';

export const POLLING_ENABLED_SETTING = 'polling_enabled';

export async function setSetting(
  db: SqliteDb,
  key: string,
  value: string,
): Promise<void> {
  await db.run(
    `INSERT INTO automation_settings (key, value, updatedAt)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt`,
    [key, value, nowIso()],
  );
}

export async function getSetting(
  db: SqliteDb,
  key: string,
): Promise<string | undefined> {
  const row = await db.get(
    'SELECT value FROM automation_settings WHERE key = ?',
    [key],
  );
  return row?.value as string | undefined;
}

export async function isAutomationPollingEnabled(db: SqliteDb): Promise<boolean> {
  const value = await getSetting(db, POLLING_ENABLED_SETTING);
  return value !== 'false';
}

export async function setAutomationPollingEnabled(
  db: SqliteDb,
  enabled: boolean,
): Promise<void> {
  await setSetting(db, POLLING_ENABLED_SETTING, enabled ? 'true' : 'false');
}

export async function ensureEmailAutomationTables(db: SqliteDb): Promise<void> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS gmail_auth (
      id TEXT PRIMARY KEY,
      accessToken TEXT NOT NULL,
      refreshToken TEXT,
      expiresAt INTEGER NOT NULL,
      scope TEXT,
      tokenType TEXT,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS codex_auth (
      id TEXT PRIMARY KEY,
      accessToken TEXT NOT NULL,
      refreshToken TEXT,
      expiresAt INTEGER NOT NULL,
      scope TEXT,
      tokenType TEXT,
      chatgptAccountId TEXT,
      chatgptPlanType TEXT,
      lastRefreshAt TEXT,
      lastError TEXT,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS email_processing_state (
      messageId TEXT PRIMARY KEY,
      threadId TEXT NOT NULL,
      processedAt TEXT NOT NULL,
      status TEXT NOT NULL,
      category TEXT,
      decisionId TEXT,
      error TEXT
    );

    CREATE TABLE IF NOT EXISTS email_decisions (
      id TEXT PRIMARY KEY,
      messageId TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL,
      confidence REAL NOT NULL,
      action TEXT NOT NULL,
      company TEXT,
      role TEXT,
      decisionJson TEXT NOT NULL,
      evidenceJson TEXT NOT NULL,
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS automation_queue (
      id TEXT PRIMARY KEY,
      messageId TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL,
      action TEXT NOT NULL,
      decisionJson TEXT NOT NULL,
      evidenceJson TEXT NOT NULL,
      proposedApplicationJson TEXT,
      matchedApplicationId TEXT,
      failureReason TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS automation_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
  `);

  try {
    const lastStatus = await db.get(
      'SELECT value FROM automation_settings WHERE key = ?',
      ['last_scan_status'],
    );
    if (lastStatus?.value === 'running') {
      const now = nowIso();
      await db.run(
        `INSERT INTO automation_settings (key, value, updatedAt)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt`,
        ['last_scan_status', 'failed', now],
      );
      await db.run(
        `INSERT INTO automation_settings (key, value, updatedAt)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt`,
        ['last_scan_error', 'Scan interrupted by server restart', now],
      );
    }
  } catch (err) {
    console.error('Failed to reset stuck scan status:', err);
  }
}