import { computed, ref, type Ref } from 'vue';
import type { JobApplication, Stage } from '@jobapp/shared';
import { STAGES } from '@jobapp/shared';

export const APPLICATION_TABS = ['All', ...STAGES] as const;
export type ApplicationTab = (typeof APPLICATION_TABS)[number];

export type SortKey = 'company' | 'stage' | 'location' | 'salary' | 'date';
export type SortOrder = 'asc' | 'desc';

export function parseApplicationDate(dateStr: string): number {
  if (!dateStr) return 0;

  const parsed = Date.parse(dateStr);
  if (!isNaN(parsed)) {
    return parsed;
  }

  const months: Record<string, number> = {
    jan: 0,
    feb: 1,
    mar: 2,
    apr: 3,
    may: 4,
    jun: 5,
    jul: 6,
    aug: 7,
    sep: 8,
    oct: 9,
    nov: 10,
    dec: 11,
  };

  const parts = dateStr.trim().toLowerCase().split(/\s+/);
  if (parts.length === 2) {
    const monthName = parts[0].substring(0, 3);
    const day = parseInt(parts[1], 10);
    if (months[monthName] !== undefined && !isNaN(day)) {
      const year = new Date().getFullYear();
      return new Date(year, months[monthName], day).getTime();
    }
  }

  return 0;
}

export function parseApplicationSalary(salaryStr: string): number {
  if (!salaryStr) return 0;
  const normalized = salaryStr.toLowerCase().trim();
  if (normalized === 'tbd' || normalized === 'unknown') return 0;

  const match = normalized.match(/([0-9.]+)\s*(k|m)?/);
  if (match) {
    const value = parseFloat(match[1]);
    if (isNaN(value)) return 0;
    const multiplierStr = match[2];
    let multiplier = 1;
    if (multiplierStr === 'k') {
      multiplier = 1000;
    } else if (multiplierStr === 'm') {
      multiplier = 1000000;
    }
    return value * multiplier;
  }
  return 0;
}

export function useApplicationFilters(applications: Ref<JobApplication[]>) {
  const activeTab = ref<ApplicationTab>('All');
  const searchQuery = ref('');
  const sortBy = ref<SortKey>(
    (sessionStorage.getItem('job_tracker_sort_by') as SortKey) || 'date',
  );
  const sortOrder = ref<SortOrder>(
    (sessionStorage.getItem('job_tracker_sort_order') as SortOrder) || 'desc',
  );

  function handleSort(key: SortKey) {
    if (sortBy.value === key) {
      sortOrder.value = sortOrder.value === 'asc' ? 'desc' : 'asc';
    } else {
      sortBy.value = key;
      sortOrder.value = key === 'date' || key === 'salary' ? 'desc' : 'asc';
    }
    sessionStorage.setItem('job_tracker_sort_by', sortBy.value);
    sessionStorage.setItem('job_tracker_sort_order', sortOrder.value);
  }

  const filteredApplications = computed(() => {
    const query = searchQuery.value.trim().toLowerCase();

    const temp = applications.value.filter((application) => {
      const matchesTab =
        activeTab.value === 'All' || application.stage === activeTab.value;
      const matchesSearch =
        !query ||
        application.company.toLowerCase().includes(query) ||
        application.role.toLowerCase().includes(query) ||
        (application.location && application.location.toLowerCase().includes(query));

      return matchesTab && matchesSearch;
    });

    return temp.sort((a, b) => {
      let valA: string | number = '';
      let valB: string | number = '';

      if (sortBy.value === 'company') {
        valA = a.company.toLowerCase();
        valB = b.company.toLowerCase();
      } else if (sortBy.value === 'stage') {
        const stageOrderMap: Record<Stage, number> = {
          Applied: 1,
          'Take-home': 2,
          Interview: 3,
          Offer: 4,
          Rejected: 5,
        };
        valA = stageOrderMap[a.stage] || 0;
        valB = stageOrderMap[b.stage] || 0;
      } else if (sortBy.value === 'location') {
        valA = (a.location || 'Remote').toLowerCase();
        valB = (b.location || 'Remote').toLowerCase();
      } else if (sortBy.value === 'salary') {
        valA = parseApplicationSalary(a.salary);
        valB = parseApplicationSalary(b.salary);
      } else if (sortBy.value === 'date') {
        valA = parseApplicationDate(a.date);
        valB = parseApplicationDate(b.date);
      }

      if (valA < valB) return sortOrder.value === 'asc' ? -1 : 1;
      if (valA > valB) return sortOrder.value === 'asc' ? 1 : -1;

      if (sortBy.value !== 'date') {
        const dateA = parseApplicationDate(a.date);
        const dateB = parseApplicationDate(b.date);
        if (dateA !== dateB) return dateB - dateA;
      }
      return b.id.localeCompare(a.id);
    });
  });

  const searchFilteredApplications = computed(() => {
    const query = searchQuery.value.trim().toLowerCase();
    if (!query) return applications.value;

    return applications.value.filter(
      (app) =>
        app.company.toLowerCase().includes(query) ||
        app.role.toLowerCase().includes(query) ||
        (app.location && app.location.toLowerCase().includes(query)),
    );
  });

  return {
    activeTab,
    searchQuery,
    sortBy,
    sortOrder,
    handleSort,
    filteredApplications,
    searchFilteredApplications,
    tabs: APPLICATION_TABS,
  };
}