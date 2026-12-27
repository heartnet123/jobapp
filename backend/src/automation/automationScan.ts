import type {
  EmailAutomationDecision,
  GmailMessageEvidence,
} from '@jobapp/shared';
import {
  getAutomationApplications,
  insertAutomationApplication,
  markRejectedFromEmail,
} from './automationApplicationWrites.ts';
import { enqueueAutomationDecision } from './automationQueue.ts';
import { getValidGmailAccessToken } from './automationGmailAuth.ts';
import { setSetting } from './automationSettings.ts';
import { nowIso, type SqliteDb } from './sqliteDb.ts';
import { buildRedactedEmailContent, extractSenderDomain } from './privacyRedactor.ts';
import { isLikelyJobEmail } from './emailPrefilter.ts';
import { decideEmailAutomationOutcome } from './decisionEngine.ts';
import { classifyJobEmail } from './automationClassifier.ts';
import {
  getGmailMessageContent,
  listRecentGmailMessages,
  type GmailMessageContent,
} from './gmailClient.ts';

export const POLL_INTERVAL_MS = Number(
  process.env.GMAIL_POLL_INTERVAL_MS || 10 * 60 * 1000,
);

export interface AutomationScanDependencies {
  classify?: (
    email: ReturnType<typeof buildRedactedEmailContent>,
  ) => Promise<EmailAutomationDecision>;
  listMessages?: (
    accessToken: string,
  ) => Promise<Array<{ id: string; threadId: string }>>;
  getMessage?: (
    accessToken: string,
    messageId: string,
  ) => Promise<GmailMessageContent>;
}

async function markMessageProcessed(
  db: SqliteDb,
  input: {
    messageId: string;
    threadId: string;
    status: string;
    category?: string;
    decisionId?: string;
    error?: string;
  },
): Promise<void> {
  await db.run(
    `INSERT INTO email_processing_state (messageId, threadId, processedAt, status, category, decisionId, error)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(messageId) DO UPDATE SET
       processedAt = excluded.processedAt,
       status = excluded.status,
       category = excluded.category,
       decisionId = excluded.decisionId,
       error = excluded.error`,
    [
      input.messageId,
      input.threadId,
      nowIso(),
      input.status,
      input.category || null,
      input.decisionId || null,
      input.error || null,
    ],
  );
}

async function saveDecision(
  db: SqliteDb,
  decision: EmailAutomationDecision,
  evidence: GmailMessageEvidence,
): Promise<string> {
  const id = `DEC-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  await db.run(
    `INSERT INTO email_decisions (
      id, messageId, category, confidence, action, company, role, decisionJson, evidenceJson, createdAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(messageId) DO UPDATE SET
      id = excluded.id,
      category = excluded.category,
      confidence = excluded.confidence,
      action = excluded.action,
      company = excluded.company,
      role = excluded.role,
      decisionJson = excluded.decisionJson,
      evidenceJson = excluded.evidenceJson,
      createdAt = excluded.createdAt`,
    [
      id,
      evidence.messageId,
      decision.category,
      decision.confidence,
      decision.recommendedAction,
      decision.company || null,
      decision.role || null,
      JSON.stringify(decision),
      JSON.stringify(evidence),
      nowIso(),
    ],
  );
  return id;
}

async function processMessage(
  db: SqliteDb,
  accessToken: string,
  messageId: string,
  deps: AutomationScanDependencies,
  signal?: AbortSignal,
): Promise<void> {
  const alreadyProcessed = await db.get(
    'SELECT messageId FROM email_processing_state WHERE messageId = ?',
    [messageId],
  );
  if (alreadyProcessed) return;

  let message: GmailMessageContent | undefined;
  try {
    message = await (
      deps.getMessage || ((token, id) => getGmailMessageContent(token, id, signal))
    )(accessToken, messageId);

    const evidence: GmailMessageEvidence = {
      messageId: message.messageId,
      threadId: message.threadId,
      subject: message.subject,
      sender: message.sender,
      senderDomain: extractSenderDomain(message.sender),
      receivedAt: message.receivedAt,
      snippet: message.snippet,
    };

    if (!isLikelyJobEmail(message)) {
      await markMessageProcessed(db, {
        messageId: evidence.messageId,
        threadId: evidence.threadId,
        status: 'ignored',
        category: 'not_job_related',
      });
      return;
    }

    const redacted = buildRedactedEmailContent(message);
    const decision = await (
      deps.classify || ((email) => classifyJobEmail(db, email, signal))
    )(redacted);
    const decisionId = await saveDecision(db, decision, evidence);
    const applications = await getAutomationApplications(db);
    const outcome = decideEmailAutomationOutcome(decision, evidence, applications);

    if (
      outcome.autoApply &&
      outcome.action === 'create_application' &&
      outcome.proposedApplication
    ) {
      await insertAutomationApplication(db, outcome.proposedApplication);
      await markMessageProcessed(db, {
        messageId: evidence.messageId,
        threadId: evidence.threadId,
        status: 'applied',
        category: decision.category,
        decisionId,
      });
      return;
    }

    if (
      outcome.autoApply &&
      outcome.action === 'mark_rejected' &&
      outcome.matchedApplication
    ) {
      await markRejectedFromEmail(
        db,
        outcome.matchedApplication,
        evidence,
        decision,
      );
      await markMessageProcessed(db, {
        messageId: evidence.messageId,
        threadId: evidence.threadId,
        status: 'applied',
        category: decision.category,
        decisionId,
      });
      return;
    }

    if (outcome.action === 'ignore') {
      await markMessageProcessed(db, {
        messageId: evidence.messageId,
        threadId: evidence.threadId,
        status: 'ignored',
        category: decision.category,
        decisionId,
      });
      return;
    }

    await enqueueAutomationDecision(db, {
      action: outcome.action,
      decision,
      evidence,
      proposedApplication: outcome.proposedApplication,
      matchedApplicationId: outcome.matchedApplication?.id,
      reason: outcome.reason,
    });
    await markMessageProcessed(db, {
      messageId: evidence.messageId,
      threadId: evidence.threadId,
      status: 'queued',
      category: decision.category,
      decisionId,
    });
  } catch (error: unknown) {
    if (
      error instanceof Error &&
      (error.name === 'AbortError' || error.message === 'Scan aborted by user')
    ) {
      throw error;
    }
    const messageText = error instanceof Error ? error.message : String(error);
    await markMessageProcessed(db, {
      messageId: messageId,
      threadId: message?.threadId || messageId,
      status: 'failed',
      error: messageText,
    });
  }
}

let currentScanAbortController: AbortController | null = null;

export function abortEmailAutomationScan(): void {
  if (currentScanAbortController) {
    currentScanAbortController.abort();
  }
}

export async function runEmailAutomationScan(
  db: SqliteDb,
  deps: AutomationScanDependencies = {},
): Promise<{ processed: number }> {
  if (currentScanAbortController) {
    throw new Error('An email automation scan is already running');
  }

  currentScanAbortController = new AbortController();
  const signal = currentScanAbortController.signal;

  try {
    const accessToken = await getValidGmailAccessToken(db);
    if (!accessToken) {
      throw new Error('Gmail is not connected or token refresh is unavailable');
    }

    await setSetting(db, 'last_scan_at', nowIso());
    await setSetting(db, 'last_scan_status', 'running');

    const messages = await (
      deps.listMessages || ((token) => listRecentGmailMessages(token, 100, signal))
    )(accessToken);
    let processed = 0;
    await setSetting(db, 'scan_progress_processed', '0');
    await setSetting(db, 'scan_progress_total', String(messages.length));

    for (const message of messages) {
      if (signal.aborted) {
        throw new Error('Scan aborted by user');
      }
      await processMessage(db, accessToken, message.id, deps, signal);
      processed += 1;
      await setSetting(db, 'scan_progress_processed', String(processed));
    }
    await setSetting(db, 'last_scan_status', 'completed');
    await setSetting(db, 'last_scan_error', '');
    return { processed };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    await setSetting(db, 'last_scan_status', 'failed');
    await setSetting(db, 'last_scan_error', message);
    throw error;
  } finally {
    if (currentScanAbortController?.signal === signal) {
      currentScanAbortController = null;
    }
  }
}