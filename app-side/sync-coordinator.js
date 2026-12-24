import { normalizeTask, TodoistError } from './todoist-client.js';
import { dueKey } from '../shared/domain/tasks.js';

export { dueKey };

const clone = (value) => JSON.parse(JSON.stringify(value));
const commandKey = (op) => JSON.stringify({ taskId: op.taskId, command: op.command });
const resultOf = (record) => ({ uuid: record.uuid, ...record.result });
const terminal = new Set(['confirmed', 'conflict', 'resolved', 'blocked_recurring']);

const UUID = /^[a-zA-Z0-9-]{8,80}$/;
const LOCAL_DUE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2})?$/;

function validCompletion(c) {
  // v1 uses completed_at; date_completed is kept only for operations queued by v0.1/v0.2.
  const keys = Object.keys(c.args).sort().join(',');
  const instant = keys === 'completed_at,id' ? c.args.completed_at : keys === 'date_completed,id' ? c.args.date_completed : null;
  return typeof instant === 'string' && /Z$/.test(instant) && Number.isFinite(Date.parse(instant));
}
function validReschedule(c) {
  // Only a date or a floating date-time: never a zone, a recurrence string or another field.
  return Object.keys(c.args).sort().join(',') === 'due,id' && c.args.due && typeof c.args.due === 'object' &&
    Object.keys(c.args.due).join(',') === 'date' && LOCAL_DUE.test(c.args.due.date);
}

const LOCAL_ID = /^local-[a-zA-Z0-9-]{8,80}$/;
function validCreate(c, op) {
  const keys = Object.keys(c.args).sort().join(',');
  return LOCAL_ID.test(op.taskId) && c.temp_id === op.taskId && (keys === 'content' || keys === 'content,due') &&
    typeof c.args.content === 'string' && c.args.content.trim() && c.args.content.length <= 500 &&
    (!c.args.due || (Object.keys(c.args.due).join(',') === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(c.args.due.date)));
}

function validateOperation(op, accountId) {
  if (!op || typeof op.uuid !== 'string' || !UUID.test(op.uuid) ||
      op.accountId !== accountId || typeof op.taskId !== 'string' || !op.baseTask || op.baseTask.id !== op.taskId ||
      !['pending', 'retry', 'conflict', 'blocked_recurring'].includes(op.state)) return false;
  if (op.after !== undefined && (typeof op.after !== 'string' || !UUID.test(op.after) || op.after === op.uuid)) return false;
  if (op.state === 'blocked_recurring' && op.command === null) return true;
  const c = op.command;
  if (c && c.type === 'task_close') {
    // Opt-in recurring completion: only the task id, only for a recurring task, only once per task.
    return c.uuid === op.uuid && c.args && Object.keys(c.args).join(',') === 'id' && c.args.id === op.taskId &&
      Boolean(op.baseTask.due && op.baseTask.due.is_recurring) && op.after === undefined;
  }
  if (c && c.type === 'item_add' && c.uuid === op.uuid && c.args) return validCreate(c, op);
  if (!c || c.uuid !== op.uuid || !c.args || c.args.id !== op.taskId || c.temp_id !== undefined) return false;
  if (c.type === 'item_complete') return validCompletion(c);
  if (c.type === 'item_update') return validReschedule(c);
  return false;
}

// After our own confirmed change the server revision is new; every other field must still match.
function sameTask(base, remote, { ignoreRevision = false } = {}) {
  return base.id === remote.id && base.title === remote.title && base.projectId === remote.projectId &&
    base.parentId === remote.parentId && base.priority === remote.priority &&
    (ignoreRevision || base.revision === remote.revision) && dueKey(base.due) === dueKey(remote.due);
}

export class SyncCoordinator {
  constructor({ client, store, now = () => Date.now() }) {
    this.client = client;
    this.store = store;
    this.now = now;
    this.busy = false;
  }

  async identify() {
    const session = this.client.createSession();
    return session.getUser();
  }

  async session(accountId) {
    const session = this.client.createSession();
    const user = await session.getUser();
    if (user.accountId !== accountId) throw new TodoistError('ACCOUNT_MISMATCH');
    return session;
  }

  async processOperations(accountId, operations) {
    if (this.busy) throw new TodoistError('SYNC_BUSY');
    if (!Array.isArray(operations)) throw new TodoistError('INVALID_OPERATIONS');
    this.busy = true;
    try {
      const session = await this.session(accountId);
      const results = [];
      let active = null;
      const blockedTasks = new Set();
      for (const op of operations) {
        if (!validateOperation(op, accountId)) throw new TodoistError('INVALID_OPERATION');
        let record = this.store.get(accountId, op.uuid);
        if (record && record.commandKey !== commandKey(op)) throw new TodoistError('UUID_REUSED');
        if (record && terminal.has(record.result.state)) {
          results.push(resultOf(record));
          if (record.result.state !== 'confirmed' && record.result.state !== 'resolved') blockedTasks.add(op.taskId);
          continue;
        }
        if (!record) {
          record = { accountId, uuid: op.uuid, commandKey: commandKey(op),
            command: clone(op.command), taskId: op.taskId, sent: false, result: { state: 'retry', code: 'NOT_SENT' } };
        }
        const finish = (result) => {
          record.result = result;
          record.updatedAt = this.now();
          this.store.put(record);
          results.push(resultOf(record));
          if (result.state !== 'confirmed') blockedTasks.add(op.taskId);
        };
        // The watch is also durable authority for a detected conflict. Rebuilding
        // the phone journal must never turn that decision into a fresh retry.
        if (op.state === 'conflict') {
          finish({ state: 'conflict', code: 'REQUIRES_REVIEW' });
          continue;
        }
        const closing = record.command && record.command.type === 'task_close';
        if (op.state === 'blocked_recurring' || (!closing && op.baseTask.due && op.baseTask.due.is_recurring)) {
          finish({ state: 'blocked_recurring', code: 'RECURRING_HISTORY_UNSUPPORTED' });
          continue;
        }
        if (blockedTasks.has(op.taskId)) { finish({ state: 'conflict', code: 'DEPENDENCY_BLOCKED' }); continue; }
        // An operation built on an earlier one of ours waits for it, and fails with it.
        let ignoreRevision = false;
        if (op.after && !record.sent) {
          const previous = this.store.get(accountId, op.after);
          const previousState = previous && previous.result.state;
          if (previousState === 'confirmed') ignoreRevision = true;
          else if (previousState === 'retry') { results.push({ uuid: op.uuid, state: 'retry', code: 'WAITING_PREVIOUS' }); continue; }
          else if (previousState) { finish({ state: 'conflict', code: 'DEPENDENCY_BLOCKED' }); continue; }
        }
        if (record.result.retryAt > this.now()) { results.push(resultOf(record)); continue; }
        try {
          // Once sent, a vanished task is ambiguous. Replay the exact UUID/payload,
          // which Todoist deduplicates, instead of treating absence as success/failure.
          // A close may have landed even if its answer was lost: re-read before any resend. If the
          // occurrence already moved on, it counts as done; an unchanged task is closed again.
          if (closing && record.sent) {
            const remote = normalizeTask(await session.getTask(op.taskId));
            if (dueKey(remote.due) !== dueKey(op.baseTask.due)) { finish({ state: 'confirmed', code: 'ALREADY_APPLIED' }); continue; }
            if (!sameTask(op.baseTask, remote)) { finish({ state: 'conflict', code: 'REMOTE_CHANGED' }); continue; }
          }
          // A new task has no server copy to compare; the UUID makes the replay safe.
          if (!record.sent && record.command.type === 'item_add') {
            record.sent = true;
            record.result = { state: 'retry', code: 'IN_FLIGHT' };
            this.store.put(record);
          }
          if (!record.sent) {
            // The full read is needed only for the subtask guard of a completion.
            if (record.command.type === 'item_complete' && !active) active = (await session.getTasks()).map((task) => normalizeTask(task));
            const remote = normalizeTask(await session.getTask(op.taskId));
            if (!sameTask(op.baseTask, remote, { ignoreRevision })) { finish({ state: 'conflict', code: 'REMOTE_CHANGED' }); continue; }
            // item_complete also archives descendants. Require completion of children
            // first; never silently archive work the user has not completed.
            if (record.command.type === 'item_complete' && active.some((task) => task.parentId === op.taskId)) {
              finish({ state: 'conflict', code: 'ACTIVE_SUBTASKS' }); continue;
            }
            record.sent = true;
            record.result = { state: 'retry', code: 'IN_FLIGHT' };
            this.store.put(record);
          }
          const result = closing ? await session.closeTask(op.taskId, record.uuid) : await session.runCommand(record.command);
          finish(result);
          if (result.state === 'confirmed' && active) active = active.filter((task) => task.id !== op.taskId);
        } catch (error) {
          if (!(error instanceof TodoistError)) throw error;
          // A sent completion may 404 because it worked, so it is replayed; a recurring task that vanished
          // after a close cannot be checked again and goes to review instead of retrying forever.
          const state = error.code === 'NOT_FOUND' && (!record.sent || closing) ? 'conflict' : 'retry';
          finish({ state, code: error.code === 'NOT_FOUND' ? 'REMOTE_MISSING' : error.code,
            ...(error.retryAt ? { retryAt: error.retryAt } : {}) });
          // Do not hammer unavailable network/credentials or bypass Retry-After.
          if (error.code !== 'NOT_FOUND') break;
        }
      }
      return results;
    } finally { this.busy = false; }
  }

  /**
   * Phone records outlive Todoist's UUID memory only as long as needed: settled ones older than
   * `keepDays` go. The window is far longer than the watch's own, so a watch that missed an ACK
   * still finds its stored result. Records from older versions get a timestamp first.
   */
  prune({ keepDays = 90 } = {}) {
    const now = this.now();
    if (this.store.list().some((record) => !Number.isFinite(record.updatedAt))) {
      this.store.list().filter((record) => !Number.isFinite(record.updatedAt)).forEach((record) => this.store.put({ ...record, updatedAt: now }));
    }
    return this.store.prune((record) => ['confirmed', 'resolved'].includes(record.result.state) && now - record.updatedAt > keepDays * 86400000);
  }

  async pullTasks(accountId) {
    const session = await this.session(accountId);
    const projects = {};
    for (const project of await session.getProjects()) projects[project.id] = project.name;
    const tasks = (await session.getTasks()).map((task) => normalizeTask(task, projects));
    return { accountId, tasks, syncedAt: new Date(this.now()).toISOString() };
  }

  /** Explicitly archive a conflict locally; never invent a fresh server command. */
  resolve(accountId, uuid) {
    const record = this.store.get(accountId, uuid);
    if (!record || !['conflict', 'blocked_recurring'].includes(record.result.state)) {
      throw new TodoistError('UNRESOLVABLE_OPERATION');
    }
    record.result = { state: 'resolved', code: 'KEPT_LOCAL_USE_REMOTE' };
    record.updatedAt = this.now();
    this.store.put(record);
    return resultOf(record);
  }
}
