import type { ActivityLogEntry, JobApplication } from './types.ts';

function randSuffix(): number {
  return Math.floor(Math.random() * 10000);
}

export function createApplicationCreationLog(app: JobApplication): ActivityLogEntry {
  return {
    id: `log-${Date.now()}-creation-${randSuffix()}`,
    timestamp: new Date().toISOString(),
    type: 'creation',
    message: `Opportunity tracked for ${app.company} at stage ${app.stage}`,
  };
}

/**
 * Compares two versions of an application and generates activity log entries for all detected changes.
 */
export function detectChangesAndGenerateLogs(
  oldApp: JobApplication,
  newApp: JobApplication,
): ActivityLogEntry[] {
  const logs: ActivityLogEntry[] = [];
  const timestamp = new Date().toISOString();

  if (oldApp.stage !== newApp.stage) {
    logs.push({
      id: `log-${Date.now()}-stage-${randSuffix()}`,
      timestamp,
      type: 'stage_change',
      message: `Stage moved from ${oldApp.stage} → ${newApp.stage}`,
    });
  }

  if ((oldApp.notes || '') !== (newApp.notes || '')) {
    const oldNotesExist = !!oldApp.notes?.trim();
    const newNotesExist = !!newApp.notes?.trim();
    let message = 'Notes updated';
    if (!oldNotesExist && newNotesExist) {
      message = 'Note added';
    } else if (oldNotesExist && !newNotesExist) {
      message = 'Note removed';
    }
    logs.push({
      id: `log-${Date.now()}-notes-${randSuffix()}`,
      timestamp,
      type: 'note_update',
      message,
    });
  }

  const fieldsToCompare: Array<{
    key: keyof JobApplication;
    label: string;
    isUrl?: boolean;
  }> = [
    { key: 'company', label: 'Company name' },
    { key: 'role', label: 'Job title' },
    { key: 'location', label: 'Location' },
    { key: 'salary', label: 'Estimated salary' },
    { key: 'workMode', label: 'Work mode' },
    { key: 'url', label: 'Job posting URL', isUrl: true },
    { key: 'date', label: 'Applied date' },
    { key: 'reminderDate', label: 'Follow-up reminder' },
  ];

  for (const { key, label, isUrl } of fieldsToCompare) {
    const oldVal = oldApp[key];
    const newVal = newApp[key];

    if (oldVal !== newVal) {
      let message = '';
      if (!oldVal && newVal) {
        message = isUrl ? `${label} added` : `${label} set to "${newVal}"`;
      } else if (oldVal && !newVal) {
        message = `${label} cleared`;
      } else {
        message = isUrl ? `${label} updated` : `${label} updated to "${newVal}"`;
      }

      logs.push({
        id: `log-${Date.now()}-${String(key)}-${randSuffix()}`,
        timestamp,
        type: 'field_edit',
        message,
      });
    }
  }

  const oldChecklist = oldApp.checklist || [];
  const newChecklist = newApp.checklist || [];

  for (const oldItem of oldChecklist) {
    const newItem = newChecklist.find((i) => i.id === oldItem.id);
    if (newItem && oldItem.done !== newItem.done) {
      logs.push({
        id: `log-${Date.now()}-checklist-toggle-${oldItem.id}-${randSuffix()}`,
        timestamp,
        type: 'checklist_toggle',
        message: newItem.done
          ? `Task completed: "${newItem.text}"`
          : `Task marked incomplete: "${newItem.text}"`,
      });
    }
  }

  for (const newItem of newChecklist) {
    const exists = oldChecklist.some((i) => i.id === newItem.id);
    if (!exists) {
      logs.push({
        id: `log-${Date.now()}-checklist-add-${newItem.id}-${randSuffix()}`,
        timestamp,
        type: 'checklist_toggle',
        message: `Task added: "${newItem.text}"`,
      });
    }
  }

  for (const oldItem of oldChecklist) {
    const exists = newChecklist.some((i) => i.id === oldItem.id);
    if (!exists) {
      logs.push({
        id: `log-${Date.now()}-checklist-remove-${oldItem.id}-${randSuffix()}`,
        timestamp,
        type: 'checklist_toggle',
        message: `Task removed: "${oldItem.text}"`,
      });
    }
  }

  const oldContacts = oldApp.contacts || [];
  const newContacts = newApp.contacts || [];

  for (const newC of newContacts) {
    const exists = oldContacts.some((c) => c.id === newC.id);
    if (!exists) {
      const contactInfo = newC.role ? `${newC.name} (${newC.role})` : newC.name;
      logs.push({
        id: `log-${Date.now()}-contact-add-${newC.id}-${randSuffix()}`,
        timestamp,
        type: 'contact_update',
        message: `Contact added: ${contactInfo}`,
      });
    }
  }

  for (const oldC of oldContacts) {
    const exists = newContacts.some((c) => c.id === oldC.id);
    if (!exists) {
      logs.push({
        id: `log-${Date.now()}-contact-remove-${oldC.id}-${randSuffix()}`,
        timestamp,
        type: 'contact_update',
        message: `Contact removed: ${oldC.name || oldC.role || 'Unnamed Contact'}`,
      });
    }
  }

  for (const newC of newContacts) {
    const oldC = oldContacts.find((c) => c.id === newC.id);
    if (
      oldC &&
      (oldC.name !== newC.name ||
        oldC.role !== newC.role ||
        oldC.email !== newC.email ||
        oldC.phone !== newC.phone ||
        oldC.linkedIn !== newC.linkedIn ||
        oldC.notes !== newC.notes)
    ) {
      logs.push({
        id: `log-${Date.now()}-contact-edit-${newC.id}-${randSuffix()}`,
        timestamp,
        type: 'contact_update',
        message: `Contact updated: ${newC.name || newC.role || 'Unnamed Contact'}`,
      });
    }
  }

  return logs;
}