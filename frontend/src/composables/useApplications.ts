import { ref } from 'vue';
import type { JobApplication, Stage } from '@jobapp/shared';
import {
  deleteApplicationById,
  fetchApplications,
  saveApplication as persistApplication,
} from '../api/applications';
import type { ToastNotification } from './useToast';

type ShowToast = (message: string, type?: ToastNotification['type']) => void;

export function useApplications(showToast: ShowToast) {
  const applications = ref<JobApplication[]>([]);
  const isDrawerOpen = ref(false);
  const selectedApplication = ref<JobApplication | null>(null);

  const applicationSaveTails = new Map<string, Promise<void>>();

  async function withApplicationSaveLock<T>(
    applicationId: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    const previous = applicationSaveTails.get(applicationId) ?? Promise.resolve();
    let releaseTail!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseTail = resolve;
    });
    const tail = previous.then(() => gate);
    applicationSaveTails.set(applicationId, tail);
    await previous;
    try {
      return await fn();
    } finally {
      releaseTail();
      if (applicationSaveTails.get(applicationId) === tail) {
        applicationSaveTails.delete(applicationId);
      }
    }
  }

  function mergeDrawerApplicationSave(
    latest: JobApplication | undefined,
    incoming: JobApplication,
  ): JobApplication {
    if (!latest) {
      return incoming;
    }
    return {
      ...latest,
      ...incoming,
      id: latest.id,
    };
  }

  async function loadApplications() {
    try {
      applications.value = await fetchApplications();
    } catch (err) {
      console.error('Failed to load applications from SQLite database:', err);
      applications.value = [];
      showToast(
        'Cannot connect to SQLite database. Please start the daemon and refresh.',
        'error',
      );
    }
  }

  function openNewEntry() {
    selectedApplication.value = null;
    isDrawerOpen.value = true;
  }

  function openEditEntry(app: JobApplication) {
    selectedApplication.value = app;
    isDrawerOpen.value = true;
  }

  async function handleSave(updatedApp: JobApplication) {
    const index = applications.value.findIndex((a) => a.id === updatedApp.id);
    const isNew = index === -1;

    try {
      await withApplicationSaveLock(updatedApp.id, async () => {
        const latest = applications.value.find((a) => a.id === updatedApp.id);
        const body = isNew ? updatedApp : mergeDrawerApplicationSave(latest, updatedApp);
        const saved = await persistApplication(body, isNew);
        const currentIndex = applications.value.findIndex((a) => a.id === saved.id);
        if (currentIndex === -1) {
          applications.value.unshift(saved);
        } else {
          applications.value[currentIndex] = saved;
        }
        showToast(
          isNew ? `Added entry for ${saved.company}` : `Updated entry for ${saved.company}`,
          'success',
        );
        isDrawerOpen.value = false;
      });
    } catch (err) {
      console.error('Failed to save application:', err);
      showToast('Failed to save application. Please try again.', 'error');
    }
  }

  async function handleDelete(id: string) {
    const appToDelete = applications.value.find((a) => a.id === id);
    if (appToDelete) {
      applications.value = applications.value.filter((a) => a.id !== id);
      showToast(`Deleted ${appToDelete.company} tracking`, 'info');
      await deleteApplicationById(id);
    }
    isDrawerOpen.value = false;
  }

  async function handleUpdateStage(id: string, newStage: Stage) {
    try {
      await withApplicationSaveLock(id, async () => {
        const index = applications.value.findIndex((a) => a.id === id);
        if (index === -1) {
          return;
        }
        const app = applications.value[index];
        const oldStage = app.stage;
        if (oldStage === newStage) {
          return;
        }
        const saved = await persistApplication({ ...app, stage: newStage }, false);
        const savedIndex = applications.value.findIndex((a) => a.id === id);
        if (savedIndex !== -1) {
          applications.value[savedIndex] = saved;
        }
        showToast(`${saved.company} stage moved from ${oldStage} → ${newStage}`, 'success');
      });
    } catch (err) {
      console.error('Failed to update stage:', err);
      showToast('Failed to update stage. Please try again.', 'error');
    }
  }

  return {
    applications,
    isDrawerOpen,
    selectedApplication,
    loadApplications,
    openNewEntry,
    openEditEntry,
    handleSave,
    handleDelete,
    handleUpdateStage,
    withApplicationSaveLock,
  };
}