import type {
  ActivityLogEntry,
  EmailAutomationDecision,
  EmailAutomationQueueItem,
  GmailMessageEvidence,
  JobApplication,
} from '@jobapp/shared';
import {
  insertAutomationApplication,
  loadApplicationById,
  markRejectedFromEmail,
  updateAutomationApplication,
} from './automationApplicationWrites.ts';
import { nowIso, type SqliteDb } from './sqliteDb.ts';

function parseQueueRow(row: Record<string, unknown>): EmailAutomationQueueItem {
  return {
    id: row.id as string,
    messageId: row.messageId as string,
    status: row.status as EmailAutomationQueueItem['status'],
    action: row.action as EmailAutomationQueueItem['action'],
    decision: JSON.parse(row.decisionJson as string),
    evidence: JSON.parse(row.evidenceJson as string),
    proposedApplication: row.proposedApplicationJson
      ? JSON.parse(row.proposedApplicationJson as string)
      : undefined,
    matchedApplicationId: (row.matchedApplicationId as string) || undefined,
    failureReason: (row.failureReason as string) || undefined,
    createdAt: row.createdAt as string,
    updatedAt: row.updatedAt as string,
  };
}

async function getQueueItem(
  db: SqliteDb,
  id: string,
): Promise<EmailAutomationQueueItem | null> {
  const row = await db.get('SELECT * FROM automation_queue WHERE id = ?', [id]);
  return row ? parseQueueRow(row as Record<string, unknown>) : null;
}

async function updateQueueStatus(
  db: SqliteDb,
  id: string,
  status: EmailAutomationQueueItem['status'],
  failureReason?: string,
  matchedApplicationId?: string,
): Promise<void> {
  await db.run(
    `UPDATE automation_queue SET status = ?, failureReason = ?, matchedApplicationId = COALESCE(?, matchedApplicationId), updatedAt = ? WHERE id = ?`,
    [status, failureReason || null, matchedApplicationId || null, nowIso(), id],
  );
}

export async function enqueueAutomationDecision(
  db: SqliteDb,
  input: {
    action: EmailAutomationQueueItem['action'];
    decision: EmailAutomationDecision;
    evidence: GmailMessageEvidence;
    proposedApplication?: JobApplication;
    matchedApplicationId?: string;
    reason: string;
  },
): Promise<void> {
  const id = `QUEUE-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  await db.run(
    `INSERT INTO automation_queue (
      id, messageId, status, action, decisionJson, evidenceJson, proposedApplicationJson,
      matchedApplicationId, failureReason, createdAt, updatedAt
    ) VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(messageId) DO UPDATE SET
      id = excluded.id,
      status = 'pending',
      action = excluded.action,
      decisionJson = excluded.decisionJson,
      evidenceJson = excluded.evidenceJson,
      proposedApplicationJson = excluded.proposedApplicationJson,
      matchedApplicationId = excluded.matchedApplicationId,
      failureReason = excluded.failureReason,
      createdAt = excluded.createdAt,
      updatedAt = excluded.updatedAt`,
    [
      id,
      input.evidence.messageId,
      input.action,
      JSON.stringify(input.decision),
      JSON.stringify(input.evidence),
      input.proposedApplication ? JSON.stringify(input.proposedApplication) : null,
      input.matchedApplicationId || null,
      input.reason,
      nowIso(),
      nowIso(),
    ],
  );
}

export async function listAutomationQueue(
  db: SqliteDb,
): Promise<EmailAutomationQueueItem[]> {
  const rows = await db.all('SELECT * FROM automation_queue ORDER BY createdAt DESC');
  return rows.map((row) => parseQueueRow(row as Record<string, unknown>));
}

export async function applyAutomationQueueItem(db: SqliteDb, id: string): Promise<void> {
  const item = await getQueueItem(db, id);
  if (!item || item.status !== 'pending') {
    throw new Error('Queue item not found or already resolved');
  }

  if (item.action === 'create_application' && item.proposedApplication) {
    await insertAutomationApplication(db, item.proposedApplication as JobApplication);
    await updateQueueStatus(db, id, 'applied');
    return;
  }

  if (item.action === 'mark_rejected' && item.matchedApplicationId) {
    const application = await loadApplicationById(db, item.matchedApplicationId);
    if (!application) throw new Error('Matched application was not found');
    await markRejectedFromEmail(db, application, item.evidence, item.decision);
    await updateQueueStatus(db, id, 'applied');
    return;
  }

  throw new Error('Queue item needs a linked application before it can be applied');
}

export async function ignoreAutomationQueueItem(db: SqliteDb, id: string): Promise<void> {
  const item = await getQueueItem(db, id);
  if (!item || item.status !== 'pending') {
    throw new Error('Queue item not found or already resolved');
  }
  await updateQueueStatus(db, id, 'ignored');
}

export async function linkAutomationQueueItem(
  db: SqliteDb,
  id: string,
  applicationId: string,
): Promise<void> {
  const item = await getQueueItem(db, id);
  if (!item || item.status !== 'pending') {
    throw new Error('Queue item not found or already resolved');
  }

  const application = await loadApplicationById(db, applicationId);
  if (!application) throw new Error('Linked application was not found');

  if (
    item.decision.category === 'rejection' ||
    item.decision.category === 'closed_or_expired'
  ) {
    await markRejectedFromEmail(db, application, item.evidence, item.decision);
  } else {
    const historyEntry: ActivityLogEntry = {
      id: `log-${Date.now()}-automation-link-${Math.floor(Math.random() * 10000)}`,
      timestamp: nowIso(),
      type: 'note_update',
      message: `Linked Gmail automation message ${item.evidence.messageId}`,
    };
    await updateAutomationApplication(db, {
      ...application,
      notes: [
        application.notes,
        'Linked Gmail automation message.',
        `Subject: ${item.evidence.subject}`,
        `Reason: ${item.decision.reason}`,
      ]
        .filter(Boolean)
        .join('\n'),
      history: [historyEntry, ...(application.history || [])],
    });
  }

  await updateQueueStatus(db, id, 'applied', undefined, applicationId);
}