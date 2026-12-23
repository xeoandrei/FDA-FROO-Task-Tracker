import { Task, FrooUserPersona } from '../types/task';
import { INITIAL_TASKS } from '../data/initialTasks';
import { DEFAULT_PERSONAS } from '../data/offices';

const TASKS_STORAGE_KEY = 'froo_task_tracker_mysql_cache_v4';
const PERSONA_STORAGE_KEY = 'froo_task_tracker_current_persona_v1';

// Purge legacy localStorage task keys so old cached tasks can never resurrect
try {
  if (typeof window !== 'undefined' && window.localStorage) {
    localStorage.removeItem('froo_task_tracker_data_v1');
    localStorage.removeItem('froo_task_tracker_data_v2');
    localStorage.removeItem('froo_task_tracker_data_v3');
  }
} catch {
  // Ignore storage errors
}

export function getStoredTasks(): Task[] {
  try {
    const raw = localStorage.getItem(TASKS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed;
    }
    return [];
  } catch (e) {
    console.error('Failed to read tasks from localStorage', e);
    return [];
  }
}

export function saveStoredTasks(tasks: Task[]): void {
  try {
    localStorage.setItem(TASKS_STORAGE_KEY, JSON.stringify(tasks));
  } catch (e) {
    console.error('Failed to save tasks to localStorage', e);
  }
}

export function resetStoredTasks(): Task[] {
  try {
    localStorage.removeItem(TASKS_STORAGE_KEY);
  } catch (e) {
    console.error('Failed to reset tasks', e);
  }
  return [];
}

export function getStoredPersona(): FrooUserPersona {
  try {
    const raw = localStorage.getItem(PERSONA_STORAGE_KEY);
    if (!raw) return DEFAULT_PERSONAS[0];
    return JSON.parse(raw);
  } catch (e) {
    return DEFAULT_PERSONAS[0];
  }
}

export function saveStoredPersona(persona: FrooUserPersona): void {
  try {
    localStorage.setItem(PERSONA_STORAGE_KEY, JSON.stringify(persona));
  } catch (e) {
    console.error('Failed to save persona to localStorage', e);
  }
}

function parseLocalIsoDate(dateStr: string): Date | null {
  const match = dateStr.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (match) {
    const y = Number(match[1]);
    const m = Number(match[2]);
    const d = Number(match[3]);
    const dt = new Date(y, m - 1, d);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  const parsed = new Date(dateStr);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function formatDate(dateStr?: string): string {
  if (!dateStr) return '—';
  // If already formatted like "Aug 15, 2026"
  if (/[A-Za-z]{3}\s+\d{1,2},\s+\d{4}/.test(dateStr)) {
    return dateStr;
  }
  const date = parseLocalIsoDate(dateStr);
  if (!date) return dateStr;
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function getDateSpanDays(startDate?: string, endDate?: string): number {
  if (!startDate) return 0;
  if (!endDate || endDate <= startDate) return 1;
  const start = parseLocalIsoDate(startDate);
  const end = parseLocalIsoDate(endDate);
  if (!start || !end) return 1;
  const diffDays = Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
  return diffDays >= 0 ? diffDays + 1 : 1;
}

export function formatDateRange(startDate?: string, endDate?: string): string {
  if (!startDate) return '—';
  if (!endDate || endDate <= startDate) {
    return formatDate(startDate);
  }
  const start = parseLocalIsoDate(startDate);
  const end = parseLocalIsoDate(endDate);
  if (!start || !end) {
    return `${formatDate(startDate)} – ${formatDate(endDate)}`;
  }

  const sameYear = start.getFullYear() === end.getFullYear();
  const sameMonth = sameYear && start.getMonth() === end.getMonth();

  if (sameMonth) {
    const month = start.toLocaleDateString('en-US', { month: 'short' });
    return `${month} ${start.getDate()}–${end.getDate()}, ${start.getFullYear()}`;
  }
  if (sameYear) {
    const startPart = start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const endPart = end.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    return `${startPart} – ${endPart}, ${start.getFullYear()}`;
  }
  return `${formatDate(startDate)} – ${formatDate(endDate)}`;
}

export function formatDateTime(date: Date = new Date()): string {
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function exportTasksToCsv(tasks: Task[]) {
  const headers = ['Task ID', 'Task Title', 'Category', 'Origin', 'Assigned To', 'Region', 'Due Date / Duration', 'Status', 'Priority', 'Outcome', 'Location', 'Remarks'];
  const rows = tasks.map(t => [
    `"${t.id}"`,
    `"${t.taskTitle.replace(/"/g, '""')}"`,
    `"${t.category}"`,
    `"${t.origin}"`,
    `"${t.assignedTo}"`,
    `"${t.region}"`,
    `"${formatDateRange(t.dueDate, t.dueEndDate)}"`,
    `"${t.status}"`,
    `"${t.priority}"`,
    `"${(t.outcome || '').replace(/"/g, '""')}"`,
    `"${(t.location || '').replace(/"/g, '""')}"`,
    `"${(t.remarks || '').replace(/"/g, '""')}"`,
  ]);

  const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `FROO_Tasks_Export_${new Date().toISOString().split('T')[0]}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
