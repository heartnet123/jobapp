import type { Database } from 'sqlite';
import type sqlite3 from 'sqlite3';

export type SqliteDb = Database<sqlite3.Database, sqlite3.Statement>;

export function nowIso(): string {
  return new Date().toISOString();
}

export function jwtExpiresAt(jwt: string): number | undefined {
  const [, payload] = jwt.split('.');
  if (!payload) return undefined;
  try {
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
    const json = Buffer.from(normalized, 'base64').toString('utf8');
    const parsed = JSON.parse(json) as { exp?: unknown };
    return typeof parsed.exp === 'number' ? parsed.exp * 1000 : undefined;
  } catch {
    return undefined;
  }
}