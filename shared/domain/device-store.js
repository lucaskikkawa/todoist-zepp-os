import { checkedWrite, clone, decode, fail } from '../storage/integrity.js';
import { Journal } from '../storage/journal.js';
import { dueKey, matchesFilter, normalizeTask, SCHEMA_VERSION, taskGroup } from './tasks.js';
import { dateInLocalTimezone, isRecurring, isSimpleDaily, nextDailyDate } from '../recurrence/daily.js';
import { PREFERENCE_DEFAULTS, sanitizePreferences } from './preferences.js';
import { rescheduleBlock, rescheduledDue } from './schedule.js';

function defaultUuid() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const random = Math.floor(Math.random() * 16);
    return (char === 'x' ? random : (random & 3) | 8).toString(16);
  });
}
function safeId(value) { return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,120}$/.test(value); }
function validManifest(value) {
  return value && (value.version === 1 || value.version === 2) && safeId(value.id) && typeof value.accountId === 'string' &&
    Number.isSafeInteger(value.sequence) && Number.isSafeInteger(value.count) && value.count >= 0 &&
    Array.isArray(value.blocks) && value.blocks.every((block) => Number.isSafeInteger(block.count) && typeof block.name === 'string');
}

const VIEW_MODES = ['home', 'group', 'projects', 'labels', 'project', 'label'];
function sanitizeView(view) {
  if (!view || typeof view !== 'object' || !VIEW_MODES.includes(view.mode)) return null;
  const text = (value) => (typeof value === 'string' ? value.slice(0, 120) : null);
  return {
    mode: view.mode, group: ['overdue', 'today', 'upcoming', 'no_date'].includes(view.group) ? view.group : null,
    projectId: text(view.projectId), label: text(view.label), filterName: text(view.filterName),
    offset: Number.isSafeInteger(view.offset) && view.offset >= 0 ? view.offset : 0
  };
}

export function createDeviceStore(fs, options = {}) {
  return new DeviceStore(fs, options);
}

export class DeviceStore {
  constructor(fs, { now = () => new Date(), uuid = defaultUuid, readOnly = false } = {}) {
    this.fs = fs; this.now = now; this.uuid = uuid;
    this.readOnly = readOnly;
    this.readOnlyReason = null;
    try {
      this.journal = new Journal(fs);
    } catch (error) {
      if (!readOnly) throw error;
      // Corrupt queue files remain untouched. Raw cached tasks are still useful
      // for consultation, but their local completion overlay cannot be trusted.
      this.readOnlyReason = error.code || 'QUEUE_UNREADABLE';
      this.journal = { state: { version: 1, sequence: 0, accountId: null, completions: [], operations: [] } };
    }
    this.staging = null;
    this.recoveryWarning = null;
    this.manifest = this.recoverManifest();
  }
  assertWritable() { if (this.readOnly) fail('READ_ONLY_CACHE'); }
  recoverManifest() {
    const raws = [this.fs.read('tasks-a.json'), this.fs.read('tasks-b.json')];
    const candidates = raws.map(decode).filter(validManifest).sort((a, b) => b.sequence - a.sequence);
    for (const manifest of candidates) {
      try {
        this.validateGeneration(manifest);
        if (this.journal.state.accountId && manifest.accountId !== this.journal.state.accountId) continue;
        if (manifest !== candidates[0]) this.recoveryWarning = 'CACHE_RECOVERED';
        return manifest;
      } catch { this.recoveryWarning = 'CACHE_RECOVERED'; }
    }
    if (raws.some((raw) => raw !== null && raw !== undefined)) this.recoveryWarning = 'CACHE_CORRUPT';
    return null;
  }
  readBlock(block) {
    const payload = decode(this.fs.read(block.name));
    if (!payload || (payload.version !== 1 && payload.version !== 2) || !Array.isArray(payload.tasks) || payload.tasks.length !== block.count) fail('CACHE_CORRUPT');
    return payload.tasks;
  }
  validateGeneration(manifest) {
    let count = 0;
    const ids = new Set();
    manifest.blocks.forEach((block) => {
      this.readBlock(block).forEach((task) => {
        normalizeTask(task);
        if (ids.has(task.id)) fail('DUPLICATE_TASK');
        ids.add(task.id); count += 1;
      });
    });
    if (count !== manifest.count) fail('INCOMPLETE_GENERATION');
    return ids;
  }
  metadata() {
    return {
      accountId: this.journal.state.accountId || (this.manifest && this.manifest.accountId) || null,
      generation: this.manifest ? this.manifest.id : null,
      count: this.manifest ? this.manifest.count : 0,
      lastSync: this.manifest ? this.manifest.syncedAt : null,
      schemaVersion: this.manifest ? this.manifest.version : null,
      legacySchema: Boolean(this.manifest && this.manifest.version < SCHEMA_VERSION),
      recoveryWarning: this.recoveryWarning,
      readOnly: this.readOnly,
      readOnlyReason: this.readOnlyReason
    };
  }
  beginGeneration({ id, accountId, blockCount, count, syncedAt }) {
    this.assertWritable();
    if (!safeId(id) || !accountId || typeof accountId !== 'string' || !Number.isSafeInteger(blockCount) || blockCount < 0 || !Number.isSafeInteger(count) || count < 0) fail('INVALID_GENERATION');
    const bound = this.metadata().accountId;
    if (bound && bound !== accountId) fail('ACCOUNT_MISMATCH');
    // IDs are immutable: never overwrite blocks belonging to a committed generation.
    const existing = ['tasks-a.json', 'tasks-b.json'].map((name) => decode(this.fs.read(name))).filter(validManifest);
    if (existing.some((manifest) => manifest.id === id)) fail('GENERATION_EXISTS');
    const abandoned = decode(this.fs.read('tasks-staging.json'));
    if (abandoned && safeId(abandoned.id) && Number.isSafeInteger(abandoned.blockCount) && abandoned.blockCount >= 0 && !existing.some((manifest) => manifest.id === abandoned.id)) {
      for (let index = 0; index < abandoned.blockCount; index += 1) this.fs.remove(`tasks-${abandoned.id}-${index}.json`);
    }
    // Persist the deterministic block range before the first block is written.
    // Interrupted transfers can then be reclaimed without listing the filesystem.
    checkedWrite(this.fs, 'tasks-staging.json', { id, blockCount });
    this.staging = { version: SCHEMA_VERSION, id, accountId, blockCount, count, syncedAt: syncedAt || this.now().toISOString(), blocks: [] };
  }
  stageBlock(id, index, tasks) {
    this.assertWritable();
    const staging = this.staging;
    if (!staging || staging.id !== id || !Number.isSafeInteger(index) || index < 0 || index >= staging.blockCount || !Array.isArray(tasks)) fail('INVALID_BLOCK');
    const normalized = tasks.map(normalizeTask);
    const block = { name: `tasks-${id}-${index}.json`, count: normalized.length };
    checkedWrite(this.fs, block.name, { version: SCHEMA_VERSION, tasks: normalized });
    staging.blocks[index] = block;
  }
  activateGeneration(id) {
    this.assertWritable();
    const staging = this.staging;
    if (!staging || staging.id !== id || staging.blocks.length !== staging.blockCount || staging.blocks.some((block) => !block)) fail('INCOMPLETE_GENERATION');
    // Sparse arrays are checked explicitly; Array#some skips holes.
    for (let index = 0; index < staging.blockCount; index += 1) if (!staging.blocks[index]) fail('INCOMPLETE_GENERATION');
    const activeIds = this.validateGeneration(staging);
    const next = clone(staging);
    // An observed absence lets a later reappearance count as reopening even
    // when a remote record has no revision. Bind this evidence to the cache.
    const absent = new Set(this.manifest && this.manifest.observedAbsent ? this.manifest.observedAbsent : []);
    this.journal.state.completions.forEach((event) => {
      const operation = this.journal.state.operations.find((op) => op.uuid === event.operationUuid);
      if (operation && operation.state === 'confirmed' && !activeIds.has(event.taskId)) absent.add(event.id);
    });
    // Evidence is kept only for completions still in the journal; compacted ones need none.
    const known = new Set(this.journal.state.completions.map((event) => event.id));
    next.observedAbsent = Array.from(absent).filter((id) => known.has(id));
    delete next.blockCount;
    next.sequence = (this.manifest ? this.manifest.sequence : 0) + 1;
    if (!this.journal.state.accountId) this.journal.commit((state) => { state.accountId = next.accountId; });
    const name = next.sequence % 2 ? 'tasks-a.json' : 'tasks-b.json';
    const displaced = decode(this.fs.read(name));
    checkedWrite(this.fs, name, next);
    this.manifest = next;
    this.staging = null;
    this.recoveryWarning = null;
    try { this.fs.remove('tasks-staging.json'); } catch { /* Next begin ignores committed IDs. */ }
    // Only the generation displaced from the third slot is eligible for deletion.
    if (validManifest(displaced) && displaced.id !== next.id) displaced.blocks.forEach((block) => {
      try { this.fs.remove(block.name); } catch { /* Cleanup failure does not invalidate committed data. */ }
    });
    return this.metadata();
  }
  forEachTask(callback) {
    // Schema 1 tasks (v0.1.0) gain their new fields here, without rewriting the committed files.
    if (this.manifest) this.manifest.blocks.forEach((block) => this.readBlock(block).forEach((task) => callback(normalizeTask(task))));
    // Tasks created on the watch are listed until a newer generation brings the server copy.
    this.localTasks().forEach((task) => callback(task));
  }
  localTasks() {
    return this.journal.state.operations.filter((op) => op.kind === 'create' && op.localTask && op.state !== 'resolved' && !this.reflected(op))
      .map((op) => ({ ...normalizeTask(op.localTask), projectName: op.localTask.projectName, local: true, localState: op.state }));
  }
  rawTask(id) {
    let found = null;
    this.forEachTask((task) => { if (task.id === String(id)) found = task; });
    return found ? clone(found) : null;
  }
  /** An operation's own effect is in the cache once a generation newer than its confirmation is active. */
  reflected(operation) {
    return operation.state === 'confirmed' && operation.confirmedGenerationSequence !== undefined &&
      Boolean(this.manifest) && this.manifest.sequence > operation.confirmedGenerationSequence;
  }
  /** Local edits still to be shown over the cache: pending, retrying, or confirmed but not yet re-read. */
  activeEdits(taskId, kind) {
    return this.journal.state.operations.filter((op) => op.taskId === taskId && op.kind === kind &&
      !['conflict', 'resolved'].includes(op.state) && !this.reflected(op));
  }
  /** Latest own operation on a task whose effect the cache does not show yet; later operations build on it. */
  unreflectedPredecessor(taskId) {
    const list = this.journal.state.operations.filter((op) => op.taskId === taskId && op.state !== 'resolved' && op.command && !this.reflected(op));
    return list.length ? list[list.length - 1] : null;
  }
  completionView(task) {
    const events = this.journal.state.completions.filter((event) => event.taskId === task.id && !event.resolved);
    if (!events.length) return task;
    if (!isRecurring(task)) {
      const hidden = events.some((event) => {
        const operation = this.journal.state.operations.find((op) => op.uuid === event.operationUuid);
        return !operation || operation.state !== 'confirmed' || event.confirmedGenerationSequence === undefined ||
          !this.manifest || this.manifest.sequence <= event.confirmedGenerationSequence ||
          (task.revision === event.originalRevision && !(this.manifest.observedAbsent || []).includes(event.id));
      });
      return hidden ? null : task;
    }
    const latest = events[events.length - 1];
    // Never mask a recurrence change received from the server (our own close or another client),
    // whether or not the rule could be advanced locally.
    if (dueKey(latest.originalDue) !== dueKey(task.due)) return task;
    if (!latest.nextDue) return null;
    return { ...task, due: { ...task.due, date: latest.nextDue } };
  }
  effectiveTask(task) {
    const visible = this.completionView(task);
    if (!visible) return null;
    const edits = this.activeEdits(task.id, 'reschedule');
    if (!edits.length) return visible;
    return { ...visible, due: clone(edits[edits.length - 1].localDue) };
  }
  getTask(id) { const task = this.rawTask(id); return task ? this.effectiveTask(task) : null; }
  listTasks({ group, projectId, label, offset = 0, limit = 20, timezoneOffsetMinutes = this.now().getTimezoneOffset(), today = dateInLocalTimezone(this.now().toISOString(), timezoneOffsetMinutes) } = {}) {
    const tasks = []; let count = 0;
    this.forEachTask((raw) => {
      const task = this.effectiveTask(raw);
      if (!task || (group && taskGroup(task, today, timezoneOffsetMinutes) !== group) || !matchesFilter(task, { projectId, label })) return;
      if (count >= offset && tasks.length < limit) tasks.push(task);
      count += 1;
    });
    const counts = this.childCounts(tasks.map((task) => task.id));
    return { tasks: tasks.map((task) => ({ ...task, childCount: counts[task.id] || 0 })), total: count, offset, hasMore: offset + tasks.length < count };
  }
  /** One pass over the cache: active tasks per date group, for the home screen. */
  groupCounts({ timezoneOffsetMinutes = this.now().getTimezoneOffset(), today = dateInLocalTimezone(this.now().toISOString(), timezoneOffsetMinutes) } = {}) {
    const counts = { overdue: 0, today: 0, upcoming: 0, no_date: 0 };
    this.forEachTask((raw) => { const task = this.effectiveTask(raw); if (task) counts[taskGroup(task, today, timezoneOffsetMinutes)] += 1; });
    return counts;
  }
  childCounts(parentIds) {
    const wanted = new Set(parentIds); const counts = {};
    if (!wanted.size) return counts;
    this.forEachTask((raw) => {
      if (!raw.parentId || !wanted.has(raw.parentId) || !this.effectiveTask(raw)) return;
      counts[raw.parentId] = (counts[raw.parentId] || 0) + 1;
    });
    return counts;
  }
  /** Active direct children, as the completion guard sees them. */
  children(id) {
    const found = [];
    this.forEachTask((raw) => { if (raw.parentId === String(id)) { const child = this.effectiveTask(raw); if (child) found.push(child); } });
    return found;
  }
  /** Projects and labels present in active tasks; ordered by name for stable pagination. */
  facets() {
    const projects = new Map(); const labels = new Map();
    this.forEachTask((raw) => {
      const task = this.effectiveTask(raw);
      if (!task) return;
      const project = projects.get(task.projectId) || { id: task.projectId, name: task.projectName, count: 0 };
      if (!project.name && task.projectName) project.name = task.projectName;
      project.count += 1; projects.set(task.projectId, project);
      task.labels.forEach((name) => labels.set(name, { name, count: (labels.get(name) || { count: 0 }).count + 1 }));
    });
    const byName = (x, y) => (x.name || '').localeCompare(y.name || '') || String(x.id || '').localeCompare(String(y.id || ''));
    return { projects: Array.from(projects.values()).sort(byName), labels: Array.from(labels.values()).sort(byName) };
  }
  readPrefs() {
    const stored = decode(this.fs.read('prefs.json'));
    const valid = stored && stored.version === 1;
    // prefs.json v1 from v0.2 has only the two booleans; sanitizePreferences maps resumeLastView to startView.
    const prefs = valid ? sanitizePreferences(stored) : { ...PREFERENCE_DEFAULTS };
    return { ...prefs, resumeLastView: prefs.startView === 'ultima', lastView: valid && prefs.startView === 'ultima' ? sanitizeView(stored.lastView) : null };
  }
  preferences() { const { lastView, ...prefs } = this.readPrefs(); return prefs; }
  writePrefs(prefs) {
    const { resumeLastView, ...rest } = prefs;
    checkedWrite(this.fs, 'prefs.json', { version: 1, ...rest, resumeLastView: rest.startView === 'ultima' });
  }
  /** Safe defaults: anything not strictly valid keeps the previous value. */
  setPreferences(input) {
    this.assertWritable();
    if (!input || typeof input !== 'object') return this.preferences();
    const current = this.readPrefs();
    const next = sanitizePreferences(input, current);
    next.lastView = next.startView === 'ultima' ? current.lastView : null;
    this.writePrefs(next);
    return this.preferences();
  }
  lastView() { return this.readPrefs().lastView; }
  saveLastView(view) {
    if (this.readOnly) return false;
    const current = this.readPrefs();
    if (current.startView !== 'ultima') return false;
    this.writePrefs({ ...current, lastView: sanitizeView(view) });
    return true;
  }
  completeTask(id, context = {}) {
    this.assertWritable();
    const task = this.getTask(id);
    if (!task) {
      const previous = this.journal.state.completions.find((event) => event.taskId === String(id) && !event.resolved);
      if (previous) return clone(previous);
      fail('TASK_NOT_FOUND');
    }
    if (task.local) fail('LOCAL_TASK_NOT_SYNCED');
    let hasChildren = false;
    this.forEachTask((child) => { if (child.parentId === task.id && this.effectiveTask(child)) hasChildren = true; });
    if (hasChildren) fail('HAS_ACTIVE_SUBTASKS');
    if (!this.metadata().accountId) fail('ACCOUNT_UNBOUND');
    const instant = context.completedAt || this.now().toISOString();
    const completedAt = new Date(instant).toISOString();
    const offset = context.timezoneOffsetMinutes === undefined ? new Date(instant).getTimezoneOffset() : context.timezoneOffsetMinutes;
    const localDate = context.localDate || dateInLocalTimezone(completedAt, offset);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(localDate)) fail('INVALID_LOCAL_DATE');
    const previous = this.journal.state.completions.filter((event) => event.taskId === task.id && !event.resolved);
    if (isRecurring(task) && previous.some((event) => event.localDate === localDate)) return clone(previous[previous.length - 1]);
    const original = this.rawTask(task.id);
    const nextDue = isSimpleDaily(task) ? nextDailyDate(task.due.date) : null;
    // After a local reschedule the server is expected to hold the new due date, not the cached one.
    const predecessor = isRecurring(task) ? null : this.unreflectedPredecessor(task.id);
    const eventId = this.uuid();
    const uuid = this.uuid();
    if (typeof eventId !== 'string' || !eventId || typeof uuid !== 'string' || !uuid) fail('INVALID_UUID');
    const existingIds = new Set(this.journal.state.completions.map((event) => event.id).concat(this.journal.state.operations.map((operation) => operation.uuid)));
    if (eventId === uuid || existingIds.has(eventId) || existingIds.has(uuid)) fail('UUID_COLLISION');
    const sendRecurring = this.willSendRecurring(task);
    const event = {
      id: eventId, taskId: task.id, title: task.title, accountId: this.metadata().accountId,
      occurrence: task.due ? clone(task.due) : null, originalDue: original.due,
      originalRevision: original.revision, completedAt, localDate,
      timezone: context.timezone || null, timezoneOffsetMinutes: offset,
      nextDue, recurring: isRecurring(task), operationUuid: uuid, resolved: false
    };
    const command = sendRecurring ? { type: 'task_close', uuid, args: { id: task.id } }
      : isRecurring(task) ? null : { type: 'item_complete', uuid, args: { id: task.id, completed_at: completedAt } };
    const operation = {
      uuid, taskId: task.id, accountId: event.accountId, completionId: eventId,
      // API v1 names the historical instant completed_at (official TypeScript SDK); queued v0.1/v0.2
      // operations keep their original date_completed payload because UUID and arguments are immutable.
      command, ...(sendRecurring ? { kind: 'close_recurring' } : {}),
      baseTask: predecessor ? { ...original, due: clone(task.due) } : original,
      state: isRecurring(task) && !sendRecurring ? 'blocked_recurring' : 'pending',
      ...(predecessor ? { after: predecessor.uuid } : {})
    };
    this.journal.commit((state) => { state.completions.push(event); state.operations.push(operation); });
    return clone(event);
  }
  /** Offline reschedule: a durable item_update with its own UUID, shown at once and sent on the next sync. */
  rescheduleTask(id, date, context = {}) {
    this.assertWritable();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) fail('INVALID_DATE');
    const task = this.getTask(id);
    const blocked = rescheduleBlock(task);
    if (blocked) fail(blocked);
    if (!this.metadata().accountId) fail('ACCOUNT_UNBOUND');
    const due = rescheduledDue(task, date);
    if (task.due && String(task.due.datetime || task.due.date) === due.date) return null;
    const uuid = this.uuid();
    if (typeof uuid !== 'string' || !uuid) fail('INVALID_UUID');
    const existingIds = new Set(this.journal.state.completions.map((event) => event.id).concat(this.journal.state.operations.map((operation) => operation.uuid)));
    if (existingIds.has(uuid)) fail('UUID_COLLISION');
    const original = this.rawTask(task.id);
    const predecessor = this.unreflectedPredecessor(task.id);
    const operation = {
      uuid, kind: 'reschedule', taskId: task.id, accountId: this.metadata().accountId,
      command: { type: 'item_update', uuid, args: { id: task.id, due } },
      localDue: { date: due.date, is_recurring: false, string: null, timezone: null },
      baseTask: predecessor ? { ...original, due: clone(task.due) } : original,
      createdAt: new Date(context.completedAt || this.now().toISOString()).toISOString(),
      state: 'pending', ...(predecessor ? { after: predecessor.uuid } : {})
    };
    this.journal.commit((state) => { state.operations.push(operation); });
    return clone(operation);
  }
  /**
   * Opt-in (Settings): one recurring completion per task may be sent with POST /tasks/{id}/close,
   * only while no earlier completion of the same task is still unsettled or not yet reflected.
   */
  willSendRecurring(taskOrId) {
    const task = typeof taskOrId === 'string' ? this.getTask(taskOrId) : taskOrId;
    if (!task || !isRecurring(task) || !this.preferences().sendRecurring) return false;
    return !this.journal.state.completions.some((item) => {
      if (item.taskId !== task.id || item.resolved) return false;
      const op = this.journal.state.operations.find((candidate) => candidate.uuid === item.operationUuid);
      return !op || !this.reflected(op);
    });
  }
  /** Quick task from a template: a durable item_add with temp_id, listed at once and sent on the next sync. */
  createTask(content, { date = null } = {}, context = {}) {
    this.assertWritable();
    const title = typeof content === 'string' ? content.replace(/\s+/g, ' ').trim() : '';
    if (!title || title.length > 500) fail('INVALID_CONTENT');
    if (date !== null && !/^\d{4}-\d{2}-\d{2}$/.test(date)) fail('INVALID_DATE');
    if (!this.metadata().accountId) fail('ACCOUNT_UNBOUND');
    const uuid = this.uuid(); const key = this.uuid();
    if (typeof uuid !== 'string' || !uuid || typeof key !== 'string' || !key || uuid === key) fail('INVALID_UUID');
    const existingIds = new Set(this.journal.state.completions.map((event) => event.id).concat(this.journal.state.operations.map((operation) => operation.uuid)));
    if (existingIds.has(uuid)) fail('UUID_COLLISION');
    const localId = `local-${key}`;
    const due = date ? { date, is_recurring: false, string: null, timezone: null } : null;
    const localTask = { id: localId, title, projectId: '', projectName: 'Entrada (a enviar)', parentId: null, labels: [], priority: 1, due, revision: null };
    const operation = {
      uuid, kind: 'create', taskId: localId, accountId: this.metadata().accountId,
      // No project_id: Todoist puts the task in the Inbox.
      command: { type: 'item_add', uuid, temp_id: localId, args: { content: title, ...(date ? { due: { date } } : {}) } },
      localTask, baseTask: localTask, createdAt: new Date(context.completedAt || this.now().toISOString()).toISOString(), state: 'pending'
    };
    this.journal.commit((state) => { state.operations.push(operation); });
    return clone(operation);
  }
  /**
   * Housekeeping after a verified sync. Never touches anything open: only operations that are
   * confirmed or resolved, already reflected in the cache, older than `keepDays`, and beyond the
   * newest `keepCount` history entries are removed, together with their completion events.
   */
  compact({ keepDays = 30, keepCount = 200 } = {}) {
    if (this.readOnly) return 0;
    const cutoff = this.now().getTime() - keepDays * 86400000;
    const state = this.journal.state;
    const recent = new Set((keepCount > 0 ? state.completions.slice(-keepCount) : []).map((event) => event.id));
    const removable = (op) => {
      if (!['confirmed', 'resolved'].includes(op.state)) return false;
      if (op.state === 'confirmed' && !this.reflected(op)) return false;
      const event = op.completionId ? state.completions.find((item) => item.id === op.completionId) : null;
      if (event && recent.has(event.id)) return false;
      const when = Date.parse(event ? event.completedAt : op.createdAt);
      return Number.isFinite(when) && when < cutoff;
    };
    const drop = new Set(state.operations.filter(removable).map((op) => op.uuid));
    if (!drop.size) return 0;
    this.journal.commit((next) => {
      next.operations = next.operations.filter((op) => !drop.has(op.uuid));
      next.completions = next.completions.filter((event) => !drop.has(event.operationUuid));
    });
    return drop.size;
  }
  /** Numbers for the About screen; no titles, no account id. */
  diagnostics() {
    const files = ['tasks-a.json', 'tasks-b.json', 'queue-a.json', 'queue-b.json', 'prefs.json']
      .concat(this.manifest ? this.manifest.blocks.map((block) => block.name) : []);
    let size = 0;
    files.forEach((name) => { try { const raw = this.fs.read(name); if (typeof raw === 'string') size += raw.length; } catch { /* Unreadable files are reported elsewhere. */ } });
    const ops = this.journal.state.operations;
    return {
      ...this.metadata(), accountId: undefined,
      operations: ops.length, open: ops.filter((op) => !['confirmed', 'resolved'].includes(op.state)).length,
      completions: this.journal.state.completions.length, approxKb: Math.ceil(size / 1024)
    };
  }
  pendingOperations() { return clone(this.journal.state.operations.filter((operation) => !['confirmed', 'resolved'].includes(operation.state))); }
  history({ offset = 0, limit = 50 } = {}) {
    return clone(this.journal.state.completions.slice().reverse().slice(offset, offset + limit).map((event) => {
      const operation = this.journal.state.operations.find((op) => op.uuid === event.operationUuid);
      return { ...event, state: operation ? operation.state : 'unknown' };
    }));
  }
  applyResults(results) {
    this.assertWritable();
    if (!Array.isArray(results)) fail('INVALID_RESULTS');
    const allowed = ['confirmed', 'conflict', 'retry', 'blocked_recurring', 'resolved'];
    this.journal.commit((state) => {
      results.forEach((result) => {
        const operation = state.operations.find((op) => op.uuid === result.uuid);
        if (!operation || !allowed.includes(result.state)) return;
        if (operation.state === 'confirmed' || operation.state === 'resolved') return;
        if (operation.command === null && result.state === 'confirmed') fail('RECURRING_REPLAY_BLOCKED');
        operation.state = result.state;
        operation.result = clone(result);
        if (result.state === 'confirmed') {
          operation.confirmedGenerationSequence = this.manifest ? this.manifest.sequence : 0;
          const event = state.completions.find((item) => item.id === operation.completionId);
          if (event) event.confirmedGenerationSequence = this.manifest ? this.manifest.sequence : 0;
        }
        if (result.state === 'resolved') {
          const event = state.completions.find((item) => item.id === operation.completionId);
          if (event) event.resolved = true;
        }
      });
    });
  }
}
