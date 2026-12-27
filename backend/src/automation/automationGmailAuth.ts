import crypto from 'node:crypto';
import { getSetting, setSetting } from './automationSettings.ts';
import { nowIso, type SqliteDb } from './sqliteDb.ts';
import {
  buildGmailAuthUrl,
  exchangeGmailAuthCode,
  refreshGmailAccessToken,
  type GmailTokenSet,
} from './gmailClient.ts';

interface StoredTokenRow {
  accessToken: string;
  refreshToken?: string | null;
  expiresAt: number;
  scope?: string | null;
  tokenType?: string | null;
}

export async function getStoredGmailToken(db: SqliteDb): Promise<GmailTokenSet | null> {
  const row = await db.get<StoredTokenRow>(
    'SELECT * FROM gmail_auth WHERE id = ?',
    ['default'],
  );
  if (!row) return null;
  return {
    accessToken: row.accessToken,
    refreshToken: row.refreshToken || undefined,
    expiresAt: row.expiresAt,
    scope: row.scope || undefined,
    tokenType: row.tokenType || undefined,
  };
}

async function saveStoredGmailToken(db: SqliteDb, token: GmailTokenSet): Promise<void> {
  await db.run(
    `INSERT INTO gmail_auth (id, accessToken, refreshToken, expiresAt, scope, tokenType, updatedAt)
     VALUES ('default', ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       accessToken = excluded.accessToken,
       refreshToken = COALESCE(excluded.refreshToken, gmail_auth.refreshToken),
       expiresAt = excluded.expiresAt,
       scope = excluded.scope,
       tokenType = excluded.tokenType,
       updatedAt = excluded.updatedAt`,
    [
      token.accessToken,
      token.refreshToken || null,
      token.expiresAt,
      token.scope || null,
      token.tokenType || null,
      nowIso(),
    ],
  );
}

export async function getValidGmailAccessToken(db: SqliteDb): Promise<string | null> {
  const token = await getStoredGmailToken(db);
  if (!token) return null;
  if (token.expiresAt > Date.now() + 60_000) return token.accessToken;
  if (!token.refreshToken) return null;

  const refreshed = await refreshGmailAccessToken(token.refreshToken);
  await saveStoredGmailToken(db, refreshed);
  return refreshed.accessToken;
}

export async function createGmailConnectUrl(db: SqliteDb): Promise<string> {
  const state = crypto.randomBytes(16).toString('hex');
  await setSetting(db, 'gmail_oauth_state', state);
  return buildGmailAuthUrl(state);
}

export async function handleGmailOAuthCallback(
  db: SqliteDb,
  code: string,
  state: string,
): Promise<void> {
  const expectedState = await getSetting(db, 'gmail_oauth_state');
  if (!expectedState || expectedState !== state) {
    throw new Error('Invalid Gmail OAuth state');
  }
  const token = await exchangeGmailAuthCode(code);
  await saveStoredGmailToken(db, token);
  await setSetting(db, 'gmail_oauth_state', '');
}