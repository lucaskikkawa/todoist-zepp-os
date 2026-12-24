import test from 'node:test';
import assert from 'node:assert/strict';
import { createDeviceStore } from '../../shared/domain/device-store.js';
import { preferencesFromSettings } from '../../shared/domain/preferences.js';
import { OperationStore } from '../../app-side/operation-store.js';
import { SyncCoordinator } from '../../app-side/sync-coordinator.js';
import { MemoryFs, fixtureTask } from '../helpers/memory-fs.js';
import { world } from '../helpers/world.js';

function storage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key) };
}

test('auto sync is on unless explicitly turned off', () => {
  assert.equal(preferencesFromSettings(storage()).autoSync, true);
  assert.equal(preferencesFromSettings(storage({ 'pulso.prefs.autoSync': 'true' })).autoSync, true);
  assert.equal(preferencesFromSettings(storage({ 'pulso.prefs.autoSync': 'false' })).autoSync, false);
  const store = createDeviceStore(new MemoryFs());
  assert.equal(store.preferences().autoSync, true);
  store.setPreferences({ autoSync: 'no' });
  assert.equal(store.preferences().autoSync, true);
  store.setPreferences({ autoSync: false });
  assert.equal(store.preferences().autoSync, false);
});

function aged(clockIso) {
  const fs = new MemoryFs(); let n = 0; const clock = { iso: clockIso };
  const options = { now: () => new Date(clock.iso), uuid: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` };
  return { fs, clock, options, store: createDeviceStore(fs, options) };
}
function install(store, tasks, id) {
  store.beginGeneration({ id, accountId: 'a', blockCount: 1, count: tasks.length });
  store.stageBlock(id, 0, tasks); store.activateGeneration(id);
}

test('compaction removes only settled, reflected, old history and never anything open or recent', () => {
  const { store, clock } = aged('2026-10-01T12:00:00.000Z');
  install(store, Array.from({ length: 6 }, (_, i) => fixtureTask(i + 1)), 'g1');
  const events = [1, 2, 3, 4].map((id) => store.completeTask(String(id), { completedAt: '2026-10-01T12:00:00.000Z', localDate: '2026-10-01', timezoneOffsetMinutes: 180 }));
  // 1 and 2 confirmed, 3 in conflict, 4 still pending.
  store.applyResults([{ uuid: events[0].operationUuid, state: 'confirmed' }, { uuid: events[1].operationUuid, state: 'confirmed' }, { uuid: events[2].operationUuid, state: 'conflict' }]);
  clock.iso = '2026-12-24T12:00:00.000Z';
  // Confirmed but not yet reflected by a newer generation: kept.
  assert.equal(store.compact({ keepDays: 30, keepCount: 0 }), 0);
  install(store, [fixtureTask(3), fixtureTask(4), fixtureTask(5), fixtureTask(6)], 'g2');
  // keepCount protects the newest entries even when old.
  assert.equal(store.compact({ keepDays: 30, keepCount: 4 }), 0);
  assert.equal(store.compact({ keepDays: 30, keepCount: 0 }), 2);
  const left = store.history({ limit: 10 }).map((event) => [event.taskId, event.state]).sort();
  assert.deepEqual(left, [['3', 'conflict'], ['4', 'pending']]);
  assert.equal(store.pendingOperations().length, 2);
  // Evidence of absence is dropped for compacted completions on the next generation.
  install(store, [fixtureTask(3), fixtureTask(4), fixtureTask(5), fixtureTask(6)], 'g3');
  assert.deepEqual(store.manifest.observedAbsent, []);
  // A recent confirmed item survives keepDays.
  const recent = store.completeTask('5', { completedAt: '2026-12-24T12:00:00.000Z', localDate: '2026-12-24', timezoneOffsetMinutes: 180 });
  store.applyResults([{ uuid: recent.operationUuid, state: 'confirmed' }]);
  install(store, [fixtureTask(3), fixtureTask(4), fixtureTask(6)], 'g4');
  assert.equal(store.compact({ keepDays: 30, keepCount: 0 }), 0);
});

test('compaction runs after a verified sync and diagnostics expose numbers only', async () => {
  const w = world([{ id: '1', content: 'Segredo da tarefa' }]);
  await w.sync();
  const info = w.store.diagnostics();
  assert.equal(info.count, 1);
  assert.equal(info.accountId, undefined);
  assert.ok(info.approxKb >= 1);
  assert.doesNotMatch(JSON.stringify(info), /Segredo|account-a/);
  let called = 0;
  const original = w.store.compact.bind(w.store);
  w.store.compact = (...args) => { called += 1; return original(...args); };
  await w.sync();
  assert.equal(called, 1);
});

test('phone records: settled ones older than 90 days are pruned, legacy ones get a timestamp first', async () => {
  const side = new OperationStore(storage());
  const clock = { now: Date.parse('2026-12-24T12:00:00Z') };
  const coordinator = new SyncCoordinator({ client: {}, store: side, now: () => clock.now });
  const day = 86400000;
  side.put({ accountId: 'a', uuid: 'old-confirmed', result: { state: 'confirmed' }, updatedAt: clock.now - 100 * day });
  side.put({ accountId: 'a', uuid: 'old-retry', result: { state: 'retry' }, updatedAt: clock.now - 100 * day });
  side.put({ accountId: 'a', uuid: 'recent', result: { state: 'confirmed' }, updatedAt: clock.now - 5 * day });
  side.put({ accountId: 'a', uuid: 'legacy', result: { state: 'confirmed' } });
  assert.equal(coordinator.prune(), 1);
  assert.deepEqual(side.list().map((record) => record.uuid).sort(), ['legacy', 'old-retry', 'recent']);
  assert.ok(Number.isFinite(side.get('a', 'legacy').updatedAt));
  clock.now += 91 * day;
  assert.equal(coordinator.prune(), 2);
  assert.deepEqual(side.list().map((record) => record.uuid), ['old-retry']);
});
