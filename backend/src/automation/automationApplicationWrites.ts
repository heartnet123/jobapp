import type {
  ActivityLogEntry,
  EmailAutomationDecision,
  GmailMessageEvidence,
  JobApplication,
} from '@jobapp/shared';
import { mapApplicationRow } from '../domain/mapApplicationRow.ts';
import { nowIso, type SqliteDb } from './sqliteDb.ts';

export async function getAutomationApplications(db: SqliteDb): Promise<JobApplication[]> {
  const rows = await db.all('SELECT * FROM applications');
  return rows.map((row) => mapApplicationRow(row as Record<string, unknown>));
}

export async function insertAutomationApplication(
  db: SqliteDb,
  appData: JobApplication,
): Promise<void> {
  await db.run(
    `INSERT INTO applications (
      id, company, role, stage, date, salary, location, workMode, url, notes, reminderDate, checklist, contacts, history
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      appData.id,
      appData.company,
      appData.role,
      appData.stage,
      appData.date,
      appData.salary,
      appData.location,
      appData.workMode,
      appData.url,
      appData.notes,
      appData.reminderDate || null,
      JSON.stringify(appData.checklist || []),
      JSON.stringify(appData.contacts || []),
      JSON.stringify(appData.history || []),
    ],
  );
}

export async function updateAutomationApplication(
  db: SqliteDb,
  appData: JobApplication,
): Promise<void> {
  await db.run(
    `UPDATE applications SET
      company = ?,
      role = ?,
      stage = ?,
      date = ?,
      salary = ?,
      location = ?,
      workMode = ?,
      url = ?,
      notes = ?,
      reminderDate = ?,
      checklist = ?,
      contacts = ?,
      history = ?
    WHERE id = ?`,
    [
      appData.company,
      appData.role,
      appData.stage,
      appData.date,
      appData.salary,
      appData.location,
      appData.workMode,
      appData.url,
      appData.notes,
      appData.reminderDate || null,
      JSON.stringify(appData.checklist || []),
      JSON.stringify(appData.contacts || []),
      JSON.stringify(appData.history || []),
      appData.id,
    ],
  );
}

export async function markRejectedFromEmail(
  db: SqliteDb,
  application: JobApplication,
  evidence: GmailMessageEvidence,
  decision: EmailAutomationDecision,
): Promise<void> {
  const historyEntry: ActivityLogEntry = {
    id: `log-${Date.now()}-automation-rejected-${Math.floor(Math.random() * 10000)}`,
    timestamp: nowIso(),
    type: 'stage_change',
    message: `Stage moved from ${application.stage} to Rejected by Gmail automation`,
  };
  await updateAutomationApplication(db, {
    ...application,
    stage: 'Rejected',
    notes: [
      application.notes,
      'Gmail automation marked this as Rejected.',
      `Subject: ${evidence.subject}`,
      `Reason: ${decision.reason}`,
      `Gmail message: ${evidence.messageId}`,
    ]
      .filter(Boolean)
      .join('\n'),
    history: [historyEntry, ...(application.history || [])],
  });
}

export async function loadApplicationById(
  db: SqliteDb,
  id: string,
): Promise<JobApplication | null> {
  const row = await db.get('SELECT * FROM applications WHERE id = ?', [id]);
  return row ? mapApplicationRow(row as Record<string, unknown>) : null;
}