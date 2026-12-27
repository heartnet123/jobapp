import { STAGES, WORK_MODES } from '@jobapp/shared';

export const APPLICATION_REQUIRED_FIELDS = [
  'id',
  'company',
  'role',
  'stage',
  'date',
  'salary',
  'location',
  'url',
  'notes',
] as const;

const VALID_STAGES = new Set<string>(STAGES);
const VALID_WORK_MODES = new Set<string>(WORK_MODES);

export const APPLICATION_STRING_LIMITS = {
  id: 128,
  company: 200,
  role: 200,
  date: 128,
  salary: 128,
  location: 256,
  url: 2048,
  notes: 10000,
  reminderDate: 128,
} as const;

const CHECKLIST_ITEM_TEXT_MAX_LENGTH = 1000;

const VALID_HISTORY_TYPES = new Set([
  'creation',
  'stage_change',
  'field_edit',
  'checklist_toggle',
  'note_update',
  'contact_update',
]);

export function missingRequiredStringFields(
  data: Record<string, unknown>,
  fields: readonly string[],
): string[] {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return [...fields];
  }
  return fields.filter((field) => {
    const value = data[field];
    if (
      field === 'salary' ||
      field === 'location' ||
      field === 'url' ||
      field === 'notes'
    ) {
      return typeof value !== 'string';
    }
    return typeof value !== 'string' || value.trim().length === 0;
  });
}

export function isValidChecklistItem(item: unknown): boolean {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
  const c = item as Record<string, unknown>;
  return (
    typeof c.id === 'string' &&
    c.id.trim().length > 0 &&
    typeof c.text === 'string' &&
    typeof c.done === 'boolean'
  );
}

export function isValidContactItem(item: unknown): boolean {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
  const c = item as Record<string, unknown>;
  return (
    typeof c.id === 'string' &&
    typeof c.name === 'string' &&
    typeof c.role === 'string' &&
    typeof c.email === 'string' &&
    typeof c.phone === 'string' &&
    typeof c.linkedIn === 'string' &&
    typeof c.notes === 'string'
  );
}

export function isValidHistoryItem(item: unknown): boolean {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
  const h = item as Record<string, unknown>;
  return (
    typeof h.id === 'string' &&
    typeof h.timestamp === 'string' &&
    typeof h.type === 'string' &&
    VALID_HISTORY_TYPES.has(h.type) &&
    typeof h.message === 'string'
  );
}

export function missingFieldsError(fields: string[]) {
  return { error: `Missing required fields (${fields.join(', ')})` };
}

export function invalidApplicationEnumFields(data: Record<string, unknown>): string[] {
  const invalidFields: string[] = [];

  if (typeof data.stage !== 'string' || !VALID_STAGES.has(data.stage)) {
    invalidFields.push('stage');
  }

  if (typeof data.workMode !== 'string' || !VALID_WORK_MODES.has(data.workMode)) {
    invalidFields.push('workMode');
  }

  return invalidFields;
}

export function invalidFieldsError(fields: string[]) {
  return { error: `Invalid fields (${fields.join(', ')})` };
}

export function oversizedApplicationStringFields(data: Record<string, unknown>): string[] {
  const oversizedFields: string[] = [];

  for (const [field, maxLength] of Object.entries(APPLICATION_STRING_LIMITS)) {
    const value = data[field];
    if (typeof value === 'string' && value.length > maxLength) {
      oversizedFields.push(field);
    }
  }

  const checklist = data.checklist;
  if (Array.isArray(checklist)) {
    checklist.forEach((item, index) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return;
      }

      const text = (item as Record<string, unknown>).text;
      if (typeof text === 'string' && text.length > CHECKLIST_ITEM_TEXT_MAX_LENGTH) {
        oversizedFields.push(`checklist[${index}].text`);
      }
    });
  }

  return oversizedFields;
}

export function oversizedFieldsError(fields: string[]) {
  return { error: `Fields exceed maximum length (${fields.join(', ')})` };
}

export function validateApplicationBody(
  appData: unknown,
): { ok: true; data: Record<string, unknown> } | { ok: false; status: number; body: { error: string } } {
  if (!appData || typeof appData !== 'object' || Array.isArray(appData)) {
    return { ok: false, status: 400, body: { error: 'Application data must be an object' } };
  }
  const record = appData as Record<string, unknown>;

  const missingFields = missingRequiredStringFields(record, APPLICATION_REQUIRED_FIELDS);
  if (missingFields.length > 0) {
    return { ok: false, status: 400, body: missingFieldsError(missingFields) };
  }

  const invalidFields = invalidApplicationEnumFields(record);
  if (invalidFields.length > 0) {
    return { ok: false, status: 400, body: invalidFieldsError(invalidFields) };
  }

  const oversizedFields = oversizedApplicationStringFields(record);
  if (oversizedFields.length > 0) {
    return { ok: false, status: 400, body: oversizedFieldsError(oversizedFields) };
  }

  if (!Array.isArray(record.checklist)) {
    return { ok: false, status: 400, body: { error: 'checklist must be an array' } };
  }
  if (record.contacts !== undefined && !Array.isArray(record.contacts)) {
    return { ok: false, status: 400, body: { error: 'contacts must be an array' } };
  }
  if (record.history !== undefined && !Array.isArray(record.history)) {
    return { ok: false, status: 400, body: { error: 'history must be an array' } };
  }

  return { ok: true, data: record };
}

export function validateImportApplicationRecords(
  rawApps: unknown[],
): { ok: true } | { ok: false; status: number; body: { error: string } } {
  for (let i = 0; i < rawApps.length; i++) {
    const item = rawApps[i] as Record<string, unknown>;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, status: 400, body: { error: `Record [${i}] must be an object` } };
    }
    const missing = missingRequiredStringFields(item, APPLICATION_REQUIRED_FIELDS);
    if (missing.length > 0) {
      return {
        ok: false,
        status: 400,
        body: {
          error: `Record [${i}] (${item.id || 'unknown'}) missing required fields: ${missing.join(', ')}`,
        },
      };
    }
    const invalid = invalidApplicationEnumFields(item);
    if (invalid.length > 0) {
      return {
        ok: false,
        status: 400,
        body: {
          error: `Record [${i}] (${item.id}) has invalid enum values: ${invalid.join(', ')}`,
        },
      };
    }
    const oversized = oversizedApplicationStringFields(item);
    if (oversized.length > 0) {
      return {
        ok: false,
        status: 400,
        body: {
          error: `Record [${i}] (${item.id}) has oversized fields: ${oversized.join(', ')}`,
        },
      };
    }
    if (item.checklist !== undefined) {
      if (!Array.isArray(item.checklist)) {
        return {
          ok: false,
          status: 400,
          body: { error: `Record [${i}] (${item.id}) checklist must be an array` },
        };
      }
      for (let j = 0; j < item.checklist.length; j++) {
        if (!isValidChecklistItem(item.checklist[j])) {
          return {
            ok: false,
            status: 400,
            body: { error: `Record [${i}] (${item.id}) checklist item [${j}] is invalid` },
          };
        }
      }
    }
    if (item.contacts !== undefined) {
      if (!Array.isArray(item.contacts)) {
        return {
          ok: false,
          status: 400,
          body: { error: `Record [${i}] (${item.id}) contacts must be an array` },
        };
      }
      for (let j = 0; j < item.contacts.length; j++) {
        if (!isValidContactItem(item.contacts[j])) {
          return {
            ok: false,
            status: 400,
            body: { error: `Record [${i}] (${item.id}) contact item [${j}] is invalid` },
          };
        }
      }
    }
    if (item.history !== undefined) {
      if (!Array.isArray(item.history)) {
        return {
          ok: false,
          status: 400,
          body: { error: `Record [${i}] (${item.id}) history must be an array` },
        };
      }
      for (let j = 0; j < item.history.length; j++) {
        if (!isValidHistoryItem(item.history[j])) {
          return {
            ok: false,
            status: 400,
            body: { error: `Record [${i}] (${item.id}) history item [${j}] is invalid` },
          };
        }
      }
    }
  }

  return { ok: true };
}