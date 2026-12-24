import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { world } from '../helpers/world.js';

const ctx = { completedAt: '2026-12-24T15:00:00.000Z', localDate: '2026-12-24', timezoneOffsetMinutes: 180 };

test('1.0.0: app.json, package.json, lockfile and the watch footer carry the same version', () => {
  const app = JSON.parse(readFileSync(new URL('../../app.json', import.meta.url)));
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url)));
  const lock = JSON.parse(readFileSync(new URL('../../package-lock.json', import.meta.url)));
  const ui = readFileSync(new URL('../../page/ui.js', import.meta.url), 'utf8');
  assert.deepEqual(app.app.version, { code: 100, name: '1.0.0' });
  assert.equal(pkg.version, '1.0.0');
  assert.equal(lock.version, '1.0.0');
  assert.match(ui, /APP_VERSION = '1\.0\.0'/);
  assert.ok(app.targets.bip6.module.page.pages.includes('page/about/index'));
});

test('1.0.0: a recurring close whose task vanished after sending goes to review instead of retrying forever', async () => {
  const w = world([{ id: '1', content: 'Recorrente', due: { date: '2026-12-24', is_recurring: true, string: 'toda quinta' } }]);
  w.settings.setItem('pulso.prefs.sendRecurring', 'true');
  await w.sync();
  w.store.completeTask('1', ctx);
  w.server.loseNextResponse = true;
  await assert.rejects(w.sync());
  w.server.active.delete('1');
  w.clock.now += 6000;
  await w.sync();
  const [op] = w.store.pendingOperations();
  assert.deepEqual([op.state, op.result.code], ['conflict', 'REMOTE_MISSING']);
  assert.equal(w.server.closes.length, 1);
});
