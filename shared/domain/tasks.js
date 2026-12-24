import { clone, fail } from '../storage/integrity.js';

// Schema 2 adds optional labels; schema 1 (v0.1.0) data stays readable and is normalized on read.
export const SCHEMA_VERSION = 2;

export function normalizeLabels(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  value.forEach((label) => { if (typeof label === 'string' && label.trim()) seen.add(label.trim()); });
  return Array.from(seen);
}

export function normalizeTask(input) {
  if (!input || (typeof input.id !== 'string' && typeof input.id !== 'number')) fail('INVALID_TASK');
  const title = input.title === undefined ? input.content : input.title;
  if (typeof title !== 'string' || !String(input.id)) fail('INVALID_TASK');
  return {
    id: String(input.id), title,
    projectId: input.projectId === undefined ? String(input.project_id || '') : String(input.projectId),
    projectName: input.projectName || '',
    parentId: input.parentId === undefined ? (input.parent_id ? String(input.parent_id) : null) : (input.parentId ? String(input.parentId) : null),
    labels: normalizeLabels(input.labels),
    priority: [1, 2, 3, 4].includes(Number(input.priority)) ? Number(input.priority) : 1,
    due: input.due ? clone(input.due) : null,
    revision: input.revision === undefined ? (input.updated_at || null) : input.revision
  };
}

/** Scheduling identity of a due date: date or date-time, zone and recurrence; server text is ignored. */
export function dueKey(due) {
  if (!due) return null;
  return JSON.stringify([due.datetime || due.date || null, due.timezone || null, Boolean(due.is_recurring)]);
}

export function dueDate(task, timezoneOffsetMinutes = new Date().getTimezoneOffset()) {
  if (!task.due) return null;
  const value = String(task.due.datetime || task.due.date || '');
  // Date-only and floating times are calendar values, not UTC instants. A
  // documented explicit ISO offset, however, must be displayed on the watch's
  // local day even if Todoist's source timezone has a different calendar date.
  if (/T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) {
    const instant = new Date(value).getTime();
    if (Number.isFinite(instant) && Number.isFinite(timezoneOffsetMinutes)) {
      return new Date(instant - timezoneOffsetMinutes * 60000).toISOString().slice(0, 10);
    }
  }
  return value.slice(0, 10) || null;
}

export function taskGroup(task, today, timezoneOffsetMinutes) {
  const date = dueDate(task, timezoneOffsetMinutes);
  if (!date) return 'no_date';
  if (date < today) return 'overdue';
  if (date === today) return 'today';
  return 'upcoming';
}

/** Local filter shared by the store and the pages: every given criterion must match. */
export function matchesFilter(task, { projectId, label } = {}) {
  if (projectId !== undefined && projectId !== null && task.projectId !== String(projectId)) return false;
  if (label !== undefined && label !== null && !task.labels.includes(label)) return false;
  return true;
}

// Todoist priority 4 is the most urgent (shown as P1). Color is never the only cue: every level has text.
const PRIORITIES = {
  4: { label: 'P1', name: 'Urgente', color: 0xff6b6b },
  3: { label: 'P2', name: 'Alta', color: 0xffa94d },
  2: { label: 'P3', name: 'Média', color: 0x6bb8ff },
  1: { label: 'P4', name: 'Normal', color: 0x8d99a6 }
};
export function priorityInfo(priority) { return PRIORITIES[priority] || PRIORITIES[1]; }
