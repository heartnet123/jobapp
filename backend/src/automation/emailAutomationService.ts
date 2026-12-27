import type { GmailAutomationStatus } from '@jobapp/shared';
import { isCodexOAuthConfigured } from './codexClient.ts';
import { isGmailOAuthConfigured } from './gmailClient.ts';
import { isNimConfigured } from './nimClassifier.ts';
import { getStoredGmailToken } from './automationGmailAuth.ts';
import {
  getSetting,
  isAutomationPollingEnabled,
} from './automationSettings.ts';
import { POLL_INTERVAL_MS } from './automationScan.ts';
import type { SqliteDb } from './sqliteDb.ts';

export {
  ensureEmailAutomationTables,
  getSetting,
  isAutomationPollingEnabled,
  setAutomationPollingEnabled,
  setSetting,
} from './automationSettings.ts';
export {
  applyAutomationQueueItem,
  ignoreAutomationQueueItem,
  linkAutomationQueueItem,
  listAutomationQueue,
} from './automationQueue.ts';
export {
  createGmailConnectUrl,
  handleGmailOAuthCallback,
} from './automationGmailAuth.ts';
export {
  createCodexConnectUrl,
  getCodexStatus,
  handleCodexOAuthCallback,
  importCodexCliAuth,
  streamCodexResponse,
} from './automationCodexAuth.ts';
export {
  abortEmailAutomationScan,
  runEmailAutomationScan,
  type AutomationScanDependencies,
} from './automationScan.ts';
export {
  ClassifierConnectionError,
  classifyJobEmail,
  classifyJobEmailWithCodex,
  testClassifierConnection,
} from './automationClassifier.ts';

export { POLL_INTERVAL_MS } from './automationScan.ts';

export async function getAutomationStatus(db: SqliteDb): Promise<GmailAutomationStatus> {
  const token = await getStoredGmailToken(db);
  const pending = await db.get(
    'SELECT COUNT(*) as count FROM automation_queue WHERE status = ?',
    ['pending'],
  );
  const processed = await db.get(
    'SELECT COUNT(*) as count FROM email_processing_state',
  );
  const lastScanAt = await getSetting(db, 'last_scan_at');
  const lastScanStatus = await getSetting(db, 'last_scan_status');
  const lastScanError = await getSetting(db, 'last_scan_error');
  const scanProgressProcessed = await getSetting(db, 'scan_progress_processed');
  const scanProgressTotal = await getSetting(db, 'scan_progress_total');
  const pollingEnabled = await isAutomationPollingEnabled(db);
  const classifierProvider =
    (await getSetting(db, 'classifier_provider')) || 'nim';
  const classifierModel = await getSetting(db, 'classifier_model');
  const nimApiKey = await getSetting(db, 'nim_api_key');

  const accessTokenUsable = Boolean(
    token?.accessToken && token.expiresAt > Date.now() + 60_000,
  );

  return {
    gmailConnected: Boolean(token?.refreshToken || accessTokenUsable),
    gmailConfigured: isGmailOAuthConfigured(),
    hasRefreshToken: Boolean(token?.refreshToken),
    expiresAt: token?.expiresAt,
    nimConfigured: isNimConfigured() || Boolean(nimApiKey),
    nimApiKey: nimApiKey
      ? nimApiKey.length > 4
        ? `${'*'.repeat(8)}${nimApiKey.slice(-4)}`
        : '****'
      : '',
    schedulerEnabled: pollingEnabled,
    pollIntervalMs: POLL_INTERVAL_MS,
    lastScanAt,
    lastScanStatus:
      lastScanStatus === 'completed' ||
      lastScanStatus === 'failed' ||
      lastScanStatus === 'running'
        ? lastScanStatus
        : undefined,
    lastScanError: lastScanError || undefined,
    pendingQueueCount: Number(pending?.count || 0),
    processedMessageCount: Number(processed?.count || 0),
    classifierProvider: classifierProvider as 'nim' | 'codex',
    classifierModel: classifierModel || undefined,
    scanProgressProcessed:
      scanProgressProcessed !== undefined ? Number(scanProgressProcessed) : undefined,
    scanProgressTotal:
      scanProgressTotal !== undefined ? Number(scanProgressTotal) : undefined,
  };
}

export function canStartGmailAutomation(): boolean {
  return (
    isGmailOAuthConfigured() && (isNimConfigured() || isCodexOAuthConfigured())
  );
}