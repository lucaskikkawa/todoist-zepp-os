import test from 'node:test';
import assert from 'node:assert/strict';
import { world } from '../helpers/world.js';
import { sanitizeTemplates, preferencesFromSettings } from '../../shared/domain/preferences.js';
import { SyncCoordinator } from '../../app-side/sync-coordinator.js';
import { OperationStore } from '../../app-side/operation-store.js';

const ctx = { completedAt: '2026-12-24T15:00:00.000Z', localDate: '2026-12-24', timezoneOffsetMinutes: 180 };
function storage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key) };
}

test('templates are trimmed, single-line, deduplicated and capped at 8 × 60 characters', () => {
  assert.equal(sanitizeTemplates('x'), null);
  assert.deepEqual(sanitizeTemplates([' a  b ', 'a b', '', 3, 'c\nd']), ['a b', 'c d']);
  assert.equal(sanitizeTemplates(Array.from({ length: 12 }, (_, i) => `m${i}`)).length, 8);
  assert.equal(sanitizeTemplates(['x'.repeat(90)])[0].length, 60);
  assert.deepEqual(preferencesFromSettings(storage({ 'pulso.templates': '["Pão","Pão","Leite"]' })).templates, ['Pão', 'Leite']);
  assert.deepEqual(preferencesFromSettings(storage({ 'pulso.templates': '{broken' })).templates, []);
});

test('templates reach the watch through the sync manifest', async () => {
  const w = world([]);
  w.settings.setItem('pulso.templates', JSON.stringify(['Comprar pão', 'Ligar para casa']));
  await w.sync();
  assert.deepEqual(w.store.preferences().templates, ['Comprar pão', 'Ligar para casa']);
});

test('a quick task is durable, listed at once, blocked for completion and replaced by the server copy after sync', async () => {
  const w = world([{ id: '1', content: 'Existente', due: { date: '2026-12-24' } }]);
  await w.sync();
  const op = w.store.createTask('  Comprar   pão ', { date: '2026-12-24' }, ctx);
  assert.deepEqual(op.command.args, { content: 'Comprar pão', due: { date: '2026-12-24' } });
  assert.equal(op.command.temp_id, op.taskId);
  const store = w.restart();
  const local = store.listTasks({ group: 'today', today: '2026-12-24', timezoneOffsetMinutes: 180 }).tasks.find((task) => task.local);
  assert.equal(local.title, 'Comprar pão');
  assert.equal(store.groupCounts({ today: '2026-12-24', timezoneOffsetMinutes: 180 }).today, 2);
  assert.throws(() => store.completeTask(local.id, ctx), { code: 'LOCAL_TASK_NOT_SYNCED' });
  assert.throws(() => store.rescheduleTask(local.id, '2026-12-25', ctx), { code: 'LOCAL_TASK_NOT_SYNCED' });
  w.server.loseNextResponse = true;
  await assert.rejects(w.sync());
  w.clock.now += 6000;
  await w.sync();
  const adds = w.server.commands.filter((c) => c.type === 'item_add');
  assert.equal(new Set(adds.map((c) => c.uuid)).size, 1);
  assert.equal(Array.from(w.server.active.values()).filter((task) => task.content === 'Comprar pão').length, 1, 'no duplicate task on the server');
  const today = w.store.listTasks({ group: 'today', today: '2026-12-24', timezoneOffsetMinutes: 180 }).tasks;
  assert.deepEqual(today.map((task) => [task.title, Boolean(task.local)]).sort(), [['Comprar pão', false], ['Existente', false]]);
  assert.equal(w.store.pendingOperations().length, 0);
});

test('a quick task without date and the app-side guard against malformed creations', async () => {
  const w = world([]);
  await w.sync();
  assert.throws(() => w.store.createTask('   ', {}, ctx), { code: 'INVALID_CONTENT' });
  assert.throws(() => w.store.createTask('x', { date: 'amanhã' }, ctx), { code: 'INVALID_DATE' });
  const op = w.store.createTask('Sem data', {}, ctx);
  assert.deepEqual(op.command.args, { content: 'Sem data' });
  const coordinator = () => new SyncCoordinator({ client: { createSession: () => ({ getUser: async () => ({ accountId: 'account-a' }) }) }, store: new OperationStore(storage()) });
  const bad = (change) => { const copy = JSON.parse(JSON.stringify(op)); change(copy); return copy; };
  for (const variant of [bad((o) => { o.command.temp_id = 'other'; }), bad((o) => { o.command.args.project_id = 'p9'; }),
    bad((o) => { o.command.args.due = { date: '2026-12-24', string: 'every day' }; }), bad((o) => { o.command.args.content = ''; }),
    bad((o) => { o.taskId = '123'; o.baseTask.id = '123'; o.command.temp_id = '123'; })]) {
    await assert.rejects(coordinator().processOperations('account-a', [variant]), { code: 'INVALID_OPERATION' });
  }
});

test('a creation rejected by Todoist stays visible as a conflict until resolved in Settings', async () => {
  const w = world([]);
  await w.sync();
  w.store.createTask('Recusada', {}, ctx);
  w.server.rejectTypes.add('item_add');
  await w.sync();
  const [op] = w.store.pendingOperations();
  assert.deepEqual([op.state, op.result.code], ['conflict', 'API_REJECTED']);
  assert.equal(w.store.listTasks({}).tasks.find((task) => task.local).localState, 'conflict');
  assert.match(w.settings.getItem('pulso.pending'), /item_add/);
  w.store.applyResults([{ uuid: op.uuid, state: 'resolved', code: 'KEPT_LOCAL_USE_REMOTE' }]);
  assert.equal(w.store.listTasks({}).tasks.some((task) => task.local), false);
});
