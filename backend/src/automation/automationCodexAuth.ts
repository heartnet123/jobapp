import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { CodexConnectionStatus } from '@jobapp/shared';
import { getSetting, setSetting } from './automationSettings.ts';
import { jwtExpiresAt, nowIso, type SqliteDb } from './sqliteDb.ts';
import {
  buildCodexAuthUrl,
  createCodexPkcePair,
  exchangeCodexAuthCode,
  fetchCodexAccountInfo,
  isCodexOAuthConfigured,
  postCodexResponseStream,
  refreshCodexAccessToken,
  type CodexResponseInput,
  type CodexTokenSet,
} from './codexClient.ts';

const CODEX_OAUTH_ATTEMPTS_SETTING = 'codex_oauth_attempts';
const CODEX_OAUTH_ATTEMPT_TTL_MS = 10 * 60 * 1000;

interface StoredCodexTokenRow {
  accessToken: string;
  refreshToken?: string | null;
  expiresAt: number;
  scope?: string | null;
  tokenType?: string | null;
  chatgptAccountId?: string | null;
  chatgptPlanType?: string | null;
  lastRefreshAt?: string | null;
  lastError?: string | null;
}

interface CodexOAuthAttempt {
  verifier: string;
  createdAt: number;
}

function pruneCodexOAuthAttempts(
  attempts: Record<string, CodexOAuthAttempt>,
  now = Date.now(),
): Record<string, CodexOAuthAttempt> {
  return Object.fromEntries(
    Object.entries(attempts).filter(
      ([, attempt]) => now - attempt.createdAt <= CODEX_OAUTH_ATTEMPT_TTL_MS,
    ),
  );
}

async function getCodexOAuthAttempts(
  db: SqliteDb,
): Promise<Record<string, CodexOAuthAttempt>> {
  const raw = await getSetting(db, CODEX_OAUTH_ATTEMPTS_SETTING);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, CodexOAuthAttempt>;
    return pruneCodexOAuthAttempts(parsed);
  } catch {
    return {};
  }
}

async function saveCodexOAuthAttempts(
  db: SqliteDb,
  attempts: Record<string, CodexOAuthAttempt>,
): Promise<void> {
  await setSetting(
    db,
    CODEX_OAUTH_ATTEMPTS_SETTING,
    JSON.stringify(pruneCodexOAuthAttempts(attempts)),
  );
}

async function getStoredCodexToken(db: SqliteDb): Promise<CodexTokenSet | null> {
  const row = await db.get<StoredCodexTokenRow>(
    'SELECT * FROM codex_auth WHERE id = ?',
    ['default'],
  );
  if (!row) return null;
  return {
    accessToken: row.accessToken,
    refreshToken: row.refreshToken || undefined,
    expiresAt: row.expiresAt,
    scope: row.scope || undefined,
    tokenType: row.tokenType || undefined,
    chatgptAccountId: row.chatgptAccountId || undefined,
    chatgptPlanType: row.chatgptPlanType || undefined,
  };
}

async function saveStoredCodexToken(
  db: SqliteDb,
  token: CodexTokenSet,
  options: { lastRefreshAt?: string; lastError?: string } = {},
): Promise<void> {
  await db.run(
    `INSERT INTO codex_auth (
      id, accessToken, refreshToken, expiresAt, scope, tokenType, chatgptAccountId, chatgptPlanType, lastRefreshAt, lastError, updatedAt
    ) VALUES ('default', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      accessToken = excluded.accessToken,
      refreshToken = COALESCE(excluded.refreshToken, codex_auth.refreshToken),
      expiresAt = excluded.expiresAt,
      scope = excluded.scope,
      tokenType = excluded.tokenType,
      chatgptAccountId = COALESCE(excluded.chatgptAccountId, codex_auth.chatgptAccountId),
      chatgptPlanType = COALESCE(excluded.chatgptPlanType, codex_auth.chatgptPlanType),
      lastRefreshAt = COALESCE(excluded.lastRefreshAt, codex_auth.lastRefreshAt),
      lastError = excluded.lastError,
      updatedAt = excluded.updatedAt`,
    [
      token.accessToken,
      token.refreshToken || null,
      token.expiresAt,
      token.scope || null,
      token.tokenType || null,
      token.chatgptAccountId || null,
      token.chatgptPlanType || null,
      options.lastRefreshAt || null,
      options.lastError || null,
      nowIso(),
    ],
  );
}

async function setCodexLastError(db: SqliteDb, lastError: string): Promise<void> {
  await db.run('UPDATE codex_auth SET lastError = ?, updatedAt = ? WHERE id = ?', [
    lastError,
    nowIso(),
    'default',
  ]);
}

export async function getValidCodexToken(db: SqliteDb): Promise<CodexTokenSet | null> {
  const token = await getStoredCodexToken(db);
  if (!token) return null;
  if (token.expiresAt > Date.now() + 60_000) return token;
  if (!token.refreshToken) return null;

  try {
    const refreshed = await refreshCodexAccessToken(token.refreshToken);
    const merged = {
      ...refreshed,
      chatgptAccountId: refreshed.chatgptAccountId || token.chatgptAccountId,
      chatgptPlanType: refreshed.chatgptPlanType || token.chatgptPlanType,
    };
    await saveStoredCodexToken(db, merged, {
      lastRefreshAt: nowIso(),
      lastError: '',
    });
    return merged;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    await setCodexLastError(db, message);
    throw error;
  }
}

export async function createCodexConnectUrl(db: SqliteDb): Promise<string> {
  if (!isCodexOAuthConfigured()) {
    throw new Error(
      'Codex OAuth is missing OPENAI_CODEX_CLIENT_ID and OPENAI_CODEX_REDIRECT_URI',
    );
  }

  const state = crypto.randomBytes(16).toString('hex');
  const pkce = createCodexPkcePair();
  const attempts = await getCodexOAuthAttempts(db);
  attempts[state] = { verifier: pkce.verifier, createdAt: Date.now() };
  await saveCodexOAuthAttempts(db, attempts);
  return buildCodexAuthUrl(state, pkce.challenge);
}

export async function handleCodexOAuthCallback(
  db: SqliteDb,
  code: string,
  state: string,
): Promise<void> {
  const attempts = await getCodexOAuthAttempts(db);
  const attempt = attempts[state];
  if (!attempt) {
    await saveCodexOAuthAttempts(db, attempts);
    throw new Error('Invalid Codex OAuth state');
  }

  delete attempts[state];
  await saveCodexOAuthAttempts(db, attempts);

  const token = await exchangeCodexAuthCode(code, attempt.verifier);
  const accountInfo = await fetchCodexAccountInfo(token.accessToken);
  await saveStoredCodexToken(db, { ...token, ...accountInfo }, { lastError: '' });
}

export async function importCodexCliAuth(db: SqliteDb): Promise<void> {
  const authPath =
    process.env.CODEX_AUTH_JSON_PATH ||
    path.join(os.homedir(), '.codex', 'auth.json');
  let raw: string;
  try {
    raw = await fs.readFile(authPath, 'utf8');
  } catch {
    throw new Error(
      `Codex CLI auth cache not found at ${authPath}. Run 'codex login' first.`,
    );
  }

  const parsed = JSON.parse(raw) as {
    tokens?: {
      access_token?: string;
      refresh_token?: string;
      account_id?: string;
    };
  };

  const accessToken = parsed.tokens?.access_token;
  const refreshToken = parsed.tokens?.refresh_token;
  if (!accessToken || !refreshToken) {
    throw new Error(
      'Codex CLI auth cache does not contain ChatGPT access and refresh tokens.',
    );
  }

  const accountInfo = await fetchCodexAccountInfo(accessToken);
  await saveStoredCodexToken(
    db,
    {
      accessToken,
      refreshToken,
      expiresAt: jwtExpiresAt(accessToken) || Date.now() + 3600 * 1000,
      chatgptAccountId:
        accountInfo.chatgptAccountId || parsed.tokens?.account_id,
      chatgptPlanType: accountInfo.chatgptPlanType,
    },
    { lastRefreshAt: nowIso(), lastError: '' },
  );
}

export async function getCodexStatus(db: SqliteDb): Promise<CodexConnectionStatus> {
  const row = await db.get<StoredCodexTokenRow>(
    'SELECT * FROM codex_auth WHERE id = ?',
    ['default'],
  );
  const accessTokenUsable = Boolean(
    row?.accessToken && row.expiresAt > Date.now() + 60_000,
  );

  return {
    codexConnected: Boolean(row?.refreshToken || accessTokenUsable),
    codexConfigured: isCodexOAuthConfigured(),
    chatgptAccountId: row?.chatgptAccountId || undefined,
    chatgptPlanType: row?.chatgptPlanType || undefined,
    expiresAt: row?.expiresAt,
    hasRefreshToken: Boolean(row?.refreshToken),
    lastRefreshAt: row?.lastRefreshAt || undefined,
    lastError: row?.lastError || undefined,
  };
}

export async function streamCodexResponse(
  db: SqliteDb,
  input: CodexResponseInput,
  signal?: AbortSignal,
): Promise<Response> {
  const token = await getValidCodexToken(db);
  if (!token) {
    throw new Error(
      'ChatGPT Plus / Codex is not connected or token refresh is unavailable',
    );
  }

  let upstream = await postCodexResponseStream(
    token.accessToken,
    token.chatgptAccountId,
    input,
    signal,
  );
  if (upstream.status !== 401) {
    if (!upstream.ok) {
      throw new Error(
        `OpenAI Responses API request failed (${upstream.status}): ${(await upstream.text()).slice(0, 500)}`,
      );
    }
    return upstream;
  }

  if (!token.refreshToken) {
    throw new Error(
      'OpenAI Responses API returned 401 and no Codex refresh token is stored',
    );
  }

  const refreshed = await refreshCodexAccessToken(token.refreshToken);
  const merged = {
    ...refreshed,
    chatgptAccountId: refreshed.chatgptAccountId || token.chatgptAccountId,
    chatgptPlanType: refreshed.chatgptPlanType || token.chatgptPlanType,
  };
  await saveStoredCodexToken(db, merged, {
    lastRefreshAt: nowIso(),
    lastError: '',
  });
  upstream = await postCodexResponseStream(
    merged.accessToken,
    merged.chatgptAccountId,
    input,
    signal,
  );
  if (!upstream.ok) {
    throw new Error(
      `OpenAI Responses API request failed after refresh (${upstream.status}): ${(await upstream.text()).slice(0, 500)}`,
    );
  }
  return upstream;
}