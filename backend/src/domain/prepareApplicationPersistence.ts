import type { JobApplication } from '@jobapp/shared';
import {
  createApplicationCreationLog,
  detectChangesAndGenerateLogs,
} from '@jobapp/shared';

export function withCreationHistoryIfMissing(app: JobApplication): JobApplication {
  if (app.history && app.history.length > 0) {
    return app;
  }
  return {
    ...app,
    history: [createApplicationCreationLog(app)],
  };
}

function withArrayCollections(app: JobApplication): JobApplication {
  return {
    ...app,
    checklist: Array.isArray(app.checklist) ? app.checklist : [],
    contacts: Array.isArray(app.contacts) ? app.contacts : [],
    history: Array.isArray(app.history) ? app.history : [],
  };
}

export function mergeUpdateHistory(
  oldApp: JobApplication,
  incoming: JobApplication,
): JobApplication {
  const previous = withArrayCollections(oldApp);
  const next = withArrayCollections(incoming);
  const newLogs = detectChangesAndGenerateLogs(previous, next);
  const baseHistory = previous.history ?? [];

  if (newLogs.length === 0) {
    return { ...next, history: baseHistory };
  }

  return { ...next, history: [...newLogs, ...baseHistory] };
}