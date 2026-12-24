import test from 'node:test';
import assert from 'node:assert/strict';
import { world } from '../helpers/world.js';
import { SyncCoordinator } from '../../app-side/sync-coordinator.js';
import { OperationStore } from '../../app-side/operation-store.js';
import { TodoistClient } from '../../app-side/todoist-client.js';

const ctx = { completedAt: '2026-12-24T15:00:00.000Z', localDate: '2026-12-24', timezoneOffsetMinutes: 180 };
const recurring = (id, date = '2026-12-24', string = 'toda quinta') => ({ id, content: `Recorrente ${id}`, due: { date, is_recurring: true, string, lang: 'pt', timezone: null } });
const memory = () => { const values = new Map(); return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) }; };

test('off by default: a recurring completion stays local, exactly as before', async () => {
  const w = world([recurring('1')]);
  await w.sync();
  assert.equal(w.store.willSendRecurring('1'), false);
  const event = w.store.completeTask('1', ctx);
  const [op] = w.store.pendingOperations();
  assert.deepEqual([op.state, op.command], ['blocked_recurring', null]);
  await w.sync();
  assert.equal(w.server.closes.length, 0);
  assert.ok(event);
});

test('opt-in: one close per task, with the UUID as X-Request-Id, and the next occurrence comes from the server', async () => {
  const w = world([recurring('1')]);
  w.settings.setItem('pulso.prefs.sendRecurring', 'true');
  await w.sync();
  assert.equal(w.store.preferences().sendRecurring, true);
  assert.equal(w.store.willSendRecurring('1'), true);
  w.store.completeTask('1', ctx);
  const [op] = w.store.pendingOperations();
  assert.deepEqual([op.state, op.kind, op.command.type, op.command.args], ['pending', 'close_recurring', 'task_close', { id: '1' }]);
  // Not simple daily: hidden until the server answers.
  assert.equal(w.store.getTask('1'), null);
  assert.equal(w.store.willSendRecurring('1'), false);
  await w.sync();
  assert.deepEqual(w.server.closes, [{ id: '1', requestId: op.uuid }]);
  assert.equal(w.store.pendingOperations().length, 0);
  assert.equal(w.store.getTask('1').due.date, '2026-12-25');
  assert.equal(w.store.willSendRecurring('1'), true, 'after the new generation the next completion may be sent');
});

test('a lost answer is resolved by re-reading the task, never by closing twice', async () => {
  const w = world([recurring('1')]);
  w.settings.setItem('pulso.prefs.sendRecurring', 'true');
  await w.sync();
  w.store.completeTask('1', ctx);
  w.server.loseNextResponse = true;
  await assert.rejects(w.sync());
  w.clock.now += 6000;
  await w.sync();
  assert.equal(w.server.closes.length, 1);
  const side = w.side.list().find((record) => record.command.type === 'task_close');
  assert.equal(side.result.code, 'ALREADY_APPLIED');
});

test('a second completion before syncing, or a change made elsewhere, never reaches the server', async () => {
  const w = world([recurring('1', '2026-12-24', 'todo dia'), recurring('2')]);
  w.settings.setItem('pulso.prefs.sendRecurring', 'true');
  await w.sync();
  w.store.completeTask('1', ctx);
  // Simple daily rules advance locally; the next local completion is kept on the watch only.
  w.store.completeTask('1', { ...ctx, localDate: '2026-12-25', completedAt: '2026-12-25T15:00:00.000Z' });
  const states = w.store.pendingOperations().filter((op) => op.taskId === '1').map((op) => op.state);
  assert.deepEqual(states, ['pending', 'blocked_recurring']);
  w.store.completeTask('2', ctx);
  w.server.active.get('2').due = { ...w.server.active.get('2').due, date: '2026-12-31' };
  await w.sync();
  assert.deepEqual(w.server.closes.map((close) => close.id), ['1']);
  const conflict = w.store.history({ limit: 10 }).find((event) => event.taskId === '2');
  assert.equal(conflict.state, 'conflict');
});

test('the phone accepts task_close only for a recurring base task with the id alone', async () => {
  const base = { id: '1', title: 'T', projectId: 'p1', parentId: null, labels: [], priority: 1, due: { date: '2026-12-24', is_recurring: true }, revision: 'r' };
  const op = (change = () => {}) => { const value = { uuid: '00000000-0000-4000-8000-000000000001', accountId: 'a', taskId: '1', baseTask: JSON.parse(JSON.stringify(base)), state: 'pending', command: { uuid: '00000000-0000-4000-8000-000000000001', type: 'task_close', args: { id: '1' } } }; change(value); return value; };
  const coordinator = () => new SyncCoordinator({ client: { createSession: () => ({ getUser: async () => ({ accountId: 'a' }) }) }, store: new OperationStore(memory()) });
  for (const variant of [op((o) => { o.baseTask.due.is_recurring = false; }), op((o) => { o.command.args.date = 'x'; }), op((o) => { o.after = '00000000-0000-4000-8000-000000000002'; })]) {
    await assert.rejects(coordinator().processOperations('a', [variant]), { code: 'INVALID_OPERATION' });
  }
});

test('closeTask accepts an empty 204 answer and sends X-Request-Id', async () => {
  const calls = [];
  const client = new TodoistClient({ getToken: () => 't', now: () => 1, fetch: async (url, options) => { calls.push({ url, options }); return { status: 204, headers: {}, json: async () => { throw new Error('no body'); } }; } });
  assert.deepEqual(await client.createSession().closeTask('42', 'uuid-1'), { state: 'confirmed', code: 'OK' });
  assert.match(calls[0].url, /\/api\/v1\/tasks\/42\/close$/);
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers['X-Request-Id'], 'uuid-1');
});
