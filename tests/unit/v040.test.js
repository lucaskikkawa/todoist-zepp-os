import test from 'node:test';
import assert from 'node:assert/strict';
import { createDeviceStore } from '../../shared/domain/device-store.js';
import { PREFERENCE_DEFAULTS, preferencesFromSettings, sanitizePreferences } from '../../shared/domain/preferences.js';
import { createBridge } from '../../app-side/bridge.js';
import { OperationStore } from '../../app-side/operation-store.js';
import { PROTOCOL_VERSION } from '../../shared/protocol/constants.js';
import { checkedWrite } from '../../shared/storage/integrity.js';
import { MemoryFs, fixtureTask } from '../helpers/memory-fs.js';

function storage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key) };
}
function setup() {
  const fs = new MemoryFs();
  return { fs, store: createDeviceStore(fs, { now: () => new Date('2026-12-24T15:00:00.000Z'), uuid: (() => { let i = 0; return () => `u-${++i}`; })() }) };
}
function install(store, tasks, id = 'g1') {
  store.beginGeneration({ id, accountId: 'a', blockCount: Math.ceil(tasks.length / 20), count: tasks.length });
  for (let i = 0; i < tasks.length; i += 20) store.stageBlock(id, i / 20, tasks.slice(i, i + 20));
  store.activateGeneration(id);
}

test('preference sanitizing keeps defaults for unknown values and maps the v0.2 resume flag', () => {
  assert.deepEqual(sanitizePreferences(undefined), PREFERENCE_DEFAULTS);
  assert.deepEqual(sanitizePreferences({ theme: 'neon', fontSize: 3, density: null, startView: 'x', checkboxInList: 'true' }), PREFERENCE_DEFAULTS);
  assert.equal(sanitizePreferences({ resumeLastView: true }).startView, 'ultima');
  assert.equal(sanitizePreferences({ resumeLastView: false }, { startView: 'ultima' }).startView, 'inicio');
  assert.equal(sanitizePreferences({ resumeLastView: false }, { startView: 'hoje' }).startView, 'hoje');
  // An explicit start view wins over the legacy flag.
  assert.equal(sanitizePreferences({ startView: 'hoje', resumeLastView: true }).startView, 'hoje');
  assert.deepEqual(sanitizePreferences({ theme: 'grafite', fontSize: 'grande', density: 'compacta', startView: 'hoje', checkboxInList: true }),
    { checkboxInList: true, theme: 'grafite', fontSize: 'grande', density: 'compacta', startView: 'hoje', templates: [], autoSync: true, sendRecurring: false });
});

test('phone settings become the manifest preferences, including v0.2 keys', () => {
  assert.deepEqual(preferencesFromSettings(storage()), { ...PREFERENCE_DEFAULTS, resumeLastView: false });
  assert.equal(preferencesFromSettings(storage({ 'pulso.prefs.resume': 'true' })).startView, 'ultima');
  const prefs = preferencesFromSettings(storage({ 'pulso.prefs.theme': 'contraste', 'pulso.prefs.fontSize': 'pequeno', 'pulso.prefs.density': 'compacta', 'pulso.prefs.start': 'hoje', 'pulso.prefs.checkbox': 'true', 'pulso.token': 'NEVER' }));
  assert.deepEqual(prefs, { checkboxInList: true, theme: 'contraste', fontSize: 'pequeno', density: 'compacta', startView: 'hoje', templates: [], autoSync: true, sendRecurring: false, resumeLastView: false });
  assert.doesNotMatch(JSON.stringify(prefs), /NEVER/);
});

test('bridge manifest carries the full preference set', async () => {
  const settings = storage({ 'pulso.prefs.theme': 'grafite', 'pulso.prefs.start': 'hoje' });
  const coordinator = { pullTasks: async () => ({ accountId: 'a', tasks: [], syncedAt: '2026-12-24T12:00:00Z' }) };
  const bridge = createBridge({ coordinator, store: new OperationStore(storage()), settings, now: () => 1 });
  const manifest = await bridge.handle({ method: 'pulso.snapshot', params: { protocol: PROTOCOL_VERSION, accountId: 'a' } });
  assert.equal(manifest.preferences.theme, 'grafite');
  assert.equal(manifest.preferences.startView, 'hoje');
  assert.equal(manifest.preferences.resumeLastView, false);
});

test('watch store keeps appearance across restarts, migrates a v0.2 prefs file and keeps the last view only for "ultima"', () => {
  const { fs, store } = setup();
  checkedWrite(fs, 'prefs.json', { version: 1, checkboxInList: true, resumeLastView: true, lastView: { mode: 'group', group: 'today', offset: 0 } });
  const migrated = createDeviceStore(fs);
  assert.deepEqual(migrated.preferences(), { ...PREFERENCE_DEFAULTS, checkboxInList: true, startView: 'ultima', resumeLastView: true });
  assert.equal(migrated.lastView().group, 'today');
  migrated.setPreferences({ theme: 'contraste', fontSize: 'grande', density: 'compacta', startView: 'hoje' });
  const again = createDeviceStore(fs);
  assert.deepEqual(again.preferences(), { checkboxInList: true, theme: 'contraste', fontSize: 'grande', density: 'compacta', startView: 'hoje', templates: [], autoSync: true, sendRecurring: false, resumeLastView: false });
  assert.equal(again.lastView(), null);
  assert.equal(again.saveLastView({ mode: 'labels', offset: 0 }), false);
  again.setPreferences({ startView: 'ultima' });
  assert.equal(again.saveLastView({ mode: 'labels', offset: 0 }), true);
  assert.equal(createDeviceStore(fs).lastView().mode, 'labels');
  assert.ok(store);
});

test('group counts use one pass, the local day and hide locally completed tasks', () => {
  const { store } = setup();
  install(store, [
    fixtureTask(1, { due: { date: '2026-12-23' } }), fixtureTask(2, { due: { date: '2026-12-24' } }),
    fixtureTask(3, { due: { date: '2026-12-24T23:30:00Z' } }), fixtureTask(4, { due: { date: '2027-01-02' } }), fixtureTask(5)]);
  // 23:30 UTC on the 24th is still the 24th in UTC-03.
  assert.deepEqual(store.groupCounts({ today: '2026-12-24', timezoneOffsetMinutes: 180 }), { overdue: 1, today: 2, upcoming: 1, no_date: 1 });
  store.completeTask('2', { completedAt: '2026-12-24T15:00:00.000Z', localDate: '2026-12-24', timezoneOffsetMinutes: 180 });
  assert.equal(store.groupCounts({ today: '2026-12-24', timezoneOffsetMinutes: 180 }).today, 1);
});
