import type { JobApplication } from '@jobapp/shared';
import { fetchJson } from './client';

export async function fetchApplications(): Promise<JobApplication[]> {
  return fetchJson<JobApplication[]>('/api/applications');
}

export async function saveApplication(
  appData: JobApplication,
  isNew: boolean,
): Promise<JobApplication> {
  const url = isNew ? '/api/applications' : `/api/applications/${appData.id}`;
  const method = isNew ? 'POST' : 'PUT';
  return fetchJson<JobApplication>(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(appData),
  });
}

export async function deleteApplicationById(id: string): Promise<void> {
  await fetchJson(`/api/applications/${id}`, { method: 'DELETE' });
}