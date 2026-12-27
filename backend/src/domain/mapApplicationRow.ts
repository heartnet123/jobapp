import type { JobApplication } from '@jobapp/shared';

export function mapApplicationRow(row: Record<string, unknown>): JobApplication {
  const jsonArray = (value: unknown, fallback: string) => {
    let parsed: unknown;
    if (typeof value === 'string') {
      parsed = JSON.parse(value || fallback);
    } else {
      parsed = value ?? JSON.parse(fallback);
    }
    return Array.isArray(parsed) ? parsed : [];
  };

  return {
    id: row.id as string,
    company: row.company as string,
    role: row.role as string,
    stage: row.stage as JobApplication['stage'],
    date: row.date as string,
    salary: row.salary as string,
    location: row.location as string,
    workMode: row.workMode as JobApplication['workMode'],
    url: row.url as string,
    notes: row.notes as string,
    reminderDate: (row.reminderDate as string | null) || undefined,
    checklist: jsonArray(row.checklist, '[]'),
    contacts: jsonArray(row.contacts, '[]'),
    history: jsonArray(row.history, '[]'),
  };
}