// This is a Node-host smoke test of actual application entrypoints with mocked
// Zepp APIs. It is deliberately NOT a Zepp simulator/hardware integration test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
// v0.4 added appearance fields; these v0.2 checks look only at the original two.
const legacyPrefs = (prefs) => ({ checkboxInList: prefs.checkboxInList, resumeLastView: prefs.resumeLastView });

const state = globalThis.__pulsoQaHost = {
  files: new Map(),
  unreadable: new Set(),
  instant: '2026-10-21T02:15:30.500Z',
  local: [2026, 10, 20, 23, 15, 30],
  app: null, pages: [], side: null, settingsPage: null, settings: new Map(), widgets: [], routes: [],
};
const sources = {
  '@zeppos/zml/base-app': 'export const BaseApp = options => options;',
  '@zeppos/zml/base-page': 'export const BasePage = options => options;',
  '@zeppos/zml/base-side': `export const BaseSideService = options => options;
    export const settingsLib = {
      getItem: key => globalThis.__pulsoQaHost.settings.get(key) ?? null,
      setItem: (key,value) => globalThis.__pulsoQaHost.settings.set(key,value),
      removeItem: key => globalThis.__pulsoQaHost.settings.delete(key)
    };`,
  '@zos/router': `export const push = route => globalThis.__pulsoQaHost.routes.push(route); export const back = () => {};`,
  '@zos/ui': `export const widget = { TEXT: 'TEXT', BUTTON: 'BUTTON' };
    export const align = { LEFT: 0, CENTER_V: 1 }; export const text_style = { WRAP: 1 };
    export function createWidget(type, props) { const item = {type,props}; globalThis.__pulsoQaHost.widgets.push(item); return item; }
    export function deleteWidget(item) { const list=globalThis.__pulsoQaHost.widgets; const i=list.indexOf(item); if(i>=0) list.splice(i,1); }
    export function getTextLayout(text, props) { return {height: Math.ceil(text.length / Math.max(1,Math.floor(props.text_width / (props.text_size/2)))) * props.text_size}; }
  `,
  '@zos/sensor': `export class Time {
    getTime(){ return Date.parse(globalThis.__pulsoQaHost.instant); }
    getFullYear(){ return globalThis.__pulsoQaHost.local[0]; }
    getMonth(){ return globalThis.__pulsoQaHost.local[1]; }
    getDate(){ return globalThis.__pulsoQaHost.local[2]; }
    getHours(){ return globalThis.__pulsoQaHost.local[3]; }
    getMinutes(){ return globalThis.__pulsoQaHost.local[4]; }
    getSeconds(){ return globalThis.__pulsoQaHost.local[5]; }
  }`,
  '@zos/fs': `const s = globalThis.__pulsoQaHost;
    export function readFileSync({path,options}) {
      if(options.encoding!=='utf8') throw Error('ENCODING');
      return s.unreadable.has(path) ? undefined : s.files.get(path);
    }
    export function writeFileSync({path,data,options}) {
      if(options.encoding!=='utf8') throw Error('ENCODING'); s.files.set(path,data);
    }
    export function statSync({path}) { return s.files.has(path) ? {size:s.files.get(path).length} : undefined; }
    export function rmSync({path}) { s.files.delete(path); return 0; }
    export function readdirSync() { return [...s.files.keys()]; }
  `,
};
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (Object.hasOwn(sources, specifier)) return { url: `qa-zepp:${specifier}`, shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith('qa-zepp:')) return { format: 'module', source: sources[url.slice(8)], shortCircuit: true };
    return nextLoad(url, context);
  },
});
globalThis.App = (options) => { state.app = options; };
globalThis.getApp = () => ({ _options: state.app });

await import('../../app.js');
const { watchContext } = await import('../../shared/adapters/watch-clock.js');
const { zeppFs } = await import('../../shared/adapters/zepp-fs.js');

test('QA Zepp host mock: UTC instant/local day and UTC-03 offset stay distinct at midnight', () => {
  assert.deepEqual(watchContext(), {
    completedAt: '2026-10-21T02:15:30.500Z', localDate: '2026-10-20',
    timezone: 'UTC-03:00', timezoneOffsetMinutes: 180,
  });
});

test('QA Zepp host mock: unreadable existing file is an error, absent file is null', () => {
  assert.equal(zeppFs.read('absent'), null);
  state.files.set('unreadable', 'valid-data');
  state.unreadable.add('unreadable');
  assert.throws(() => zeppFs.read('unreadable'), { code: 'STORAGE_READ_FAILED' });
  state.unreadable.clear(); state.files.delete('unreadable');
});

test('QA Zepp host mock: actual App cold start loads local journal before any network', () => {
  state.app.onCreate();
  assert.equal(state.app.globalData.storageError, null);
  const store = state.app.globalData.store;
  assert.equal(store.metadata().count, 0);
  store.beginGeneration({ id: 'host-1', accountId: 'a', blockCount: 1, count: 1 });
  store.stageBlock('host-1', 0, [{ id: '1', content: 'Tarefa local sintética' }]);
  store.activateGeneration('host-1');
  store.completeTask('1', watchContext());
  state.app.onCreate();
  const reopened = state.app.globalData.store;
  assert.notEqual(reopened, store);
  assert.equal(reopened.history()[0].completedAt, '2026-10-21T02:15:30.500Z');
  assert.equal(reopened.history()[0].localDate, '2026-10-20');
  assert.equal(reopened.pendingOperations().length, 1);
  assert.equal(reopened.getTask('1'), null);
});

globalThis.Page = (options) => { state.pages.push(options); };
globalThis.AppSideService = (options) => { state.side = options; };
globalThis.AppSettingsPage = (options) => { state.settingsPage = options; };
for (const name of ['View', 'Text', 'TextInput', 'Button', 'Toggle', 'Select']) globalThis[name] = (props, children) => ({ component: name, props, children });
await import('../../page/tasks/index.js');
await import('../../page/detail/index.js');
await import('../../page/pending/index.js');
await import('../../page/history/index.js');
await import('../../page/about/index.js');
await import('../../setting/index.js');
await import('../../app-side/index.js');

// v0.4 home buttons carry a count, e.g. "Hoje (2)"; a bare group name still finds them.
const findButton = (label) => state.widgets.find((item) => item.type === 'BUTTON' && item.props.text === label)
  || state.widgets.find((item) => item.type === 'BUTTON' && new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(\\d+\\)$`).test(item.props.text));

test('QA Zepp host mock: Settings never renders persisted token and accepts replacement only on phone', () => {
  const storage = { getItem: (key) => state.settings.get(key) ?? null, setItem: (key,value) => state.settings.set(key,value), removeItem: (key) => state.settings.delete(key) };
  state.settings.set('pulso.token', 'SIMULATED_PHONE_SECRET');
  const settings = state.settingsPage.build({ settingsStorage: storage });
  assert.doesNotMatch(JSON.stringify(settings), /SIMULATED_PHONE_SECRET/);
  const input = settings.children.find((node) => node.component === 'TextInput');
  assert.equal(input.props.value, '');
  input.props.onChange('SIMULATED_REPLACEMENT');
  assert.equal(state.settings.get('pulso.token'), 'SIMULATED_PHONE_SECRET');
  settings.children.find((node) => node.component === 'Button' && node.props.label === 'Salvar token').props.onClick();
  assert.equal(state.settings.get('pulso.token'), 'SIMULATED_REPLACEMENT');
  assert.doesNotMatch(JSON.stringify(state.settingsPage.build({ settingsStorage: storage })), /SIMULATED_REPLACEMENT/);
});

test('QA Zepp host mock: actual Side native fetch wrapper, task page and detail complete/sync end to end', async () => {
  state.files.clear(); state.app.onCreate();
  const remote = new Map([['2', { id: '2', content: 'Tarefa futura sintética', project_id: 'p', priority: 1, parent_id: null,
    updated_at: 'r1', due: { date: '2035-01-01' } }]]);
  const commands = [];
  state.side.fetch = async (options) => {
    assert.equal(typeof options, 'object');
    assert.match(options.headers.Authorization, /^Bearer /);
    const path = new URL(options.url).pathname;
    let body;
    if (path.endsWith('/user')) body = { sub: 'a' };
    else if (path.endsWith('/projects')) body = { results: [{ id: 'p', name: 'Projeto QA' }], next_cursor: null };
    else if (path.endsWith('/tasks')) body = { results: [...remote.values()], next_cursor: null };
    else if (path.endsWith('/sync')) {
      const command = JSON.parse(new URLSearchParams(options.body).get('commands'))[0];
      commands.push(command); remote.delete(command.args.id); body = { sync_status: { [command.uuid]: 'ok' } };
    } else body = remote.get(path.split('/').at(-1));
    return { status: body ? 200 : 404, headers: {}, body: JSON.stringify(body || {}) };
  };
  state.side.onInit();
  assert.ok(state.side.bridge);
  const request = (message) => new Promise((resolve,reject) => state.side.onRequest(message, (error,result) => error ? reject(error) : resolve(result)));
  const { synchronizeDevice } = await import('../../shared/adapters/device-sync.js');
  await synchronizeDevice(state.app.globalData.store, request);
  const [tasks, detail, pending, history] = state.pages;
  tasks.onInit(); tasks.build();
  assert.ok(findButton('Próximas'));
  findButton('Próximas').props.click_func();
  assert.ok(findButton('Tarefa futura sintética'));
  findButton('Tarefa futura sintética').props.click_func();
  assert.deepEqual(state.routes.at(-1), { url: 'page/detail/index', params: { id: '2' } });
  detail.onInit({ id: '2' }); detail.build();
  assert.ok(state.widgets.some((item) => item.props.text.includes('Projeto QA')));
  findButton('Concluir').props.click_func();
  assert.equal(state.app.globalData.store.pendingOperations().length, 1);
  assert.equal(state.app.globalData.store.history()[0].localDate, '2026-10-20');
  pending.onInit(); pending.build(); assert.ok(state.widgets.some((item) => item.props.text === 'Concluir • A enviar'));
  history.onInit(); history.build(); assert.ok(state.widgets.some((item) => item.props.text.includes('Dia local: 2026-10-20')));
  await synchronizeDevice(state.app.globalData.store, request);
  assert.equal(commands.length, 1);
  assert.equal(commands[0].args.completed_at, '2026-10-21T02:15:30.500Z');
  assert.equal(state.app.globalData.store.pendingOperations().length, 0);
  assert.equal(state.app.globalData.store.history()[0].state, 'confirmed');
  assert.doesNotMatch(JSON.stringify([...state.files]), /SIMULATED_REPLACEMENT/);
});

test('QA Zepp host mock: Settings conflict resolution is explicit, preserves history and never writes recurring command', async () => {
  state.files.clear(); state.settings.clear(); state.settings.set('pulso.token', 'SIMULATED_PHONE_ONLY'); state.app.onCreate();
  const task = { id: '3', content: 'Recorrência sintética', project_id: 'p', parent_id: null, priority: 1, updated_at: 'r1',
    due: { date: '2026-10-20', string: 'todos os dias', is_recurring: true } };
  let remoteCommands = 0;
  state.side.fetch = async (options) => {
    const path = new URL(options.url).pathname;
    if (path.endsWith('/sync')) { remoteCommands++; throw Error('RECURRING_COMMAND_MUST_NOT_BE_SENT'); }
    const body = path.endsWith('/user') ? { sub: 'a' } : path.endsWith('/projects') ? { results: [], next_cursor: null }
      : path.endsWith('/tasks') ? { results: [task], next_cursor: null } : task;
    return { status: 200, headers: {}, body };
  };
  state.side.onInit();
  const request = (message) => new Promise((resolve,reject) => state.side.onRequest(message, (error,result) => error ? reject(error) : resolve(result)));
  const { synchronizeDevice } = await import('../../shared/adapters/device-sync.js');
  const store = state.app.globalData.store;
  await synchronizeDevice(store, request);
  const event = store.completeTask('3', watchContext());
  await synchronizeDevice(store, request);
  assert.equal(store.getTask('3').due.date, '2026-10-21');
  const storage = { getItem: (key) => state.settings.get(key) ?? null, setItem: (key,value) => state.settings.set(key,value), removeItem: (key) => state.settings.delete(key) };
  let page = state.settingsPage.build({ settingsStorage: storage });
  assert.equal(page.children.filter((node) => node.component === 'Button' && node.props.label === 'Revisar e resolver').length, 1);
  assert.equal(state.settings.has('pulso.resolve'), false);
  page.children.find((node) => node.component === 'Button' && node.props.label === 'Revisar e resolver').props.onClick();
  assert.equal(state.settings.has('pulso.resolve'), false);
  page = state.settingsPage.build({ settingsStorage: storage });
  page.children.find((node) => node.component === 'Button' && node.props.label === 'Confirmar resolução local').props.onClick();
  state.side.onSettingsChange({ key: 'pulso.resolve', newValue: state.settings.get('pulso.resolve') });
  await synchronizeDevice(store, request);
  assert.equal(store.pendingOperations().length, 0);
  assert.equal(store.history()[0].id, event.id);
  assert.equal(store.history()[0].state, 'resolved');
  assert.equal(store.getTask('3').due.date, '2026-10-20');
  assert.equal(remoteCommands, 0);
});

test('QA Zepp host mock: corrupt queue opens raw cached tasks read only without deleting local data', () => {
  const preserved = new Map(state.files);
  state.files.set('queue-a.json', 'CORRUPTED_A'); state.files.set('queue-b.json', 'CORRUPTED_B');
  state.app.onCreate();
  const readonly = state.app.globalData.store;
  assert.equal(readonly.metadata().readOnly, true);
  assert.equal(readonly.getTask('3').id, '3');
  assert.throws(() => readonly.completeTask('3', watchContext()), { code: 'READ_ONLY_CACHE' });
  assert.equal(state.files.get('queue-a.json'), 'CORRUPTED_A');
  assert.equal(state.files.get('queue-b.json'), 'CORRUPTED_B');
  for (const [name, raw] of preserved) if (!name.startsWith('queue-')) assert.equal(state.files.get(name), raw);
});

const shown = (needle) => state.widgets.some((item) => String(item.props.text).includes(needle));

test('QA Zepp host mock: Settings expose the checkbox toggle and four appearance choices, without touching the token', () => {
  state.settings.clear();
  const storage = { getItem: (key) => state.settings.get(key) ?? null, setItem: (key,value) => state.settings.set(key,value), removeItem: (key) => state.settings.delete(key) };
  const nodes = (component) => state.settingsPage.build({ settingsStorage: storage }).children.filter((node) => node.component === component);
  // Checkbox (off by default) and Sincronizar ao abrir (on by default).
  assert.deepEqual(nodes('Toggle').map((node) => node.props.label), ['Caixa de seleção na lista', 'Sincronizar ao abrir', 'Enviar conclusões de recorrentes']);
  assert.deepEqual(nodes('Toggle').map((node) => node.props.value), [false, true, false]);
  assert.deepEqual(nodes('Select').map((node) => node.props.value), ['padrao', 'medio', 'normal', 'inicio']);
  nodes('Toggle')[0].props.onChange(true);
  nodes('Select')[3].props.onChange('ultima');
  nodes('Select')[0].props.onChange('nao-existe');
  assert.equal(state.settings.get('pulso.prefs.checkbox'), 'true');
  assert.equal(state.settings.get('pulso.prefs.start'), 'ultima');
  assert.equal(state.settings.has('pulso.prefs.theme'), false);
  assert.deepEqual(nodes('Select').map((node) => node.props.value), ['padrao', 'medio', 'normal', 'ultima']);
  assert.equal(state.settings.has('pulso.token'), false);
  // A v0.2 "resume" value is still shown as the last view.
  state.settings.delete('pulso.prefs.start'); state.settings.set('pulso.prefs.resume', 'true');
  assert.equal(nodes('Select')[3].props.value, 'ultima');
  state.settings.delete('pulso.prefs.resume'); state.settings.set('pulso.prefs.start', 'ultima');
});

test('QA Zepp host mock: v0.2 pages — filters, priority, parent guard, list checkbox with confirmation, resume', async () => {
  state.files.clear(); state.routes.length = 0; state.app.onCreate();
  state.settings.set('pulso.token', 'SIMULATED_PHONE_ONLY');
  const remote = [
    { id: 'a', content: 'Pai', project_id: 'p', parent_id: null, labels: ['casa'], priority: 4, updated_at: 'r', due: null },
    { id: 'b', content: 'Filha', project_id: 'p', parent_id: 'a', labels: ['casa'], priority: 1, updated_at: 'r', due: null },
    { id: 'c', content: 'Outra', project_id: 'q', parent_id: null, labels: [], priority: 2, updated_at: 'r', due: null }];
  state.side.fetch = async (options) => {
    const path = new URL(options.url).pathname;
    const body = path.endsWith('/user') ? { sub: 'a' } : path.endsWith('/projects') ? { results: [{ id: 'p', name: 'Casa' }, { id: 'q', name: 'Rua' }], next_cursor: null }
      : { results: remote, next_cursor: null };
    return { status: 200, headers: {}, body: JSON.stringify(body) };
  };
  state.side.onInit();
  const request = (message) => new Promise((resolve, reject) => state.side.onRequest(message, (error, result) => error ? reject(error) : resolve(result)));
  const { synchronizeDevice } = await import('../../shared/adapters/device-sync.js');
  const store = state.app.globalData.store;
  await synchronizeDevice(store, request);
  assert.deepEqual(legacyPrefs(store.preferences()), { checkboxInList: true, resumeLastView: true });
  const [tasks, detail] = state.pages;
  tasks.onInit(); tasks.build();
  assert.ok(findButton('Atrasadas') && findButton('Hoje') && findButton('Próximas') && findButton('Sem data'));
  assert.ok(shown('Cache offline: 3 tarefas.') && shown('Sem pendências'));
  findButton('Por etiqueta').props.click_func();
  assert.ok(findButton('@casa (2)'));
  findButton('@casa (2)').props.click_func();
  assert.ok(findButton('P1') && findButton('P4') && findButton('[1] Pai') && findButton('> Filha'));
  assert.notEqual(findButton('P1').props.normal_color, findButton('P4').props.normal_color);
  // Parent with a pending child cannot be completed, even from the checkbox.
  findButton('[!]').props.click_func();
  assert.ok(shown('Conclua as 1 subtarefas primeiro.'));
  assert.equal(store.pendingOperations().length, 0);
  // The child asks for confirmation; cancelling stores nothing.
  findButton('[ ]').props.click_func();
  assert.ok(findButton('Confirmar conclusão'));
  assert.equal(store.pendingOperations().length, 0);
  findButton('Cancelar').props.click_func();
  assert.equal(store.pendingOperations().length, 0);
  findButton('[ ]').props.click_func();
  findButton('Confirmar conclusão').props.click_func();
  assert.equal(store.pendingOperations().length, 1);
  assert.equal(store.history()[0].taskId, 'b');
  assert.ok(shown('Conclusão salva no relógio'));
  assert.ok(shown('Pendências: 1 a enviar.'));
  // Last view is resumed from device-local storage.
  tasks.onInit(); tasks.build();
  assert.ok(shown('@casa') && findButton('Pai'));
  assert.equal(findButton('Por etiqueta'), undefined);
  // Detail: priority text, labels, project and the parent guard follow the completed child.
  detail.onInit({ id: 'c' }); detail.build();
  assert.ok(shown('Prioridade P3 • Média') && shown('Projeto: Rua') && shown('Sem etiquetas'));
  assert.ok(findButton('Concluir'));
  // Empty filters are explained and offer a way out.
  tasks.go({ mode: 'label', label: 'inexistente' });
  assert.ok(shown('Nenhuma tarefa ativa com a etiqueta @inexistente') && findButton('Limpar filtro'));
  findButton('Limpar filtro').props.click_func();
  assert.ok(findButton('Por projeto'));
  // Without the preference there is no checkbox.
  store.setPreferences({ checkboxInList: false, resumeLastView: false });
  state.widgets.length = 0; // the host mock keeps widgets of every page; look at the list page only
  tasks.go({ mode: 'project', projectId: 'q', filterName: 'Rua' });
  assert.equal(findButton('[ ]'), undefined);
  assert.ok(findButton('Outra'));
  tasks.onInit(); tasks.build();
  assert.ok(findButton('Por projeto'));
});

test('QA Zepp host mock: v0.4 appearance — counts on home, Today as start view, compact list, theme and large text', async () => {
  state.files.clear(); state.widgets.length = 0; state.app.onCreate();
  const store = state.app.globalData.store;
  const tasks = Array.from({ length: 7 }, (_, i) => ({ id: `t${i}`, title: `Hoje ${i}`, projectId: 'p', priority: 1, due: { date: '2026-10-20' }, revision: 'r' }))
    .concat([{ id: 'late', title: 'Atrasada', projectId: 'p', priority: 1, due: { date: '2026-10-19' }, revision: 'r' }]);
  store.beginGeneration({ id: 'g4', accountId: 'a', blockCount: 1, count: tasks.length });
  store.stageBlock('g4', 0, tasks); store.activateGeneration('g4');
  const [page] = state.pages;
  page.onInit(); page.build();
  assert.ok(findButton('Hoje (7)') && findButton('Atrasadas (1)') && findButton('Próximas (0)'));
  const normalPanel = findButton('Hoje (7)').props.normal_color;
  store.setPreferences({ startView: 'hoje', density: 'compacta', theme: 'grafite', fontSize: 'grande' });
  state.widgets.length = 0; page.onInit(); page.build();
  // Starts directly in Today, five rows per page, 7 tasks → 2 pages.
  assert.ok(shown('7 tarefas • 1/2'));
  assert.equal(state.widgets.filter((item) => item.type === 'BUTTON' && /^Hoje \d$/.test(item.props.text)).length, 5);
  const row = findButton('Hoje 0');
  assert.ok(row.props.h >= 44 && row.props.text_size > 20, 'large text grows text and keeps rows at least compact height');
  assert.notEqual(row.props.normal_color, normalPanel);
  store.setPreferences({ startView: 'inicio', density: 'normal', theme: 'padrao', fontSize: 'medio' });
  state.widgets.length = 0; page.onInit(); page.build();
  assert.equal(findButton('Hoje (7)').props.normal_color, normalPanel);
  assert.equal(findButton('Hoje (7)').props.text_size, 23);
});

test('QA Zepp host mock: v0.5 reschedule from the detail page, shown at once and listed in Pendências', () => {
  state.files.clear(); state.widgets.length = 0; state.app.onCreate();
  const store = state.app.globalData.store;
  const tasks = [{ id: 'm', title: 'Mover', projectId: 'p', priority: 1, due: { date: '2026-10-20' }, revision: 'r' },
    { id: 'rec', title: 'Recorrente', projectId: 'p', priority: 1, due: { date: '2026-10-20', is_recurring: true, string: 'toda segunda' }, revision: 'r' }];
  store.beginGeneration({ id: 'g5', accountId: 'a', blockCount: 1, count: 2 });
  store.stageBlock('g5', 0, tasks); store.activateGeneration('g5');
  const [, detail, pending] = state.pages;
  detail.onInit({ id: 'm' }); detail.build();
  findButton('Reagendar').props.click_func();
  // Local day in the host mock is 2026-10-20 (a Tuesday).
  assert.ok(findButton('Amanhã • 21/10') && findButton('Sábado • 24/10') && findButton('Próxima segunda • 26/10'));
  findButton('Amanhã • 21/10').props.click_func();
  assert.ok(shown('Reagendada para 21/10 no relógio'));
  assert.ok(shown('Vence: 21/10/2026') && shown('ainda não enviada ao Todoist'));
  assert.equal(store.pendingOperations()[0].command.type, 'item_update');
  state.widgets.length = 0;
  pending.onInit(); pending.build();
  assert.ok(shown('Reagendar para 21/10 • A enviar'));
  state.widgets.length = 0;
  detail.onInit({ id: 'rec' }); detail.build();
  assert.equal(findButton('Reagendar'), undefined);
  assert.ok(shown('reagende no app do Todoist'));
});

test('QA Zepp host mock: v0.6 quick task from a template, marked as local and not completable before sync', () => {
  state.files.clear(); state.widgets.length = 0; state.app.onCreate();
  const store = state.app.globalData.store;
  store.beginGeneration({ id: 'g6', accountId: 'a', blockCount: 1, count: 1 });
  store.stageBlock('g6', 0, [{ id: 'x', title: 'Existente', projectId: 'p', priority: 1, due: null, revision: 'r' }]); store.activateGeneration('g6');
  const [page, detail] = state.pages;
  page.onInit(); page.build();
  findButton('+ Nova tarefa').props.click_func();
  assert.ok(shown('Nenhum modelo ainda'));
  findButton('Cancelar').props.click_func();
  store.setPreferences({ templates: ['Comprar pão'], checkboxInList: true });
  state.widgets.length = 0; page.onInit(); page.build();
  findButton('+ Nova tarefa').props.click_func();
  findButton('Comprar pão').props.click_func();
  findButton('Hoje • 20/10').props.click_func();
  assert.ok(shown('Tarefa criada no relógio'));
  assert.ok(findButton('Hoje (1)'));
  findButton('Hoje').props.click_func();
  assert.ok(findButton('+ Comprar pão'));
  findButton('[!]').props.click_func();
  assert.ok(shown('sincronize antes de concluir'));
  const local = store.listTasks({}).tasks.find((task) => task.local);
  state.widgets.length = 0; detail.onInit({ id: local.id }); detail.build();
  assert.ok(shown('Criada no relógio') && shown('Entrada (a enviar)'));
  assert.equal(findButton('Concluir'), undefined);
  assert.equal(findButton('Reagendar'), undefined);
  store.setPreferences({ checkboxInList: false });
});

test('QA Zepp host mock: v0.7 sync on open runs once per launch when the cache is old, and About shows numbers only', async () => {
  state.files.clear(); state.widgets.length = 0; state.app.onCreate();
  const store = state.app.globalData.store;
  store.beginGeneration({ id: 'g7', accountId: 'a', blockCount: 1, count: 1, syncedAt: '2026-10-20T00:00:00.000Z' });
  store.stageBlock('g7', 0, [{ id: 'x', title: 'Título privado', projectId: 'p', priority: 1, due: null, revision: 'r' }]); store.activateGeneration('g7');
  const [page] = state.pages;
  const calls = [];
  page.request = (message) => { calls.push(message.method); return Promise.resolve({ error: 'NETWORK' }); };
  state.app.globalData.autoSyncTried = false;
  page.onInit(); page.build();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(calls, ['pulso.identify']);
  assert.ok(shown('Sincronização ao abrir não concluída. Usando o cache offline.'));
  page.onInit(); page.build();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(calls.length, 1, 'only once per launch');
  store.setPreferences({ autoSync: false });
  state.app.globalData.autoSyncTried = false;
  page.onInit(); page.build();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(calls.length, 1, 'off in Settings means no attempt');
  store.setPreferences({ autoSync: true });
  delete page.request;
  findButton('Sobre e diagnóstico').props.click_func();
  assert.equal(state.routes.at(-1).url, 'page/about/index');
  const about = state.pages[4];
  state.widgets.length = 0; about.onInit(); about.build();
  assert.ok(shown('Cache: 1 tarefas') && shown('Protocolo relógio ↔ celular: 2'));
  assert.equal(shown('Título privado'), false);
});

test('QA Zepp host mock: detail of a parent shows children and blocks completion', async () => {
  state.files.clear(); state.widgets.length = 0; state.app.onCreate();
  const store = state.app.globalData.store;
  store.beginGeneration({ id: 'h2', accountId: 'a', blockCount: 1, count: 2 });
  store.stageBlock('h2', 0, [{ id: 'a', content: 'Pai', project_id: 'p', priority: 4, labels: ['casa', 'rapido'] }, { id: 'b', content: 'Filha', parent_id: 'a' }]);
  store.activateGeneration('h2');
  const detail = state.pages[1];
  detail.onInit({ id: 'a' }); detail.build();
  assert.ok(shown('Prioridade P1 • Urgente') && shown('Etiquetas: @casa @rapido') && shown('Tarefa pai com 1 subtarefa(s) pendente(s)'));
  assert.equal(findButton('Concluir'), undefined);
  assert.ok(findButton('P4 Filha'));
  detail.onInit({ id: 'b' }); detail.build();
  assert.ok(findButton('Subtarefa de: Pai'));
});

test('QA Zepp host mock: unreadable queue UI never says "Sem pendências"; unrecoverable cache is not shown as recovered', () => {
  state.files.clear(); state.widgets.length = 0; state.app.onCreate();
  const seed = state.app.globalData.store;
  seed.beginGeneration({ id: 'q1', accountId: 'a', blockCount: 1, count: 1 });
  seed.stageBlock('q1', 0, [{ id: 'a', content: 'Pai', project_id: 'p', priority: 1, labels: [] }]);
  seed.activateGeneration('q1');
  state.files.set('queue-a.json', 'CORRUPTED_A'); state.files.set('queue-b.json', 'CORRUPTED_B');
  state.app.onCreate();
  assert.equal(state.app.globalData.store.metadata().readOnly, true);
  state.widgets.length = 0;
  const tasks = state.pages[0]; tasks.onInit(); tasks.build();
  assert.ok(!shown('Sem pendências') && shown('Pendências desconhecidas') && shown('desatualizado'));
  // Home and pending screens show the unknown state, never a false zero.
  assert.ok(findButton('Pendências (?)') && !findButton('Pendências (0)') && !shown('Pendências (0)'));
  state.widgets.length = 0;
  const pendingPage = state.pages[2]; pendingPage.onInit(); pendingPage.build();
  assert.ok(shown('Fila ilegível') && shown('desconhecida') && shown('preservados sem alteração'));
  assert.ok(!shown('0 registros preservados') && !shown('Nenhuma pendência') && !shown('(0)'));
  // Both cache manifests damaged: explicit unrecoverable state, never "recuperado".
  state.files.clear(); state.widgets.length = 0; state.app.onCreate();
  const fresh = state.app.globalData.store;
  fresh.beginGeneration({ id: 'c1', accountId: 'a', blockCount: 1, count: 1 });
  fresh.stageBlock('c1', 0, [{ id: 'a', content: 'Pai', project_id: 'p', priority: 1, labels: [] }]);
  fresh.activateGeneration('c1');
  state.files.set('tasks-a.json', 'CORRUPTED'); state.files.set('tasks-b.json', 'CORRUPTED');
  state.app.onCreate(); state.widgets.length = 0;
  state.pages[0].onInit(); state.pages[0].build();
  assert.ok(shown('sem cópia recuperável') && !shown('recuperado'));
});

test.after(() => {
  hooks.deregister();
  for (const name of ['App', 'getApp', 'Page', 'AppSideService', 'AppSettingsPage', 'View', 'Text', 'TextInput', 'Button', 'Toggle', 'Select']) delete globalThis[name];
});
