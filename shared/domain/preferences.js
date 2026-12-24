// One schema for watch preferences, shared by the Settings App, the Side Service and the watch store.
// Unknown or invalid values always fall back to the default, never to a guess.
export const PREFERENCE_OPTIONS = {
  theme: [['padrao', 'Padrão (azul-escuro)'], ['grafite', 'Grafite'], ['contraste', 'Alto contraste']],
  fontSize: [['pequeno', 'Pequeno'], ['medio', 'Médio'], ['grande', 'Grande']],
  density: [['normal', 'Normal (4 por página)'], ['compacta', 'Compacta (5 por página)']],
  startView: [['inicio', 'Início'], ['hoje', 'Hoje'], ['ultima', 'Última visualização']]
};
export const PREFERENCE_DEFAULTS = { checkboxInList: false, theme: 'padrao', fontSize: 'medio', density: 'normal', startView: 'inicio', templates: [], autoSync: true, sendRecurring: false };
export const TEMPLATE_LIMIT = 8;
export const TEMPLATE_MAX_LENGTH = 60;
// Settings Storage keys used by the Settings App and read by the Side Service.
export const PREFERENCE_KEYS = { checkboxInList: 'pulso.prefs.checkbox', theme: 'pulso.prefs.theme', fontSize: 'pulso.prefs.fontSize', density: 'pulso.prefs.density', startView: 'pulso.prefs.start', templates: 'pulso.templates', autoSync: 'pulso.prefs.autoSync', sendRecurring: 'pulso.prefs.sendRecurring' };

export function validChoice(name, value) { return PREFERENCE_OPTIONS[name].some(([id]) => id === value); }

/** Quick-task templates: trimmed, single-line, deduplicated, at most 8 of up to 60 characters. */
export function sanitizeTemplates(value) {
  if (!Array.isArray(value)) return null;
  const seen = [];
  value.forEach((item) => {
    if (typeof item !== 'string') return;
    const text = item.replace(/\s+/g, ' ').trim().slice(0, TEMPLATE_MAX_LENGTH);
    if (text && !seen.includes(text) && seen.length < TEMPLATE_LIMIT) seen.push(text);
  });
  return seen;
}

/** Merge `input` over `current`: only strictly valid values replace the current ones. */
export function sanitizePreferences(input, current = PREFERENCE_DEFAULTS) {
  const base = { ...PREFERENCE_DEFAULTS, ...current };
  base.templates = sanitizeTemplates(base.templates) || [];
  const next = { ...base };
  if (!input || typeof input !== 'object') return next;
  const templates = sanitizeTemplates(input.templates);
  if (templates) next.templates = templates;
  if (typeof input.checkboxInList === 'boolean') next.checkboxInList = input.checkboxInList;
  if (typeof input.autoSync === 'boolean') next.autoSync = input.autoSync;
  if (typeof input.sendRecurring === 'boolean') next.sendRecurring = input.sendRecurring;
  ['theme', 'fontSize', 'density', 'startView'].forEach((name) => { if (validChoice(name, input[name])) next[name] = input[name]; });
  // v0.2 sent only resumeLastView; it maps to the start view when no explicit start view is given.
  if (!validChoice('startView', input.startView) && typeof input.resumeLastView === 'boolean') {
    next.startView = input.resumeLastView ? 'ultima' : (base.startView === 'ultima' ? 'inicio' : base.startView);
  }
  return next;
}

/** Phone side: read Settings Storage into the manifest field; v0.2 keys stay understood. */
export function preferencesFromSettings(settings) {
  const raw = {};
  raw.checkboxInList = settings.getItem(PREFERENCE_KEYS.checkboxInList) === 'true';
  // On by default: only an explicit 'false' turns it off.
  raw.autoSync = settings.getItem(PREFERENCE_KEYS.autoSync) !== 'false';
  // Off by default: only an explicit 'true' turns it on.
  raw.sendRecurring = settings.getItem(PREFERENCE_KEYS.sendRecurring) === 'true';
  ['theme', 'fontSize', 'density', 'startView'].forEach((name) => { const value = settings.getItem(PREFERENCE_KEYS[name]); if (value !== null && value !== undefined) raw[name] = value; });
  if (raw.startView === undefined && settings.getItem('pulso.prefs.resume') === 'true') raw.startView = 'ultima';
  try { raw.templates = JSON.parse(settings.getItem(PREFERENCE_KEYS.templates) || '[]'); } catch { raw.templates = []; }
  const prefs = sanitizePreferences(raw);
  return { ...prefs, resumeLastView: prefs.startView === 'ultima' };
}
