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

export function mergeUpdateHistory(
  oldApp: JobApplication,
  incoming: JobApplication,
): JobApplication {
  const newLogs = detectChangesAndGenerateLogs(oldApp, incoming);
  const baseHistory = oldApp.history ?? [];

  if (newLogs.length === 0) {
    return { ...incoming, history: baseHistory };
  }

  return { ...incoming, history: [...newLogs, ...baseHistory] };
}