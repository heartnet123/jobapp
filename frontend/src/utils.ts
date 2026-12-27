import type { Stage } from '@jobapp/shared';

/**
 * Returns today's date string in YYYY-MM-DD format using the local timezone.
 */
export function getTodayString(): string {
  const tzoffset = (new Date()).getTimezoneOffset() * 60000;
  return new Date(Date.now() - tzoffset).toISOString().split('T')[0];
}

/**
 * Determines if a reminder date is due (today or in the past).
 */
export function isReminderDue(appOrReminderDate?: string | { reminderDate?: string }): boolean {
  if (!appOrReminderDate) return false;
  const dateStr = typeof appOrReminderDate === 'string' ? appOrReminderDate : appOrReminderDate.reminderDate;
  if (!dateStr) return false;
  return dateStr <= getTodayString();
}

/**
 * Normalizes a Stage name to a lowercase class name suffix (e.g. "Take-home" -> "take-home").
 */
export function stageClass(stage: Stage): string {
  return stage.toLowerCase().replace(/\s+/g, '-');
}

/**
 * Returns a human-readable relative time string (e.g. "just now", "5m ago", "2h ago", "yesterday", "3d ago", "Nov 12").
 */
export function formatRelativeTime(dateInput: string | Date | number): string {
  const date = new Date(dateInput);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  
  if (isNaN(date.getTime())) return '';
  
  const diffSecs = Math.floor(diffMs / 1000);
  if (diffSecs < 10) return 'just now';
  if (diffSecs < 60) return `${diffSecs}s ago`;
  
  const diffMins = Math.floor(diffSecs / 60);
  if (diffMins < 60) return `${diffMins}m ago`;
  
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;
  
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

