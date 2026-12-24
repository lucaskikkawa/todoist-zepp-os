import { BasePage } from '@zeppos/zml/base-page';
import { back, push } from '@zos/router';
import { watchContext } from '../../shared/adapters/watch-clock.js';
import { button, colors, completeWithReadback, errorMessage, footer, formatDue, header, priorityInfo, short, shortDate, storageReady, text } from '../ui.js';
import { rescheduleBlock, rescheduleTargets } from '../../shared/domain/schedule.js';
// About one line of 24 px text in the 334 px column.
const TITLE_MAX = 24;
function parseParams(params) {
  if (typeof params !== 'string') return params || {};
  try { return JSON.parse(params || '{}') || {}; } catch { return {}; }
}
Page(BasePage({
  onInit(params) { this.taskId = parseParams(params).id; this.completed = false; this.picking = false; this.notice = null; this.widgets = []; this.destroyed = false; },
  build() { this.draw(); },
  onResume() { if (this.widgets && !this.destroyed) this.draw(); },
  onDestroy() { this.destroyed = true; },
  draw() {
    if (this.destroyed) return;
    const store = storageReady(this); if (!store) return;
    const task = this.completed ? null : store.getTask(this.taskId);
    let y = header(this, 'Tarefa');
    if (this.completed || !task) {
      // Success is shown only after the stored completion was read back; a missing task is not a completion.
      const message = this.completed ? 'Conclusão salva no relógio. Acompanhe o envio em Histórico local.'
        : 'Tarefa não está mais no cache. Sincronize para atualizar.';
      y = text(this, message, y, { color: this.completed ? colors.green : colors.orange, text_size: 22 });
      y = button(this, 'Voltar', y + 12, () => back()); footer(this, y); return;
    }
    if (this.picking) { this.drawPicker(store, task); return; }
    const recurring = Boolean(task.due && task.due.is_recurring);
    const sends = recurring && store.willSendRecurring(task);
    const children = store.children(task.id);
    const parent = task.parentId ? store.getTask(task.parentId) : null;
    const info = priorityInfo(task.priority);
    // A one-line title keeps both actions on the first 450 px screen; the full title follows below when cut.
    const title = short(task.title, TITLE_MAX);
    y = text(this, title, y, { text_size: 24, h: 36 }) + 6;
    // "Voltar" sits above and the destructive action is separated by a wider gap.
    y = button(this, 'Voltar', y, () => back());
    if (store.metadata().readOnly) y = text(this, 'Somente consulta. Recupere a fila antes de concluir.', y, { color: colors.orange, text_size: 22 }) + 10;
    else if (task.local) y = text(this, task.localState === 'conflict' ? 'O Todoist recusou esta tarefa. Resolva nas configurações do Pulso no Zepp.' : 'Criada no relógio. Sincronize para enviar ao Todoist; depois disso você pode concluir ou reagendar.', y, { color: colors.orange, text_size: 21 }) + 10;
    else if (children.length) y = text(this, `Tarefa pai com ${children.length} subtarefa(s) pendente(s). Conclua as subtarefas primeiro.`, y, { color: colors.orange, text_size: 22 }) + 10;
    else y = button(this, recurring && !sends ? 'Concluir só no relógio' : 'Concluir', y + 20, () => this.complete(store), { normal_color: 0x16553b, press_color: 0x287955 });
    const readOnly = store.metadata().readOnly;
    const blocked = rescheduleBlock(task);
    if (!readOnly && !blocked) y = button(this, 'Reagendar', y, () => { this.picking = true; this.notice = null; this.draw(); });
    if (this.notice) y = text(this, this.notice, y, { color: colors.orange, text_size: 20 }) + 10;
    if (title !== String(task.title || '')) y = text(this, task.title, y, { text_size: 22 }) + 8;
    // Priority is shown by color and by text (P1 Urgente ... P4 Normal).
    y = text(this, `Prioridade ${info.label} • ${info.name}`, y, { text_size: 22, color: info.color }) + 4;
    y = text(this, `Projeto: ${task.projectName || 'desconhecido'}`, y, { text_size: 21, color: colors.muted }) + 4;
    y = text(this, task.labels.length ? `Etiquetas: ${task.labels.map((label) => `@${label}`).join(' ')}` : 'Sem etiquetas', y, { text_size: 21, color: colors.muted }) + 8;
    y = text(this, task.due ? `Vence: ${formatDue(task.due, watchContext().timezoneOffsetMinutes)}` : 'Sem data', y, { text_size: 22 }) + 8;
    if (store.activeEdits(task.id, 'reschedule').some((op) => op.state !== 'confirmed')) y = text(this, 'Nova data salva no relógio, ainda não enviada ao Todoist.', y, { text_size: 20, color: colors.muted }) + 6;
    if (!readOnly && blocked && !['TASK_NOT_FOUND', 'LOCAL_TASK_NOT_SYNCED'].includes(blocked)) y = text(this, errorMessage({ code: blocked }), y, { text_size: 20, color: colors.muted }) + 6;
    if (task.parentId) y = button(this, parent ? `Subtarefa de: ${short(parent.title, 16)}` : 'Subtarefa (pai fora do cache)', y, () => { if (parent) push({ url: 'page/detail/index', params: { id: parent.id } }); }, { text_size: 20 });
    if (children.length) {
      y = text(this, `Subtarefas pendentes (${children.length}):`, y, { text_size: 21, color: colors.muted }) + 2;
      children.slice(0, 5).forEach((child) => { y = button(this, `${priorityInfo(child.priority).label} ${short(child.title, 22)}`, y, () => push({ url: 'page/detail/index', params: { id: child.id } }), { text_size: 20, h: 44 }); });
      if (children.length > 5) y = text(this, `+ ${children.length - 5} outras subtarefas`, y, { text_size: 20, color: colors.muted }) + 6;
    }
    if (recurring) y = text(this, `Recorrente${task.due.string ? ` (${task.due.string})` : ''}: ${sends ? 'a conclusão vai para o Todoist na próxima sincronização, com o horário do envio.' : 'a conclusão fica só no histórico local, sem envio ao Todoist.'}`, y, { color: colors.orange, text_size: 20 }) + 8;
    footer(this, y);
  },
  drawPicker(store, task) {
    let y = header(this, 'Reagendar', short(task.title, 28));
    y = button(this, 'Cancelar', y, () => { this.picking = false; this.draw(); });
    rescheduleTargets(watchContext().localDate).forEach((target) => {
      y = button(this, `${target.label} • ${shortDate(target.date)}`, y, () => this.reschedule(store, target.date), { text_size: 21 });
    });
    footer(this, y);
  },
  reschedule(store, date) {
    this.picking = false;
    try {
      const operation = store.rescheduleTask(this.taskId, date, watchContext());
      // As with completions, success is shown only after the queued operation is read back.
      if (!operation) this.notice = `A tarefa já vence em ${shortDate(date)}.`;
      else this.notice = store.pendingOperations().some((op) => op.uuid === operation.uuid)
        ? `Reagendada para ${shortDate(date)} no relógio. Vai para o Todoist na próxima sincronização.`
        : 'Reagendamento não confirmado. Confira Pendências antes de tentar de novo.';
    } catch (error) { this.notice = errorMessage(error); }
    this.draw();
  },
  complete(store) {
    // Re-read the persisted journal before confirming visually.
    const outcome = completeWithReadback(store, this.taskId, watchContext());
    if (outcome.ok) { this.completed = true; this.notice = null; } else this.notice = outcome.message;
    this.draw();
  }
}));
