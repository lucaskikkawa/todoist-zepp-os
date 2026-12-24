// Calendar arithmetic on YYYY-MM-DD strings at noon UTC, so no time zone can shift the day.
const DAY = 86400000;
function parse(date) { const ms = Date.parse(`${date}T12:00:00.000Z`); return Number.isFinite(ms) && /^\d{4}-\d{2}-\d{2}$/.test(date) ? ms : null; }
export function addDays(date, days) { const ms = parse(date); return ms === null ? null : new Date(ms + days * DAY).toISOString().slice(0, 10); }
/** 0 = Sunday … 6 = Saturday. */
export function weekday(date) { const ms = parse(date); return ms === null ? null : new Date(ms).getUTCDay(); }
export function nextWeekday(date, target) {
  const current = weekday(date); if (current === null) return null;
  const ahead = (target - current + 7) % 7 || 7;
  return addDays(date, ahead);
}
export function shortDate(date) { return /^\d{4}-\d{2}-\d{2}/.test(date || '') ? `${date.slice(8, 10)}/${date.slice(5, 7)}` : String(date || ''); }

/** Quick choices offered on the watch, as in common Todoist clients; Saturday and Monday are always ahead of today. */
export function rescheduleTargets(today) {
  if (parse(today) === null) return [];
  return [
    ['hoje', 'Hoje', today], ['amanha', 'Amanhã', addDays(today, 1)], ['depois', 'Depois de amanhã', addDays(today, 2)],
    ['sabado', 'Sábado', nextWeekday(today, 6)], ['segunda', 'Próxima segunda', nextWeekday(today, 1)]
  ].map(([id, label, date]) => ({ id, label, date }));
}

const FLOATING = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}(?::\d{2})?)$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
/**
 * Why a task cannot be rescheduled offline, or null. Recurring rules and fixed-zone times are
 * left to the Todoist app: changing them from a date alone could drop the rule or move the hour.
 */
export function rescheduleBlock(task) {
  if (!task) return 'TASK_NOT_FOUND';
  if (task.local) return 'LOCAL_TASK_NOT_SYNCED';
  const due = task.due;
  if (!due) return null;
  if (due.is_recurring) return 'RESCHEDULE_RECURRING';
  const value = String(due.datetime || due.date || '');
  if (due.timezone || /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return 'RESCHEDULE_FIXED_TIME';
  if (!DATE_ONLY.test(value) && !FLOATING.test(value)) return 'RESCHEDULE_UNKNOWN_DATE';
  return null;
}
/** The due argument for item_update: date only, or the same floating time on the new day. */
export function rescheduledDue(task, date) {
  const value = task.due ? String(task.due.datetime || task.due.date || '') : '';
  const floating = FLOATING.exec(value);
  return { date: floating ? `${date}T${floating[2].length === 5 ? `${floating[2]}:00` : floating[2]}` : date };
}
