export type SqliteDb = {
  run: (
    sql: string,
    params?: unknown[],
  ) => Promise<{ changes?: number }>;
  get: <T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ) => Promise<T | undefined>;
  all: <T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ) => Promise<T[]>;
  exec: (sql: string) => Promise<unknown>;
  close?: () => Promise<unknown>;
};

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