// Full stack with no hardware: watch store ↔ synchronizeDevice ↔ bridge ↔ coordinator ↔ TodoistClient ↔ fake API v1.
import { createDeviceStore } from '../../shared/domain/device-store.js';
import { TodoistClient } from '../../app-side/todoist-client.js';
import { OperationStore } from '../../app-side/operation-store.js';
import { SyncCoordinator } from '../../app-side/sync-coordinator.js';
import { createBridge } from '../../app-side/bridge.js';
import { synchronizeDevice } from '../../shared/adapters/device-sync.js';
import { MemoryFs } from './memory-fs.js';
import { fakeTodoist } from './fake-todoist.js';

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
