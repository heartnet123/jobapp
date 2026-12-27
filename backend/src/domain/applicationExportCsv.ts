import type { JobApplication } from '@jobapp/shared';

function escapeCsvCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  let str = String(val);
  if (/^[=+\-@\t\r\n]/.test(str)) {
    str = `'${str}`;
  }
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function formatApplicationsCsv(apps: JobApplication[]): string {
  const headers = [
    'id',
    'company',
    'role',
    'stage',
    'date',
    'salary',
    'location',
    'workMode',
    'url',
    'reminderDate',
    'notes',
    'checklistCount',
    'contactsCount',
    'historyCount',
  ];
  const rows = apps.map((app) =>
    [
      escapeCsvCell(app.id),
      escapeCsvCell(app.company),
      escapeCsvCell(app.role),
      escapeCsvCell(app.stage),
      escapeCsvCell(app.date),
      escapeCsvCell(app.salary),
      escapeCsvCell(app.location),
      escapeCsvCell(app.workMode),
      escapeCsvCell(app.url),
      escapeCsvCell(app.reminderDate || ''),
      escapeCsvCell(app.notes),
      escapeCsvCell(app.checklist?.length || 0),
      escapeCsvCell(app.contacts?.length || 0),
      escapeCsvCell(app.history?.length || 0),
    ].join(','),
  );
  return [headers.join(','), ...rows].join('\r\n');
}