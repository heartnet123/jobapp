import { computed, ref, type Ref } from 'vue';
import type { JobApplication } from '@jobapp/shared';
import { getTodayString, isReminderDue } from '../utils';
import { saveApplication as persistApplication } from '../api/applications';
import type { ToastNotification } from './useToast';

type ShowToast = (message: string, type?: ToastNotification['type']) => void;

export function useReminders(
  applications: Ref<JobApplication[]>,
  showToast: ShowToast,
  withApplicationSaveLock: <T>(applicationId: string, fn: () => Promise<T>) => Promise<T>,
  openEditEntry: (app: JobApplication) => void,
) {
  const isNotificationsOpen = ref(false);
  const desktopNotificationsEnabled = ref(false);
  const notificationContainerRef = ref<HTMLElement | null>(null);
  let notificationInterval: number | undefined;

  const categorizedReminders = computed(() => {
    const todayStr = getTodayString();
    const overdue: JobApplication[] = [];
    const today: JobApplication[] = [];

    applications.value.forEach((app) => {
      if (app.reminderDate) {
        if (app.reminderDate < todayStr) {
          overdue.push(app);
        } else if (app.reminderDate === todayStr) {
          today.push(app);
        }
      }
    });

    return { overdue, today };
  });

  const dueRemindersCount = computed(() => {
    return categorizedReminders.value.overdue.length + categorizedReminders.value.today.length;
  });

  const dismissedHash = ref(sessionStorage.getItem('job_tracker_dismissed_reminders_hash') || '');

  const currentDueHash = computed(() => {
    const ids = [
      ...categorizedReminders.value.overdue.map((a) => a.id),
      ...categorizedReminders.value.today.map((a) => a.id),
    ];
    return ids.sort().join(',');
  });

  const showNotificationBar = computed(() => {
    if (dueRemindersCount.value === 0) return false;
    return dismissedHash.value !== currentDueHash.value;
  });

  function dismissNotificationBar() {
    dismissedHash.value = currentDueHash.value;
    sessionStorage.setItem('job_tracker_dismissed_reminders_hash', currentDueHash.value);
  }

  function handleDocumentClick(e: MouseEvent) {
    if (
      isNotificationsOpen.value &&
      notificationContainerRef.value &&
      !notificationContainerRef.value.contains(e.target as Node)
    ) {
      isNotificationsOpen.value = false;
    }
  }

  function handleNotificationKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' && isNotificationsOpen.value) {
      isNotificationsOpen.value = false;
    }
  }

  function toggleNotificationsDropdown() {
    isNotificationsOpen.value = !isNotificationsOpen.value;
  }

  async function dismissReminder(appId: string) {
    try {
      await withApplicationSaveLock(appId, async () => {
        const index = applications.value.findIndex((app) => app.id === appId);
        if (index === -1) {
          return;
        }
        const app = applications.value[index];
        const body = { ...app };
        delete body.reminderDate;
        const saved = await persistApplication(body, false);
        applications.value[index] = saved;
        showToast(`Reminder cleared for ${saved.company}`, 'info');
      });
    } catch (err) {
      console.error('Failed to clear reminder:', err);
      showToast('Failed to clear reminder. Please try again.', 'error');
    }
  }

  function handleNotificationClick(app: JobApplication) {
    openEditEntry(app);
    isNotificationsOpen.value = false;
  }

  function checkNotificationPermission() {
    if ('Notification' in window) {
      const pref = localStorage.getItem('job_tracker_desktop_notif_pref');
      desktopNotificationsEnabled.value = Notification.permission === 'granted' && pref === 'true';
    }
  }

  async function toggleDesktopNotifications() {
    if (!('Notification' in window)) {
      showToast('Browser notifications not supported by this browser', 'error');
      return;
    }

    if (Notification.permission === 'denied') {
      showToast(
        'Notifications are blocked by your browser settings. Please enable them manually.',
        'error',
      );
      return;
    }

    if (Notification.permission === 'granted') {
      const isCurrentlyEnabled = desktopNotificationsEnabled.value;
      localStorage.setItem('job_tracker_desktop_notif_pref', String(!isCurrentlyEnabled));
      desktopNotificationsEnabled.value = !isCurrentlyEnabled;
      showToast(
        desktopNotificationsEnabled.value
          ? 'Desktop notifications enabled'
          : 'Desktop notifications muted',
        'info',
      );
    } else {
      const permission = await Notification.requestPermission();
      if (permission === 'granted') {
        localStorage.setItem('job_tracker_desktop_notif_pref', 'true');
        desktopNotificationsEnabled.value = true;
        showToast('Desktop notifications enabled!', 'success');
        new Notification('🔔 Job Tracker Reminders Enabled', {
          body: 'We will notify you when it is time to follow up on your applications!',
        });
      } else {
        localStorage.setItem('job_tracker_desktop_notif_pref', 'false');
        desktopNotificationsEnabled.value = false;
        showToast('Notification permission denied', 'info');
      }
    }
  }

  function triggerBrowserNotifications() {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    if (localStorage.getItem('job_tracker_desktop_notif_pref') === 'false') return;

    const dueApps = applications.value.filter((app) => isReminderDue(app));
    if (dueApps.length === 0) return;

    const notifiedAppsCached = sessionStorage.getItem('job_tracker_notified_apps');
    const notifiedAppIds = notifiedAppsCached ? JSON.parse(notifiedAppsCached) : [];

    const newDueApps = dueApps.filter((app) => !notifiedAppIds.includes(app.id));

    if (newDueApps.length > 0) {
      if (newDueApps.length === 1) {
        const app = newDueApps[0];
        new Notification(`🔔 Follow up: ${app.company}`, {
          body: `Reminder to follow up for the ${app.role} position today!`,
          tag: app.id,
        });
      } else {
        new Notification(`🔔 Job Follow-up Reminders`, {
          body: `You have ${newDueApps.length} applications due for a follow-up today!`,
        });
      }

      const updatedIds = [...notifiedAppIds, ...newDueApps.map((a) => a.id)];
      sessionStorage.setItem('job_tracker_notified_apps', JSON.stringify(updatedIds));
    }
  }

  function setupReminderListeners() {
    checkNotificationPermission();
    setTimeout(() => {
      triggerBrowserNotifications();
    }, 1000);

    notificationInterval = window.setInterval(() => {
      triggerBrowserNotifications();
    }, 5 * 60 * 1000);

    document.addEventListener('click', handleDocumentClick);
    document.addEventListener('keydown', handleNotificationKeydown);
  }

  function teardownReminderListeners() {
    if (notificationInterval) {
      clearInterval(notificationInterval);
    }
    document.removeEventListener('click', handleDocumentClick);
    document.removeEventListener('keydown', handleNotificationKeydown);
  }

  return {
    setupReminderListeners,
    teardownReminderListeners,
    isNotificationsOpen,
    desktopNotificationsEnabled,
    notificationContainerRef,
    categorizedReminders,
    dueRemindersCount,
    showNotificationBar,
    dismissNotificationBar,
    toggleNotificationsDropdown,
    dismissReminder,
    handleNotificationClick,
    toggleDesktopNotifications,
  };
}