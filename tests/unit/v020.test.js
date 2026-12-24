import test from 'node:test';
import assert from 'node:assert/strict';
import { createDeviceStore } from '../../shared/domain/device-store.js';
import { normalizeTask as normalizeAppSide } from '../../app-side/todoist-client.js';
import { SyncCoordinator } from '../../app-side/sync-coordinator.js';
import { createBridge } from '../../app-side/bridge.js';
import { synchronizeDevice } from '../../shared/adapters/device-sync.js';
import { PROTOCOL_VERSION } from '../../shared/protocol/constants.js';
import { describeState } from '../../shared/domain/status.js';
import { normalizeTask, priorityInfo } from '../../shared/domain/tasks.js';
import { checkedWrite, checksum } from '../../shared/storage/integrity.js';
import { MemoryFs, fixtureTask } from '../helpers/memory-fs.js';
// v0.4 added appearance fields; these v0.2 checks look only at the original two.
const legacyPrefs = (prefs) => ({ checkboxInList: prefs.checkboxInList, resumeLastView: prefs.resumeLastView });

function setup() {
  const fs = new MemoryFs(); let id = 0;
  const options = { now: () => new Date('2026-10-20T12:00:00.000Z'), uuid: () => `uuid-${++id}` };
  return { fs, options, store: createDeviceStore(fs, options) };
}
function install(store, tasks, id = 'generation-1', accountId = 'account-1') {
  store.beginGeneration({ id, accountId, blockCount: Math.ceil(tasks.length / 20), count: tasks.length });
  for (let i = 0; i < tasks.length; i += 20) store.stageBlock(id, i / 20, tasks.slice(i, i + 20));
  store.activateGeneration(id);
}
const sample = () => [
  fixtureTask(1, { projectId: 'p1', projectName: 'Casa', labels: ['rapido', 'casa'], priority: 4 }),
  fixtureTask(2, { projectId: 'p2', projectName: 'Trabalho', labels: ['casa'], priority: 3 }),
  fixtureTask(3, { projectId: 'p2', projectName: 'Trabalho', priority: 2 }),
  fixtureTask(4, { projectId: 'p1', projectName: 'Casa', parentId: '1' })
];

test('protocol version is 2 since v0.5 and priorities have distinct colors and text', () => {
  assert.equal(PROTOCOL_VERSION, 2);
  const infos = [4, 3, 2, 1].map(priorityInfo);
  assert.deepEqual(infos.map((info) => info.label), ['P1', 'P2', 'P3', 'P4']);
  assert.equal(new Set(infos.map((info) => info.color)).size, 4);
  assert.equal(new Set(infos.map((info) => info.name)).size, 4);
  assert.equal(priorityInfo(99).label, 'P4');
});

test('app-side and shared normalization keep project, labels and parent', () => {
  const raw = { id: '9', content: 'x', project_id: 'p1', parent_id: '8', labels: ['a', 'b', 7, ''], priority: 3, due: null, updated_at: 'r' };
  const side = normalizeAppSide(raw, { p1: 'Casa' });
  assert.deepEqual([side.projectName, side.labels, side.parentId], ['Casa', ['a', 'b'], '8']);
  assert.deepEqual(normalizeAppSide({ id: '1', content: 'y' }).labels, []);
  const shared = normalizeTask(side);
  assert.deepEqual(shared.labels, ['a', 'b']);
  assert.deepEqual(normalizeTask(shared), shared);
  assert.deepEqual(normalizeTask({ id: '1', title: 't', labels: 'nope', priority: 9 }).labels, []);
  assert.equal(normalizeTask({ id: '1', title: 't', priority: 9 }).priority, 1);
});

test('coordinator snapshot exposes labels, project name and parent relation', async () => {
  const tasks = [{ id: '1', content: 'a', project_id: 'p1', parent_id: null, labels: ['x'], priority: 4, due: null },
    { id: '2', content: 'b', project_id: 'p1', parent_id: '1', labels: [], priority: 1, due: null }];
  const session = { getUser: async () => ({ accountId: 'a' }), getProjects: async () => [{ id: 'p1', name: 'Casa' }], getTasks: async () => tasks };
  const coordinator = new SyncCoordinator({ client: { createSession: () => session }, store: {} });
  const { tasks: pulled } = await coordinator.pullTasks('a');
  assert.deepEqual(pulled.map((task) => [task.projectName, task.labels, task.parentId]), [['Casa', ['x'], null], ['Casa', [], '1']]);
});

test('persisted v2 cache survives restart with labels, project and parent', () => {
  const { fs, options, store } = setup(); install(store, sample());
  const restarted = createDeviceStore(fs, options);
  assert.equal(restarted.metadata().schemaVersion, 2);
  assert.equal(restarted.metadata().legacySchema, false);
  assert.deepEqual(restarted.getTask('1').labels, ['rapido', 'casa']);
  assert.equal(restarted.getTask('4').parentId, '1');
  assert.equal(restarted.getTask('2').projectName, 'Trabalho');
});

function writeLegacy(fs, tasks) {
  // Exactly the v0.1.0 layout: version 1 manifest and blocks, no labels field.
  checkedWrite(fs, 'tasks-g1-0.json', { version: 1, tasks });
  checkedWrite(fs, 'tasks-a.json', { version: 1, id: 'g1', accountId: 'account-1', sequence: 1, count: tasks.length, syncedAt: '2026-10-19T12:00:00.000Z', blocks: [{ name: 'tasks-g1-0.json', count: tasks.length }], observedAbsent: [] });
}
const legacyTask = (id, extra = {}) => ({ id: String(id), title: `Tarefa ${id}`, projectId: 'p1', projectName: 'Casa', parentId: null, priority: 1, due: null, revision: 'r1', ...extra });

test('v0.1 cache migrates on read: nothing lost, new fields default safely, files untouched', () => {
  const { fs, options } = setup();
  writeLegacy(fs, [legacyTask(1), legacyTask(2, { due: { date: '2026-10-20' } }), legacyTask(3, { parentId: '1' })]);
  const before = fs.read('tasks-g1-0.json');
  const store = createDeviceStore(fs, options);
  assert.equal(store.metadata().count, 3);
  assert.equal(store.metadata().legacySchema, true);
  assert.deepEqual(store.getTask('1').labels, []);
  assert.equal(store.listTasks({ group: 'today' }).total, 1);
  assert.equal(store.listTasks({ label: 'x' }).total, 0);
  assert.equal(store.listTasks({ projectId: 'p1' }).total, 3);
  assert.equal(fs.read('tasks-g1-0.json'), before);
  assert.deepEqual(legacyPrefs(store.preferences()), { checkboxInList: false, resumeLastView: false });
});

test('v0.1 pendings and history survive migration to a v2 generation', () => {
  const { fs, options } = setup();
  writeLegacy(fs, [legacyTask(1), legacyTask(2)]);
  const legacy = createDeviceStore(fs, options);
  const event = legacy.completeTask('1');
  const migrated = createDeviceStore(fs, options);
  assert.equal(migrated.pendingOperations().length, 1);
  install(migrated, [fixtureTask(1, { labels: ['a'] }), fixtureTask(2)], 'g2');
  const after = createDeviceStore(fs, options);
  assert.equal(after.metadata().schemaVersion, 2);
  assert.equal(after.pendingOperations()[0].uuid, migrated.pendingOperations()[0].uuid);
  assert.equal(after.history()[0].id, event.id);
  assert.equal(after.pendingOperations()[0].command.args.id, '1');
});

test('partial or odd legacy fields fall back safely; corrupt legacy block keeps previous generation', () => {
  const { fs, options } = setup();
  writeLegacy(fs, [{ id: 7, content: 'Antigo', priority: 'x', labels: 'bad', parent_id: 3 }]);
  const store = createDeviceStore(fs, options);
  const task = store.getTask('7');
  assert.deepEqual([task.title, task.priority, task.labels, task.parentId, task.projectName], ['Antigo', 1, [], '3', '']);
  fs.write('tasks-g1-0.json', 'broken');
  const damaged = createDeviceStore(fs, options);
  assert.equal(damaged.metadata().count, 0);
  assert.equal(damaged.metadata().recoveryWarning, 'CACHE_CORRUPT');
});

test('project and label filters paginate stably and keep all groups reachable', () => {
  const { store } = setup();
  const many = Array.from({ length: 10 }, (_, i) => fixtureTask(100 + i, { projectId: 'p9', labels: ['lote'], due: i % 2 ? { date: '2026-10-20' } : null }));
  install(store, sample().concat(many));
  assert.equal(store.listTasks({}).total, 14);
  const first = store.listTasks({ label: 'lote', offset: 0, limit: 4 });
  const second = store.listTasks({ label: 'lote', offset: 4, limit: 4 });
  const third = store.listTasks({ label: 'lote', offset: 8, limit: 4 });
  assert.deepEqual([first.total, first.hasMore, third.hasMore, third.tasks.length], [10, true, false, 2]);
  const ids = first.tasks.concat(second.tasks, third.tasks).map((task) => task.id);
  assert.equal(new Set(ids).size, 10);
  assert.deepEqual(store.listTasks({ label: 'lote', offset: 4, limit: 4 }).tasks.map((t) => t.id), second.tasks.map((t) => t.id));
  assert.equal(store.listTasks({ projectId: 'p2' }).total, 2);
  assert.equal(store.listTasks({ projectId: 'p1', label: 'casa' }).total, 1);
  assert.equal(store.listTasks({ group: 'today', label: 'lote' }).total, 5);
  const facets = store.facets();
  assert.deepEqual(facets.projects.map((p) => [p.name, p.count]), [['', 10], ['Casa', 2], ['Trabalho', 2]].sort((a, b) => a[0].localeCompare(b[0])));
  assert.deepEqual(facets.labels.map((l) => [l.name, l.count]), [['casa', 2], ['lote', 10], ['rapido', 1]]);
});

test('empty project and label filters return a clean empty page', () => {
  const { store } = setup(); install(store, sample());
  const noLabel = store.listTasks({ label: 'inexistente' });
  assert.deepEqual([noLabel.total, noLabel.tasks.length, noLabel.hasMore], [0, 0, false]);
  assert.equal(store.listTasks({ projectId: 'sumiu', offset: 8 }).total, 0);
  const empty = setup().store;
  assert.deepEqual(empty.facets(), { projects: [], labels: [] });
  // A completed task leaves its label's facet once the completion is stored.
  store.completeTask('2');
  assert.equal(store.listTasks({ label: 'casa' }).total, 1);
  store.completeTask('3');
  assert.equal(store.listTasks({ projectId: 'p2' }).total, 0);
  assert.equal(store.facets().projects.some((p) => p.id === 'p2'), false);
});

test('parent relation: child counts, children list and parent completion block', () => {
  const { store } = setup(); install(store, sample());
  assert.equal(store.listTasks({}).tasks.find((task) => task.id === '1').childCount, 1);
  assert.equal(store.listTasks({}).tasks.find((task) => task.id === '2').childCount, 0);
  assert.deepEqual(store.children('1').map((task) => task.id), ['4']);
  assert.throws(() => store.completeTask('1'), /HAS_ACTIVE_SUBTASKS/);
  assert.equal(store.pendingOperations().length, 0);
  store.completeTask('4');
  assert.deepEqual(store.children('1'), []);
  assert.equal(store.listTasks({}).tasks.find((task) => task.id === '1').childCount, 0);
  assert.equal(store.completeTask('1').taskId, '1');
});

test('last view is opt-in, persisted on the device and sanitized', () => {
  const { fs, options, store } = setup(); install(store, sample());
  assert.equal(store.saveLastView({ mode: 'label', label: 'casa', offset: 4 }), false);
  assert.equal(store.lastView(), null);
  store.setPreferences({ resumeLastView: true });
  assert.equal(store.saveLastView({ mode: 'project', projectId: 'p2', filterName: 'Trabalho', offset: 8 }), true);
  const restarted = createDeviceStore(fs, options);
  assert.deepEqual(restarted.lastView(), { mode: 'project', group: null, projectId: 'p2', label: null, filterName: 'Trabalho', offset: 8 });
  restarted.saveLastView({ mode: 'group', group: 'today', offset: -3 });
  assert.deepEqual([restarted.lastView().group, restarted.lastView().offset], ['today', 0]);
  restarted.saveLastView({ mode: 'invalid' });
  assert.equal(restarted.lastView(), null);
  restarted.saveLastView({ mode: 'group', group: 'today' });
  restarted.setPreferences({ resumeLastView: false });
  assert.equal(createDeviceStore(fs, options).lastView(), null);
  assert.equal(createDeviceStore(fs, options).saveLastView({ mode: 'home' }), false);
});

test('preferences default safely, ignore non-boolean input and tolerate a corrupt file', () => {
  const { fs, options, store } = setup(); install(store, sample());
  assert.deepEqual(legacyPrefs(store.preferences()), { checkboxInList: false, resumeLastView: false });
  store.setPreferences({ checkboxInList: 'true', resumeLastView: 1 });
  assert.deepEqual(legacyPrefs(store.preferences()), { checkboxInList: false, resumeLastView: false });
  store.setPreferences({ checkboxInList: true });
  assert.equal(createDeviceStore(fs, options).preferences().checkboxInList, true);
  fs.write('prefs.json', 'torn');
  assert.deepEqual(legacyPrefs(createDeviceStore(fs, options).preferences()), { checkboxInList: false, resumeLastView: false });
  assert.deepEqual(legacyPrefs(store.setPreferences(undefined)), { checkboxInList: false, resumeLastView: false });
});

test('read-only store never writes the last view', () => {
  const { fs, options, store } = setup(); install(store, sample());
  store.setPreferences({ resumeLastView: true });
  fs.write('queue-a.json', 'broken'); fs.write('queue-b.json', 'broken');
  const readOnly = createDeviceStore(fs, { ...options, readOnly: true });
  const snapshot = fs.read('prefs.json');
  assert.equal(readOnly.saveLastView({ mode: 'group', group: 'today' }), false);
  assert.equal(fs.read('prefs.json'), snapshot);
  assert.throws(() => readOnly.setPreferences({ checkboxInList: true }), /READ_ONLY_CACHE/);
});

test('optional list checkbox: confirmed completion is persisted and readable before success', () => {
  const { fs, options, store } = setup(); install(store, sample());
  store.setPreferences({ checkboxInList: true });
  assert.equal(store.preferences().checkboxInList, true);
  // The page asks for confirmation, then stores through the same safe path as the detail page.
  const event = store.completeTask('3');
  assert.equal(store.history().some((item) => item.id === event.id), true);
  const restarted = createDeviceStore(fs, options);
  assert.equal(restarted.history().some((item) => item.id === event.id), true);
  assert.equal(restarted.getTask('3'), null);
  const operation = restarted.pendingOperations().find((op) => op.completionId === event.id);
  assert.deepEqual(operation.command.args, { id: '3', completed_at: event.completedAt });
  // A repeated tap keeps the original UUID and arguments.
  assert.equal(restarted.completeTask('3').operationUuid, event.operationUuid);
  assert.equal(restarted.pendingOperations().length, 1);
});

test('checkbox on a recurring task stays local-only and a failing disk never shows success', () => {
  const { fs, store } = setup();
  install(store, [fixtureTask(1, { due: { date: '2026-10-20', is_recurring: true, string: 'every week' } }), fixtureTask(2)]);
  assert.equal(store.pendingOperations().length, 0);
  store.completeTask('1');
  assert.equal(store.pendingOperations()[0].state, 'blocked_recurring');
  assert.equal(store.pendingOperations()[0].command, null);
  fs.failAt = fs.writes + 1;
  assert.throws(() => store.completeTask('2'));
  assert.equal(store.history().some((item) => item.taskId === '2'), false);
});

test('sync applies optional preferences after the generation; missing field keeps defaults', async () => {
  const { store } = setup();
  const tasks = [{ id: '1', title: 'a', labels: ['x'] }];
  const remote = (preferences) => async ({ method, params }) => {
    if (method === 'pulso.identify') return { accountId: 'a' };
    if (method === 'pulso.snapshot') return { id: 'n1', accountId: 'a', blockCount: 1, count: 1, syncedAt: '2026-10-21T12:00:00Z', ...(preferences ? { preferences } : {}) };
    if (method === 'pulso.block') return { id: 'n1', index: 0, tasks, checksum: checksum(JSON.stringify(tasks)) };
    if (method === 'pulso.installed') return {};
    throw new Error(`UNEXPECTED ${method}${params.index}`);
  };
  await synchronizeDevice(store, remote());
  assert.deepEqual(legacyPrefs(store.preferences()), { checkboxInList: false, resumeLastView: false });
  assert.deepEqual(store.getTask('1').labels, ['x']);
  const tasksB = tasks;
  store.beginGeneration({ id: 'n2', accountId: 'a', blockCount: 1, count: 1 }); store.stageBlock('n2', 0, tasksB); store.activateGeneration('n2');
  await assert.rejects(synchronizeDevice(store, remote({ checkboxInList: true })), /GENERATION_EXISTS/);
});

test('bridge manifest carries preferences from settings and nothing else is added to the protocol', async () => {
  const values = new Map([['pulso.prefs.checkbox', 'true']]);
  const settings = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const coordinator = { pullTasks: async () => ({ accountId: 'a', syncedAt: '2026-10-21T12:00:00Z', tasks: [{ id: '1', title: 'a', labels: ['x'] }] }) };
  const bridge = createBridge({ coordinator, store: { list: () => [] }, settings });
  const manifest = await bridge.handle({ method: 'pulso.snapshot', params: { protocol: PROTOCOL_VERSION, accountId: 'a' } });
  assert.deepEqual(legacyPrefs(manifest.preferences), { checkboxInList: true, resumeLastView: false });
  const block = await bridge.handle({ method: 'pulso.block', params: { protocol: PROTOCOL_VERSION, accountId: 'a', id: manifest.id, index: 0 } });
  assert.deepEqual(block.tasks[0].labels, ['x']);
  await assert.rejects(bridge.handle({ method: 'pulso.snapshot', params: { protocol: 1, accountId: 'a' } }), /PROTOCOL_MISMATCH/);
});

test('state description is consistent: cache, last sync, pending, errors', () => {
  const nowMs = Date.parse('2026-10-20T12:00:00Z');
  const meta = { generation: 'g', count: 12, lastSync: '2026-10-20T09:00:00Z', readOnly: false, recoveryWarning: null, legacySchema: false };
  const ok = describeState({ meta, operations: [], nowMs, offsetMinutes: 180 });
  assert.equal(ok.tone, 'ok');
  assert.match(ok.lines.join('\n'), /Cache offline: 12 tarefas\./);
  assert.match(ok.lines.join('\n'), /20\/10 06:00 \(há 3 h\)/);
  assert.match(ok.lines.join('\n'), /Sem pendências/);
  const busy = describeState({ meta, operations: [{ state: 'pending' }, { state: 'conflict' }, { state: 'blocked_recurring' }, { state: 'confirmed' }], nowMs });
  assert.equal(busy.tone, 'warn');
  assert.match(busy.lines.join('\n'), /1 a enviar, 1 em conflito, 1 recorrente/);
  const failed = describeState({ meta: { ...meta, readOnly: true, legacySchema: true }, nowMs, error: 'Token inválido.' });
  assert.equal(failed.tone, 'error');
  assert.match(failed.lines.join('\n'), /Token inválido\./);
  assert.match(failed.lines.join('\n'), /sincronize para ver etiquetas/);
  assert.match(describeState({ meta: { generation: null, count: 0 }, nowMs }).lines[0], /Cache vazio/);
});

test('unreadable queue never claims zero pendings and keeps the stale-cache warning', () => {
  const nowMs = Date.parse('2026-10-20T12:00:00Z');
  const meta = { generation: 'g', count: 12, lastSync: '2026-10-20T09:00:00Z', readOnly: true, readOnlyReason: 'QUEUE_CORRUPT', recoveryWarning: null, legacySchema: false };
  const text = describeState({ meta, operations: [], nowMs }).lines.join('\n');
  assert.doesNotMatch(text, /Sem pendências/);
  assert.match(text, /Pendências desconhecidas/);
  assert.match(text, /Conclusões sobrepostas desconhecidas/);
  assert.match(text, /desatualizado/);
  assert.equal(describeState({ meta, nowMs }).tone, 'error');
});

test('cache without recoverable copy is distinct from an effective recovery', () => {
  const nowMs = Date.parse('2026-10-20T12:00:00Z');
  const base = { generation: 'g', count: 1, lastSync: '2026-10-20T09:00:00Z', readOnly: false, legacySchema: false };
  const corrupt = describeState({ meta: { ...base, generation: null, count: 0, lastSync: null, recoveryWarning: 'CACHE_CORRUPT' }, nowMs });
  const corruptText = corrupt.lines.join('\n');
  assert.doesNotMatch(corruptText, /recuperado/i);
  assert.match(corruptText, /sem cópia recuperável/);
  assert.equal(corrupt.tone, 'error');
  const recovered = describeState({ meta: { ...base, recoveryWarning: 'CACHE_RECOVERED' }, nowMs });
  assert.match(recovered.lines.join('\n'), /Cache recuperado de uma cópia anterior/);
  assert.doesNotMatch(recovered.lines.join('\n'), /sem cópia recuperável/);
  assert.equal(recovered.tone, 'warn');
});
