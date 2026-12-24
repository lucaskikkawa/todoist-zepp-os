// In-memory Todoist API v1 double for end-to-end tests: /user, /projects, /tasks, /tasks/{id}, /tasks/{id}/close and /sync.
// It mimics documented behaviour only (UUID deduplication, temp_id_mapping, updated_at changes); it is not the real service.
export function fakeTodoist(tasks = [], { accountId = 'account-a' } = {}) {
  const active = new Map(tasks.map((task) => [task.id, { updated_at: 'r0', labels: [], priority: 1, parent_id: null, project_id: 'p1', due: null, ...task }]));
  const applied = new Map();
  let revision = 0; let nextId = 1000;
  const state = { active, applied, commands: [], closes: [], requests: [], accountId, offline: false, loseNextResponse: false, rejectTypes: new Set() };
  const reply = (body, status = 200) => ({ status, headers: {}, json: async () => body });
  const touch = (task) => { task.updated_at = `r${++revision}`; };
  state.fetch = async (url, options = {}) => {
    if (state.offline) throw new Error('offline');
    const { pathname } = new URL(url);
    state.requests.push({ method: options.method || 'GET', path: pathname });
    if (pathname.endsWith('/user')) return reply({ sub: state.accountId });
    if (pathname.endsWith('/projects')) return reply({ results: [{ id: 'p1', name: 'Entrada' }], next_cursor: null });
    if (pathname.endsWith('/tasks')) return reply({ results: Array.from(active.values()), next_cursor: null });
    const close = /\/tasks\/([^/]+)\/close$/.exec(pathname);
    if (close) {
      const task = active.get(decodeURIComponent(close[1]));
      if (!task) return reply({}, 404);
      state.closes.push({ id: task.id, requestId: options.headers && options.headers['X-Request-Id'] });
      if (task.due && task.due.is_recurring) { const d = new Date(`${task.due.date.slice(0, 10)}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); task.due = { ...task.due, date: d.toISOString().slice(0, 10) }; touch(task); }
      else active.delete(task.id);
      if (state.loseNextResponse) { state.loseNextResponse = false; throw new Error('lost'); }
      return reply(null, 204);
    }
    if (pathname.endsWith('/sync')) {
      const [command] = JSON.parse(new URLSearchParams(options.body).get('commands'));
      state.commands.push(command);
      let mapping = {};
      if (state.rejectTypes.has(command.type)) return reply({ sync_status: { [command.uuid]: { error_code: 20, error: 'rejected' } } });
      if (!applied.has(command.uuid)) {
        if (command.type === 'item_complete') active.delete(command.args.id);
        if (command.type === 'item_update') { const task = active.get(command.args.id); if (task) { task.due = { date: command.args.due.date, string: 'texto do servidor', lang: 'pt', is_recurring: false, timezone: null }; touch(task); } }
        if (command.type === 'item_add') {
          const id = String(nextId++);
          active.set(id, { id, content: command.args.content, project_id: command.args.project_id || 'p1', parent_id: null, labels: [], priority: 1, updated_at: `r${++revision}`,
            due: command.args.due ? { date: command.args.due.date, string: 'texto', lang: 'pt', is_recurring: false, timezone: null } : null });
          mapping = { [command.temp_id]: id };
        }
        applied.set(command.uuid, mapping);
      } else mapping = applied.get(command.uuid);
      if (state.loseNextResponse) { state.loseNextResponse = false; throw new Error('lost'); }
      return reply({ sync_status: { [command.uuid]: 'ok' }, temp_id_mapping: mapping });
    }
    const id = decodeURIComponent(pathname.split('/').at(-1));
    return active.has(id) ? reply(active.get(id)) : reply({}, 404);
  };
  return state;
}
