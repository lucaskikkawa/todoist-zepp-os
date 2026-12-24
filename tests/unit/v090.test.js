import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createDeviceStore } from '../../shared/domain/device-store.js';
import { checkedWrite } from '../../shared/storage/integrity.js';
import { world } from '../helpers/world.js';
import { MemoryFs, fixtureTask } from '../helpers/memory-fs.js';

const ctx = { completedAt: '2026-12-24T15:00:00.000Z', localDate: '2026-12-24', timezoneOffsetMinutes: 180 };

test('release candidate: v0.1 files (schema 1 cache, date_completed queue, v0.2 prefs) open and sync with 1.0', async () => {
  const w = world([{ id: '1', content: 'Antiga', due: { date: '2026-12-24' } }, { id: '2', content: 'Outra' }]);
  const legacyOp = { uuid: '00000000-0000-4000-8000-0000000000aa', taskId: '1', accountId: 'account-a', completionId: 'ev-1',
    command: { type: 'item_complete', uuid: '00000000-0000-4000-8000-0000000000aa', args: { id: '1', date_completed: '2026-12-20T10:00:00.000Z' } },
    baseTask: { id: '1', title: 'Antiga', projectId: 'p1', parentId: null, priority: 1, due: { date: '2026-12-24' }, revision: 'r0' }, state: 'pending' };
  const journal = { version: 1, sequence: 1, accountId: 'account-a', operations: [legacyOp],
    completions: [{ id: 'ev-1', taskId: '1', title: 'Antiga', accountId: 'account-a', completedAt: '2026-12-20T10:00:00.000Z', localDate: '2026-12-20', operationUuid: legacyOp.uuid, resolved: false, recurring: false, originalRevision: 'r0', originalDue: { date: '2026-12-24' } }] };
  checkedWrite(w.fs, 'queue-a.json', journal); checkedWrite(w.fs, 'queue-b.json', journal);
  checkedWrite(w.fs, 'tasks-g0-0.json', { version: 1, tasks: [{ id: '1', title: 'Antiga', projectId: 'p1', parentId: null, priority: 1, due: { date: '2026-12-24' }, revision: 'r0' }, { id: '2', title: 'Outra', projectId: 'p1', parentId: null, priority: 1, due: null, revision: 'r0' }] });
  checkedWrite(w.fs, 'tasks-a.json', { version: 1, id: 'g0', accountId: 'account-a', sequence: 1, count: 2, syncedAt: '2026-12-20T09:00:00.000Z', blocks: [{ name: 'tasks-g0-0.json', count: 2 }], observedAbsent: [] });
  checkedWrite(w.fs, 'prefs.json', { version: 1, checkboxInList: true, resumeLastView: true, lastView: { mode: 'labels', offset: 0 } });
  const store = w.restart();
  assert.equal(store.getTask('1'), null, 'the queued v0.1 completion still hides the task');
  assert.equal(store.preferences().startView, 'ultima');
  assert.equal(store.lastView().mode, 'labels');
  await w.sync();
  const sent = w.server.commands.find((command) => command.uuid === legacyOp.uuid);
  assert.deepEqual(sent.args, { id: '1', date_completed: '2026-12-20T10:00:00.000Z' }, 'immutable payload is replayed as queued');
  assert.equal(w.store.pendingOperations().length, 0);
  assert.equal(w.store.metadata().schemaVersion, 2);
  assert.deepEqual(w.store.listTasks({}).tasks.map((task) => task.title), ['Outra']);
});

test('release candidate: 5,000 tasks with 100 local edits stay fast for lists, counts and details', () => {
  const fs = new MemoryFs(); let n = 0;
  const store = createDeviceStore(fs, { now: () => new Date('2026-12-24T15:00:00.000Z'), uuid: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  const tasks = Array.from({ length: 5000 }, (_, i) => fixtureTask(i + 1, { due: i % 3 ? { date: '2026-12-24' } : null, labels: i % 7 ? [] : ['casa'] }));
  store.beginGeneration({ id: 'big', accountId: 'a', blockCount: 250, count: 5000 });
  for (let i = 0; i < 5000; i += 20) store.stageBlock('big', i / 20, tasks.slice(i, i + 20));
  store.activateGeneration('big');
  for (let i = 1; i <= 40; i += 1) store.rescheduleTask(String(i * 3 - 1), '2026-12-26', ctx);
  for (let i = 1; i <= 40; i += 1) store.completeTask(String(i * 5 + 1000), ctx);
  for (let i = 1; i <= 20; i += 1) store.createTask(`Nova ${i}`, { date: '2026-12-24' }, ctx);
  const started = performance.now();
  const counts = store.groupCounts({ today: '2026-12-24', timezoneOffsetMinutes: 180 });
  const page = store.listTasks({ group: 'today', offset: 0, limit: 5, today: '2026-12-24', timezoneOffsetMinutes: 180 });
  store.facets();
  store.getTask('2');
  const elapsed = performance.now() - started;
  assert.equal(counts.today + counts.upcoming + counts.no_date + counts.overdue, 5000 - 40 + 20);
  assert.equal(counts.upcoming, 40);
  assert.equal(page.tasks.length, 5);
  // Node on a server, not the watch: this only guards against accidental quadratic growth.
  assert.ok(elapsed < 3000, `took ${Math.round(elapsed)} ms`);
});
