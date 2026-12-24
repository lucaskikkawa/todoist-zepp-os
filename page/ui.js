import { createWidget, deleteWidget, widget, align, text_style, getTextLayout } from '@zos/ui';
import { back } from '@zos/router';
import { priorityInfo } from '../shared/domain/tasks.js';
import { shortDate } from '../shared/domain/schedule.js';
export { shortDate };
export const APP_VERSION = '1.0.0';
// Themes change panels, accent and text; the background stays the system black of the watch.
const THEMES = {
  padrao: { panel: 0x1c2935, press: 0x355144, green: 0x59e0a4, ink: 0xf3f6f8, muted: 0xadb9c5, orange: 0xffc36b },
  grafite: { panel: 0x2b3036, press: 0x4a525a, green: 0x7cc4ff, ink: 0xf1f1f1, muted: 0xb5bcc4, orange: 0xffc36b },
  contraste: { panel: 0x262626, press: 0x4d4d4d, green: 0xffe066, ink: 0xffffff, muted: 0xe6e6e6, orange: 0xffb74d }
};
const SCALES = { pequeno: 0.9, medio: 1, grande: 1.15 };
// Mutable on purpose: pages read colors.* while drawing, after applyAppearance().
export const colors = { bg: 0x0b1117, ...THEMES.padrao };
let scale = 1;
let density = 'normal';
export function applyAppearance(prefs = {}) {
  Object.assign(colors, THEMES[prefs.theme] || THEMES.padrao);
  scale = SCALES[prefs.fontSize] || 1;
  density = prefs.density === 'compacta' ? 'compacta' : 'normal';
}
export function size(value) { return Math.round(value * scale); }
// Rows per list page and row height; compact trades height for one more row.
export function listLayout() { return density === 'compacta' ? { page: 5, rowH: 44 } : { page: 4, rowH: 52 }; }
export function appData() { return getApp()._options.globalData; }
export function clear(page) { (page.widgets || []).forEach((item) => deleteWidget(item)); page.widgets = []; }
function add(page, type, props) { const item = createWidget(type, props); page.widgets.push(item); return item; }
export function text(page, value, y, options = {}) {
  const opts = { x: 28, w: 334, text_size: 24, color: colors.ink, align_h: align.LEFT, align_v: align.CENTER_V, text_style: text_style.WRAP, ...options };
  opts.text_size = size(opts.text_size);
  const h = opts.h || Math.max(36, getTextLayout(String(value), { text_size: opts.text_size, text_width: opts.w, wrapped: 1 }).height + 12);
  add(page, widget.TEXT, { ...opts, y, h, text: String(value) });
  return y + h;
}
export function button(page, label, y, click, options = {}) {
  const props = { x: 28, y, w: 334, h: 52, radius: 14, text_size: 23, color: colors.ink,
    normal_color: colors.panel, press_color: colors.press, text: label, click_func: click, ...options };
  // Larger text needs taller buttons; smaller text keeps the layout's height.
  props.h = Math.max(props.h, Math.round(props.h * scale));
  props.text_size = size(props.text_size);
  add(page, widget.BUTTON, props);
  return y + props.h + 10;
}
// titleOptions narrows the title when a page places controls on the right of the title row.
export function header(page, title, subtitle = '', titleOptions = {}) {
  clear(page);
  text(page, title, 30, { text_size: 30, color: colors.green, h: 44, ...titleOptions });
  return subtitle ? text(page, subtitle, 78, { text_size: 20, color: colors.muted }) + 12 : 92;
}
export function footer(page, y) { text(page, `Pulso • ${APP_VERSION}`, y + 8, { text_size: 18, color: colors.muted, h: 42 }); }
export function storageReady(page) {
  const data = appData();
  if (data.store) {
    try { applyAppearance(data.store.preferences()); } catch { applyAppearance(); }
    return data.store;
  }
  applyAppearance();
  let y = header(page, 'Dados protegidos');
  // Never a dead end: the user can always leave without touching stored files.
  y = text(page, 'Não foi possível ler os dados. Nada foi apagado. Feche e reabra o Pulso. Não reinstale: isso apaga os dados.', y, { text_size: 22 }) + 12;
  y = button(page, 'Fechar', y, () => back());
  footer(page, y);
  return null;
}
const messages = {
  UUID_COLLISION: 'Não foi possível criar um identificador seguro. Nenhuma conclusão nova foi salva. Reabra o aplicativo.',
  READ_ONLY_CACHE: 'Somente consulta. Preserve os arquivos para recuperar a fila.',
  ACCOUNT_MISMATCH: 'Conta diferente. Os dados e as pendências da conta anterior foram preservados.',
  AUTH: 'Token inválido. Corrija nas configurações do Zepp.',
  RATE_LIMIT: 'Limite temporário da API. Aguarde antes de sincronizar.',
  SIDE_STORE_CORRUPT: 'Registro do celular indisponível. Seus dados locais estão preservados.',
  AUTH_REQUIRED: 'Configure o token nas configurações do Pulso no Zepp.',
  AUTH_INVALID: 'Token inválido. Corrija nas configurações do Zepp.',
  UNAUTHORIZED: 'Token inválido. Corrija nas configurações do Zepp.',
  HAS_ACTIVE_SUBTASKS: 'Conclua as subtarefas primeiro.',
  STORAGE_WRITE_FAILED: 'Falha ao salvar. Confira o histórico antes de tentar novamente.',
  QUEUE_CORRUPT: 'Fila danificada. Preserve os arquivos; nenhuma pendência foi apagada.',
  CACHE_CORRUPT: 'Cache danificado. Tente sincronizar novamente.',
  RATE_LIMITED: 'Limite temporário da API. Aguarde antes de sincronizar.',
  TOKEN_MISSING: 'Configure o token nas configurações do Pulso no Zepp.',
  TASK_NOT_FOUND: 'Tarefa não está mais no cache. Sincronize para atualizar.',
  SYNC_BUSY: 'O celular já está sincronizando. Aguarde e tente de novo.',
  SNAPSHOT_EXPIRED: 'Sincronização interrompida. Tente de novo.',
  PROTOCOL_MISMATCH: 'Versões diferentes no relógio e no celular. Atualize o Pulso.',
  RESCHEDULE_RECURRING: 'Tarefa recorrente: reagende no app do Todoist para não perder a regra.',
  RESCHEDULE_FIXED_TIME: 'Horário com fuso fixo: reagende no app do Todoist para não mudar a hora.',
  RESCHEDULE_UNKNOWN_DATE: 'Formato de data desconhecido: reagende no app do Todoist.',
  LOCAL_TASK_NOT_SYNCED: 'Tarefa criada no relógio: sincronize antes de alterar.',
  INVALID_DATE: 'Data inválida. Nada foi alterado.',
  INVALID_CONTENT: 'Título vazio ou longo demais. Nada foi criado.',
  ACCOUNT_UNBOUND: 'Sincronize uma vez antes de criar ou alterar tarefas.'
};
const offlineMessage = 'Sem conexão com o Zepp ou a internet. Os dados locais continuam disponíveis. Tente sincronizar depois.';
const genericMessage = 'Erro inesperado. Tente de novo. Os dados locais continuam salvos.';
const networkCodes = ['NETWORK', 'TEMPORARY'];
const networkText = /timeout|timed out|network|disconnect|bluetooth|\bble\b/i;
export function errorMessage(error) {
  const code = error && (error.code || error.message);
  if (messages[code]) return messages[code];
  if (networkCodes.includes(code) || networkText.test(String(code || ''))) return offlineMessage;
  // Any Error without a known network cause is a fault; it must not look like a lost connection.
  if (error instanceof Error) return genericMessage;
  // Transport rejections that are not Error objects carry no protocol code.
  if (error && !/^[A-Z_]+$/.test(String(code || ''))) return offlineMessage;
  return genericMessage;
}
const pad = (value) => String(value).padStart(2, '0');
// offsetMinutes follows Date#getTimezoneOffset (UTC-03 is 180), as in watchContext().
export function localStamp(iso, offsetMinutes = 0) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms - offsetMinutes * 60000);
  return { date: `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`, time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` };
}
export function formatDue(due, offsetMinutes = 0) {
  const parts = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(due.datetime || due.date || '');
  let value = due.datetime || due.date || '';
  if (parts && parts[4] && /(?:Z|[+-]\d{2}:?\d{2})$/.test(due.datetime)) {
    const stamp = localStamp(due.datetime, offsetMinutes);
    if (stamp) value = `${stamp.date} às ${stamp.time}`;
  } else if (parts) value = `${parts[3]}/${parts[2]}/${parts[1]}${parts[4] ? ` às ${parts[4]}:${parts[5]}` : ''}`;
  // The natural-language string is only a fallback; recurrence text is shown by the detail page.
  return parts ? value : due.string || value;
}
export function priorityLabel(priority) { return priorityInfo(priority).label; }
export { priorityInfo };
export const toneColors = { ok: colors.muted, warn: colors.orange, error: 0xff8a80 };
// The completion is read back from the persisted journal before success is reported.
export function completeWithReadback(store, taskId, context) {
  try {
    const event = store.completeTask(taskId, context);
    const saved = store.history({ offset: 0, limit: 200 }).some((item) => item.id === event.id);
    return saved ? { ok: true } : { ok: false, message: 'Conclusão não confirmada. Confira o Histórico local antes de tentar de novo.' };
  } catch (error) { return { ok: false, message: errorMessage(error) }; }
}
/** What a queued operation does, without task titles. */
export function operationLabel(op) {
  if (op.kind === 'reschedule' && op.localDue) return `Reagendar para ${shortDate(op.localDue.date)}`;
  if (op.kind === 'create') return 'Criar tarefa';
  if (op.kind === 'close_recurring') return 'Concluir recorrente';
  return op.state === 'blocked_recurring' ? 'Concluir (recorrente)' : 'Concluir';
}
export function short(value, max = 30) { return String(value || '').length > max ? `${String(value).slice(0, max - 1)}…` : String(value || ''); }
export const states = { pending: 'A enviar', retry: 'Tentar depois', conflict: 'Conflito — veja o Zepp', blocked_recurring: 'Recorrência: só no relógio', confirmed: 'Confirmada no Todoist', resolved: 'Resolvida no Zepp', unknown: 'Não confirmada' };
