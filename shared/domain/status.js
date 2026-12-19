const OPEN_STATES = ['pending', 'retry', 'conflict', 'blocked_recurring'];

function stamp(iso, offsetMinutes) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms - offsetMinutes * 60000);
  const pad = (value) => String(value).padStart(2, '0');
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** Plain-language age of the cache; the cache is always available offline. */
export function cacheAge(lastSync, nowMs, offsetMinutes = 0) {
  const ms = Date.parse(lastSync);
  if (!Number.isFinite(ms)) return null;
  const minutes = Math.max(0, Math.floor((nowMs - ms) / 60000));
  const age = minutes < 1 ? 'agora' : minutes < 60 ? `há ${minutes} min` : minutes < 1440 ? `há ${Math.floor(minutes / 60)} h` : `há ${Math.floor(minutes / 1440)} d`;
  return `${stamp(lastSync, offsetMinutes)} (${age})`;
}

/**
 * One consistent description of cache, queue and last sync for every screen.
 * `tone` is 'ok', 'warn' or 'error'; lines never contain task titles.
 */
export function describeState({ meta, operations = [], nowMs = Date.now(), offsetMinutes = 0, error = null }) {
  const lines = []; let tone = 'ok';
  if (!meta.generation) lines.push('Cache vazio: sincronize uma vez para usar offline.');
  else lines.push(`Cache offline: ${meta.count} tarefas.`);
  const age = meta.lastSync ? cacheAge(meta.lastSync, nowMs, offsetMinutes) : null;
  if (meta.generation) lines.push(age ? `Última sincronização: ${age}` : 'Última sincronização desconhecida.');
  const queueUnknown = Boolean(meta.readOnly);
  const open = operations.filter((operation) => OPEN_STATES.includes(operation.state));
  if (queueUnknown) {
    lines.push('Pendências desconhecidas: a fila não pôde ser lida.');
    lines.push('Conclusões sobrepostas desconhecidas; o cache pode estar desatualizado.');
  } else if (open.length) {
    const count = (state) => open.filter((operation) => operation.state === state).length;
    const parts = [];
    if (count('pending')) parts.push(`${count('pending')} a enviar`);
    if (count('retry')) parts.push(`${count('retry')} para tentar de novo`);
    if (count('conflict')) parts.push(`${count('conflict')} em conflito`);
    if (count('blocked_recurring')) parts.push(`${count('blocked_recurring')} recorrente(s) só no relógio`);
    lines.push(`Pendências: ${parts.join(', ')}.`);
    if (count('conflict') || count('retry')) tone = 'warn';
  } else lines.push('Sem pendências.');
  if (queueUnknown) { lines.push('Somente consulta: não conclua nem confie na lista.'); tone = 'error'; }
  if (meta.recoveryWarning === 'CACHE_CORRUPT') { lines.push('Cache danificado sem cópia recuperável: sincronize novamente.'); tone = 'error'; }
  else if (meta.recoveryWarning) { lines.push('Cache recuperado de uma cópia anterior.'); if (tone === 'ok') tone = 'warn'; }
  if (meta.legacySchema) lines.push('Cache da versão anterior: sincronize para ver etiquetas.');
  if (error) { lines.push(error); tone = 'error'; }
  return { lines, tone };
}
