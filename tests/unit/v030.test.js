import test from 'node:test';
import assert from 'node:assert/strict';
import { TodoistClient } from '../../app-side/todoist-client.js';
import { checkConnection, readConnection, CONNECTION_KEY, CHECK_KEY } from '../../app-side/connection.js';
import { SyncCoordinator, dueKey } from '../../app-side/sync-coordinator.js';
import { OperationStore } from '../../app-side/operation-store.js';
import { createBridge } from '../../app-side/bridge.js';
import { PROTOCOL_VERSION } from '../../shared/protocol/constants.js';

function storage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { values, getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key) };
}
const reply = (status, body = {}) => ({ status, headers: {}, json: async () => body });
function client(settings, handler) {
  const calls = [];
  const instance = new TodoistClient({ getToken: () => settings.getItem('pulso.token'), fetch: async (url, options) => { calls.push({ url, options }); return handler(url, options); }, now: () => 1000 });
  return { instance, calls };
}

test('connection check stores only a state and a timestamp, never the token or account id', async () => {
  const settings = storage({ 'pulso.token': 'SECRET-TOKEN-123' });
  const { instance, calls } = client(settings, () => reply(200, { sub: 'account-xyz' }));
  assert.equal(await checkConnection({ client: instance, settings, now: () => Date.parse('2026-12-24T10:00:00Z') }), 'connected');
  const raw = settings.getItem(CONNECTION_KEY);
  assert.deepEqual(JSON.parse(raw), { state: 'connected', checkedAt: '2026-12-24T10:00:00.000Z' });
  assert.doesNotMatch(raw, /SECRET|account-xyz/);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/api\/v1\/user$/);
  assert.equal(calls[0].options.headers.Authorization, 'Bearer SECRET-TOKEN-123');
});

test('connection states: missing, invalid, offline and recovery after a replaced token', async () => {
  const settings = storage();
  let status = 401;
  const { instance } = client(settings, () => status === 'throw' ? Promise.reject(new Error('socket')) : reply(status, { sub: 'a' }));
  assert.equal(await checkConnection({ client: instance, settings }), 'missing');
  settings.setItem('pulso.token', 'bad');
  assert.equal(await checkConnection({ client: instance, settings }), 'invalid');
  // Same credential stays blocked for sync requests, but an explicit check asks the server again.
  status = 200;
  assert.equal(await checkConnection({ client: instance, settings }), 'connected');
  settings.setItem('pulso.token', 'other'); status = 'throw';
  assert.equal(await checkConnection({ client: instance, settings }), 'offline');
  assert.equal(readConnection(settings).state, 'offline');
  settings.setItem(CONNECTION_KEY, '{broken'); assert.equal(readConnection(settings), null);
});

test('bridge records connected on identify and invalid on AUTH, ignoring protocol faults', async () => {
  const settings = storage({ 'pulso.token': 't' });
  const store = new OperationStore(storage());
  let fail = null;
  const coordinator = { identify: async () => { if (fail) { const e = new Error(fail); e.code = fail; throw e; } return { accountId: 'a' }; } };
  const bridge = createBridge({ coordinator, store, settings, now: () => Date.parse('2026-12-24T10:00:00Z') });
  await bridge.handle({ method: 'pulso.identify', params: { protocol: PROTOCOL_VERSION } });
  assert.equal(readConnection(settings).state, 'connected');
  fail = 'AUTH';
  await assert.rejects(bridge.handle({ method: 'pulso.identify', params: { protocol: PROTOCOL_VERSION } }), (error) => { bridge.failed(error); return true; });
  assert.equal(readConnection(settings).state, 'invalid');
  bridge.failed(Object.assign(new Error('PROTOCOL_MISMATCH'), { code: 'PROTOCOL_MISMATCH' }));
  assert.equal(readConnection(settings).state, 'invalid');
});

const baseTask = { id: '1', title: 'Tarefa', projectId: 'p1', projectName: '', parentId: null, labels: [], priority: 1,
  due: { date: '2026-12-24', string: 'hoje', lang: 'pt', is_recurring: false, timezone: null }, revision: 'r1' };
const op = (args, extra = {}) => ({ uuid: '00000000-0000-4000-8000-000000000001', accountId: 'a', taskId: '1', baseTask, state: 'pending',
  command: { uuid: '00000000-0000-4000-8000-000000000001', type: 'item_complete', args }, ...extra });
function coordinatorFor(remoteDue) {
  const sent = [];
  const remote = { id: '1', content: 'Tarefa', project_id: 'p1', parent_id: null, priority: 1, due: remoteDue, updated_at: 'r1' };
  const session = { getUser: async () => ({ accountId: 'a' }), getTasks: async () => [remote], getTask: async () => remote,
    runCommand: async (command) => { sent.push(command); return { state: 'confirmed', code: 'OK' }; } };
  return { sent, coordinator: new SyncCoordinator({ client: { createSession: () => session }, store: new OperationStore(storage()) }) };
}

test('completed_at is accepted, legacy date_completed is still accepted, other shapes are rejected', async () => {
  let { sent, coordinator } = coordinatorFor(baseTask.due);
  const [result] = await coordinator.processOperations('a', [op({ id: '1', completed_at: '2026-12-24T10:00:00.000Z' })]);
  assert.equal(result.state, 'confirmed');
  assert.deepEqual(sent[0].args, { id: '1', completed_at: '2026-12-24T10:00:00.000Z' });
  ({ coordinator } = coordinatorFor(baseTask.due));
  assert.equal((await coordinator.processOperations('a', [op({ id: '1', date_completed: '2026-12-24T10:00:00.000Z' })]))[0].state, 'confirmed');
  for (const args of [{ id: '1' }, { id: '1', completed_at: 'ontem' }, { id: '1', completed_at: '2026-12-24T10:00:00Z', date_completed: '2026-12-24T10:00:00Z' }]) {
    ({ coordinator } = coordinatorFor(baseTask.due));
    await assert.rejects(coordinator.processOperations('a', [op(args)]), { code: 'INVALID_OPERATION' });
  }
});

test('due comparison ignores server-generated text but not date, time, zone or recurrence', async () => {
  assert.equal(dueKey({ date: '2026-12-24', string: 'hoje', lang: 'pt' }), dueKey({ date: '2026-12-24', string: 'Dec 24', lang: 'en', is_recurring: false }));
  assert.notEqual(dueKey({ date: '2026-12-24' }), dueKey({ date: '2026-12-25' }));
  assert.notEqual(dueKey({ date: '2026-12-24T10:00:00' }), dueKey({ date: '2026-12-24T10:00:00Z', timezone: 'America/Sao_Paulo' }));
  assert.notEqual(dueKey({ date: '2026-12-24', is_recurring: true }), dueKey({ date: '2026-12-24' }));
  assert.equal(dueKey(null), null);
  let { coordinator } = coordinatorFor({ date: '2026-12-24', string: 'Dec 24', lang: 'en', is_recurring: false, timezone: null });
  assert.equal((await coordinator.processOperations('a', [op({ id: '1', completed_at: '2026-12-24T10:00:00.000Z' })]))[0].state, 'confirmed');
  ({ coordinator } = coordinatorFor({ date: '2026-12-26', string: '26 dez', lang: 'pt', is_recurring: false, timezone: null }));
  assert.equal((await coordinator.processOperations('a', [op({ id: '1', completed_at: '2026-12-24T10:00:00.000Z' })]))[0].code, 'REMOTE_CHANGED');
});

test('Settings App shows the connection card, verifies on save and on demand, and never renders the token', async () => {
  let page = null;
  const render = (props, children) => ({ props, children });
  Object.assign(globalThis, { AppSettingsPage: (options) => { page = options; } });
  for (const name of ['View', 'Text', 'TextInput', 'Button', 'Toggle', 'Select']) globalThis[name] = (props, children) => ({ component: name, ...render(props, children) });
  await import(`../../setting/index.js?v030=${Date.now()}`);
  const settings = storage();
  const flat = (node, out = []) => { if (Array.isArray(node)) node.forEach((child) => flat(child, out)); else if (node && typeof node === 'object') { out.push(node); flat(node.children, out); } return out; };
  const textOf = (tree) => flat(tree).filter((node) => node.component === 'Text').map((node) => String(node.children)).join('\n');
  const buttons = (tree) => flat(tree).filter((node) => node.component === 'Button');
  let tree = page.build({ settingsStorage: settings });
  assert.match(textOf(tree), /Sem token/);
  assert.match(textOf(tree), /Integrações → Desenvolvedor/);
  assert.equal(buttons(tree).some((node) => node.props.label === 'Verificar token'), false);
  flat(tree).find((node) => node.component === 'TextInput').props.onChange('  NEW-SECRET  ');
  buttons(tree).find((node) => node.props.label === 'Salvar token').props.onClick();
  assert.equal(settings.getItem('pulso.token'), 'NEW-SECRET');
  assert.ok(settings.getItem(CHECK_KEY));
  tree = page.build({ settingsStorage: settings });
  assert.match(textOf(tree), /Verificando…/);
  assert.doesNotMatch(JSON.stringify(tree), /NEW-SECRET/);
  settings.setItem(CONNECTION_KEY, JSON.stringify({ state: 'invalid', checkedAt: '2026-12-24T10:00:00Z' }));
  tree = page.build({ settingsStorage: settings });
  assert.match(textOf(tree), /Token inválido/);
  assert.match(textOf(tree), /Última verificação/);
  settings.removeItem(CHECK_KEY);
  buttons(tree).find((node) => node.props.label === 'Verificar token').props.onClick();
  assert.ok(settings.getItem(CHECK_KEY));
  buttons(page.build({ settingsStorage: settings })).find((node) => node.props.label === 'Apagar token').props.onClick();
  buttons(page.build({ settingsStorage: settings })).find((node) => node.props.label === 'Confirmar remoção').props.onClick();
  assert.equal(settings.getItem('pulso.token'), null);
  assert.match(textOf(page.build({ settingsStorage: settings })), /Sem token/);
  for (const name of ['AppSettingsPage', 'View', 'Text', 'TextInput', 'Button', 'Toggle', 'Select']) delete globalThis[name];
});
