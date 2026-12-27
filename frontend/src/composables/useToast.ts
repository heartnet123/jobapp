import { ref } from 'vue';

export interface ToastNotification {
  id: string;
  message: string;
  type: 'success' | 'info' | 'error';
}

export function useToast() {
  const toasts = ref<ToastNotification[]>([]);
  let toastCounter = 0;

  function showToast(message: string, type: ToastNotification['type'] = 'success') {
    const id = `toast-${Date.now()}-${++toastCounter}`;
    toasts.value.push({ id, message, type });
  }

  function removeToast(id: string) {
    toasts.value = toasts.value.filter((t) => t.id !== id);
  }

  return { toasts, showToast, removeToast };
}