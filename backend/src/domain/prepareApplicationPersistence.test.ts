import { describe, it, expect } from '@rstest/core';
import type { JobApplication } from '@jobapp/shared';
import {
  mergeUpdateHistory,
  withCreationHistoryIfMissing,
} from './prepareApplicationPersistence.ts';

function baseApp(overrides: Partial<JobApplication> = {}): JobApplication {
  return {
    id: 'APP-1',
    company: 'Acme',
    role: 'Engineer',
    stage: 'Applied',
    date: 'Jan 1',
    salary: 'TBD',
    location: 'Remote',
    workMode: 'Remote',
    url: 'https://example.com/job',
    notes: '',
    checklist: [],
    ...overrides,
  };
}

describe('prepareApplicationPersistence', () => {
  it('adds a creation log when history is missing', () => {
    const app = baseApp();
    const result = withCreationHistoryIfMissing(app);

    expect(result.history).toHaveLength(1);
    expect(result.history?.[0]?.type).toBe('creation');
    expect(result.history?.[0]?.message).toContain('Acme');
  });

  it('keeps existing history on create when provided', () => {
    const existing = [
      {
        id: 'log-old',
        timestamp: '2026-01-01T00:00:00.000Z',
        type: 'creation' as const,
        message: 'Custom creation',
      },
    ];
    const result = withCreationHistoryIfMissing(baseApp({ history: existing }));

    expect(result.history).toEqual(existing);
  });

  it('prepends stage_change logs and keeps prior history on update', () => {
    const oldApp = baseApp({
      history: [
        {
          id: 'log-old',
          timestamp: '2026-01-01T00:00:00.000Z',
          type: 'creation',
          message: 'Tracked',
        },
      ],
    });
    const incoming = baseApp({ stage: 'Interview' });

    const result = mergeUpdateHistory(oldApp, incoming);

    expect(result.history).toHaveLength(2);
    expect(result.history?.[0]?.type).toBe('stage_change');
    expect(result.history?.[1]?.id).toBe('log-old');
  });

  it('does not wipe history when the client sends an empty history array', () => {
    const oldApp = baseApp({
      history: [
        {
          id: 'log-old',
          timestamp: '2026-01-01T00:00:00.000Z',
          type: 'creation',
          message: 'Tracked',
        },
      ],
    });
    const incoming = baseApp({ history: [], notes: 'Updated note' });

    const result = mergeUpdateHistory(oldApp, incoming);

    expect(result.history?.some((entry) => entry.id === 'log-old')).toBe(true);
    expect(result.history?.[0]?.type).toBe('note_update');
  });

  it('repairs malformed stored collections before merging history', () => {
    const oldApp = baseApp({
      checklist: {} as unknown as JobApplication['checklist'],
      history: [{ id: 'log-old', timestamp: '2026-01-01T00:00:00.000Z', type: 'creation', message: 'Tracked' }],
    });
    const incoming = baseApp({ notes: 'Updated note', checklist: [] });

    const result = mergeUpdateHistory(oldApp, incoming);

    expect(Array.isArray(result.checklist)).toBe(true);
    expect(result.history?.some((entry) => entry.id === 'log-old')).toBe(true);
    expect(result.history?.[0]?.type).toBe('note_update');
  });

  it('returns unchanged history when no fields differ', () => {
    const oldApp = baseApp({
      history: [
        {
          id: 'log-old',
          timestamp: '2026-01-01T00:00:00.000Z',
          type: 'creation',
          message: 'Tracked',
        },
      ],
    });
    const incoming = baseApp();

    const result = mergeUpdateHistory(oldApp, incoming);

    expect(result.history).toHaveLength(1);
    expect(result.history?.[0]?.id).toBe('log-old');
  });
});