import test from 'node:test';
import assert from 'node:assert/strict';
import { createDeviceStore } from '../../shared/domain/device-store.js';
import { rescheduleBlock, rescheduledDue, rescheduleTargets } from '../../shared/domain/schedule.js';
import { TodoistClient } from '../../app-side/todoist-client.js';
import { OperationStore } from '../../app-side/operation-store.js';
import { SyncCoordinator } from '../../app-side/sync-coordinator.js';
import { createBridge } from '../../app-side/bridge.js';
import { synchronizeDevice } from '../../shared/adapters/device-sync.js';
import { MemoryFs } from '../helpers/memory-fs.js';
import { fakeTodoist } from '../helpers/fake-todoist.js';

const TODAY = '2026-12-24';
function settingsStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key) };
}
export function world(remoteTasks) {
  const server = fakeTodoist(remoteTasks);
  const settings = settingsStorage({ 'pulso.token': 'simulated' });
  const side = new OperationStore(settingsStorage());
  const clock = { now: 1000 };
  const client = new TodoistClient({ fetch: server.fetch, getToken: () => settings.getItem('pulso.token'), now: () => clock.now });
  const bridge = createBridge({ coordinator: new SyncCoordinator({ client, store: side, now: () => clock.now }), store: side, settings, now: () => Date.parse('2026-12-24T15:00:00Z') });
  const fs = new MemoryFs(); let n = 0;
  const options = { now: () => new Date('2026-12-24T15:00:00.000Z'), uuid: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` };
  const request = async (message) => { try { return await bridge.handle(message); } catch (error) { bridge.failed(error); return { error: error.code || error.message }; } };
  const state = { server, settings, side, fs, options, clock, store: createDeviceStore(fs, options) };
  state.sync = () => synchronizeDevice(state.store, request);
  state.restart = () => { state.store = createDeviceStore(fs, options); return state.store; };
  return state;
}
const remote = (id, due = null, extra = {}) => ({ id, content: `Tarefa ${id}`, due, ...extra });
const ctx = { completedAt: '2026-12-24T15:00:00.000Z', localDate: TODAY, timezoneOffsetMinutes: 180 };

test('reschedule targets: today, tomorrow, after tomorrow, next Saturday and next Monday', () => {
  assert.deepEqual(rescheduleTargets('2026-12-24').map((t) => t.date), ['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-26', '2026-12-28']);
  // On a Saturday, "Sábado" is the next one; on a Monday, "Próxima segunda" is a week ahead.
  assert.equal(rescheduleTargets('2026-12-26')[3].date, '2027-01-02');
  assert.equal(rescheduleTargets('2026-12-28')[4].date, '2027-01-04');
  assert.equal(rescheduleTargets('2026-12-31')[1].date, '2027-01-01');
  assert.deepEqual(rescheduleTargets('ontem'), []);
});

test('only date-only, floating-time and undated tasks can be rescheduled; floating time keeps its hour', () => {
  assert.equal(rescheduleBlock({ due: null }), null);
  assert.equal(rescheduleBlock({ due: { date: '2026-12-24' } }), null);
  assert.equal(rescheduleBlock({ due: { date: '2026-12-24T09:30:00' } }), null);
  assert.equal(rescheduleBlock({ due: { date: '2026-12-24', is_recurring: true } }), 'RESCHEDULE_RECURRING');
  assert.equal(rescheduleBlock({ due: { date: '2026-12-24T09:30:00Z', timezone: 'America/Sao_Paulo' } }), 'RESCHEDULE_FIXED_TIME');
  assert.equal(rescheduleBlock({ due: { date: '2026-12-24T09:30:00-03:00' } }), 'RESCHEDULE_FIXED_TIME');
  assert.equal(rescheduleBlock({ due: { date: 'amanhã' } }), 'RESCHEDULE_UNKNOWN_DATE');
  assert.equal(rescheduleBlock({ local: true }), 'LOCAL_TASK_NOT_SYNCED');
  assert.deepEqual(rescheduledDue({ due: { date: '2026-12-24T09:30' } }, '2026-12-28'), { date: '2026-12-28T09:30:00' });
  assert.deepEqual(rescheduledDue({ due: { date: '2026-12-24' } }, '2026-12-28'), { date: '2026-12-28' });
  assert.deepEqual(rescheduledDue({ due: null }, '2026-12-28'), { date: '2026-12-28' });
});

test('offline reschedule is durable, shown at once, idempotent for the same date and blocked for recurring', async () => {
  const w = world([remote('1', { date: TODAY }), remote('2', { date: TODAY, is_recurring: true, string: 'todo dia' })]);
  await w.sync();
  const op = w.store.rescheduleTask('1', '2026-12-25', ctx);
  assert.deepEqual(op.command.args, { id: '1', due: { date: '2026-12-25' } });
  assert.equal(w.restart().getTask('1').due.date, '2026-12-25');
  assert.deepEqual(w.store.groupCounts({ today: TODAY, timezoneOffsetMinutes: 180 }), { overdue: 0, today: 1, upcoming: 1, no_date: 0 });
  assert.equal(w.store.rescheduleTask('1', '2026-12-25', ctx), null);
  assert.equal(w.store.pendingOperations().length, 1);
  assert.throws(() => w.store.rescheduleTask('2', '2026-12-25', ctx), { code: 'RESCHEDULE_RECURRING' });
  assert.throws(() => w.store.rescheduleTask('1', '25/12', ctx), { code: 'INVALID_DATE' });
  assert.throws(() => w.store.rescheduleTask('nope', '2026-12-25', ctx), { code: 'TASK_NOT_FOUND' });
});

test('sync sends item_update once, then the server date replaces the local overlay', async () => {
  const w = world([remote('1', { date: TODAY })]);
  await w.sync();
  w.store.rescheduleTask('1', '2026-12-28', ctx);
  w.server.loseNextResponse = true;
  await assert.rejects(w.sync());
  assert.equal(w.store.getTask('1').due.date, '2026-12-28');
  w.clock.now += 6000; // the client waits 5 s after a network failure
  await w.sync();
  const updates = w.server.commands.filter((c) => c.type === 'item_update');
  assert.equal(new Set(updates.map((c) => c.uuid)).size, 1, 'the retry reuses the same UUID');
  assert.equal(w.server.active.get('1').due.date, '2026-12-28');
  assert.equal(w.store.pendingOperations().length, 0);
  assert.equal(w.store.activeEdits('1', 'reschedule').length, 0, 'the new generation carries the server date');
  assert.equal(w.store.getTask('1').due.string, 'texto do servidor');
});

test('two reschedules and a completion queued offline are sent in order without false conflicts', async () => {
  const w = world([remote('1', { date: TODAY })]);
  await w.sync();
  const first = w.store.rescheduleTask('1', '2026-12-25', ctx);
  const second = w.store.rescheduleTask('1', '2026-12-26', ctx);
  assert.equal(second.after, first.uuid);
  assert.equal(second.baseTask.due.date, '2026-12-25');
  const completion = w.store.completeTask('1', ctx);
  const op = w.store.pendingOperations().find((item) => item.uuid === completion.operationUuid);
  assert.equal(op.after, second.uuid);
  assert.equal(op.baseTask.due.date, '2026-12-26');
  await w.sync();
  assert.deepEqual(w.server.commands.map((c) => c.type), ['item_update', 'item_update', 'item_complete']);
  assert.equal(w.server.active.has('1'), false);
  assert.equal(w.store.pendingOperations().length, 0);
});

test('a change made elsewhere turns the reschedule into a conflict and later operations wait for review', async () => {
  const w = world([remote('1', { date: TODAY })]);
  await w.sync();
  const move = w.store.rescheduleTask('1', '2026-12-25', ctx);
  w.store.completeTask('1', ctx);
  w.server.active.get('1').content = 'Renomeada em outro app';
  await w.sync();
  const states = Object.fromEntries(w.store.pendingOperations().map((op) => [op.kind || 'complete', op.result.code]));
  assert.deepEqual(states, { reschedule: 'REMOTE_CHANGED', complete: 'DEPENDENCY_BLOCKED' });
  assert.equal(w.server.commands.length, 0);
  // The conflicted reschedule no longer masks the server date.
  assert.equal(w.store.activeEdits('1', 'reschedule').length, 0);
  assert.ok(move);
  assert.match(w.settings.getItem('pulso.pending'), /item_update/);
});

test('a completion waits while the earlier reschedule is still retrying', async () => {
  const w = world([remote('1', { date: TODAY })]);
  await w.sync();
  w.store.rescheduleTask('1', '2026-12-25', ctx);
  w.store.completeTask('1', ctx);
  const coordinator = new SyncCoordinator({ client: { createSession: () => ({ getUser: async () => ({ accountId: 'account-a' }) }) }, store: w.side });
  const [, complete] = w.store.pendingOperations();
  w.side.put({ accountId: 'account-a', uuid: complete.after, commandKey: 'x', command: {}, taskId: '1', sent: true, result: { state: 'retry', code: 'NETWORK' } });
  const [result] = await coordinator.processOperations('account-a', [complete]);
  assert.deepEqual([result.state, result.code], ['retry', 'WAITING_PREVIOUS']);
});

test('coordinator rejects reschedules carrying zones, recurrence text or extra fields', async () => {
  const base = { id: '1', title: 'T', projectId: 'p1', parentId: null, labels: [], priority: 1, due: null, revision: 'r0' };
  const make = (args, extra = {}) => ({ uuid: '00000000-0000-4000-8000-000000000009', accountId: 'a', taskId: '1', baseTask: base, state: 'pending',
    command: { uuid: '00000000-0000-4000-8000-000000000009', type: 'item_update', args }, ...extra });
  const coordinator = () => new SyncCoordinator({ client: { createSession: () => ({ getUser: async () => ({ accountId: 'a' }) }) }, store: new OperationStore(settingsStorage()) });
  for (const args of [{ id: '1', due: { date: '2026-12-25', timezone: 'UTC' } }, { id: '1', due: { date: '2026-12-25', string: 'every day' } },
    { id: '1', due: { date: '2026-12-25T10:00:00Z' } }, { id: '1', content: 'x', due: { date: '2026-12-25' } }, { id: '2', due: { date: '2026-12-25' } }]) {
    await assert.rejects(coordinator().processOperations('a', [make(args)]), { code: 'INVALID_OPERATION' });
  }
  await assert.rejects(coordinator().processOperations('a', [make({ id: '1', due: { date: '2026-12-25' } }, { after: 'bad id!' })]), { code: 'INVALID_OPERATION' });
});
