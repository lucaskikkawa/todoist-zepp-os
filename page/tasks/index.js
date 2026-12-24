import { BasePage } from '@zeppos/zml/base-page';
import { push } from '@zos/router';
import { synchronizeDevice } from '../../shared/adapters/device-sync.js';
import { watchContext } from '../../shared/adapters/watch-clock.js';
import { describeState } from '../../shared/domain/status.js';
import { appData, button, colors, completeWithReadback, errorMessage, footer, header, listLayout, priorityInfo, short, shortDate, storageReady, text, toneColors } from '../ui.js';
import { addDays } from '../../shared/domain/schedule.js';
const groups = [['overdue', 'Atrasadas'], ['today', 'Hoje'], ['upcoming', 'Próximas'], ['no_date', 'Sem data']];
// Four rows (five when compact) keep the list and its page controls on one 450 px screen.
const blankView = { mode: 'home', group: null, projectId: null, label: null, filterName: null, offset: 0 };
const listModes = ['group', 'project', 'label'];
const AUTO_SYNC_AFTER_MS = 15 * 60000;
Page(BasePage({
  onInit() { this.view = { ...blankView }; this.confirmId = null; this.creating = null; this.notice = null; this.widgets = []; this.destroyed = false; this.restored = false; },
  build() { this.restore(); this.draw(); this.autoSync(); },
  onResume() { if (this.widgets && !this.destroyed) this.draw(); },
  onDestroy() { this.destroyed = true; },
  // The start view comes from Settings: home, Today, or the device-local copy of the last view.
  restore() {
    if (this.restored) return; this.restored = true;
    const store = appData().store; if (!store) return;
    try {
      const start = store.preferences().startView;
      if (start === 'hoje' && store.metadata().generation) this.view = { ...blankView, mode: 'group', group: 'today' };
      else if (start === 'ultima') { const saved = store.lastView(); if (saved) this.view = { ...blankView, ...saved }; }
    } catch { /* Start at the home screen. */ }
  },
  go(change) {
    this.view = { ...blankView, ...change }; this.notice = null; this.confirmId = null;
    const store = appData().store;
    try { if (store) store.saveLastView(this.view); } catch { /* The view is only a convenience. */ }
    this.draw();
  },
  page(offset) {
    this.view.offset = offset;
    const store = appData().store;
    try { if (store) store.saveLastView(this.view); } catch { /* The view is only a convenience. */ }
    this.draw();
  },
  title() {
    const { mode, group, filterName, label } = this.view;
    if (mode === 'group') return groups.find(([id]) => id === group)[1];
    if (mode === 'project') return short(filterName || 'Projeto', 16);
    if (mode === 'label') return short(`@${label}`, 16);
    return mode === 'projects' ? 'Projetos' : mode === 'labels' ? 'Etiquetas' : 'Pulso';
  },
  draw() {
    if (this.destroyed) return;
    const store = storageReady(this); if (!store) return;
    if (this.confirmId) { this.drawConfirm(store); return; }
    if (this.creating) { this.drawCreate(store); return; }
    const data = appData(); const meta = store.metadata(); const clock = watchContext();
    const view = this.view;
    if (view.mode === 'group' && !groups.some(([id]) => id === view.group)) this.view = { ...blankView };
    const syncButton = (y, options = {}) => meta.readOnly ? y : button(this, data.syncBusy ? 'Sincronizando…' : 'Sincronizar', y, () => this.sync(), { color: colors.green, ...options });
    const prefs = store.preferences();
    const { page: PAGE, rowH } = listLayout();
    this.rowH = rowH;
    const picker = view.mode === 'projects' || view.mode === 'labels';
    let result = null;
    if (listModes.includes(view.mode) || picker) {
      const query = () => {
        if (picker) {
          const all = view.mode === 'projects' ? store.facets().projects : store.facets().labels;
          const items = all.slice(this.view.offset, this.view.offset + PAGE);
          return { tasks: items, total: all.length, hasMore: this.view.offset + items.length < all.length };
        }
        return store.listTasks({ group: view.group || undefined, projectId: view.mode === 'project' ? view.projectId : undefined,
          label: view.mode === 'label' ? view.label : undefined, offset: this.view.offset, limit: PAGE, today: clock.localDate, timezoneOffsetMinutes: clock.timezoneOffsetMinutes });
      };
      result = query();
      // The total can shrink while the detail page is open; never show an empty page past the end.
      if (!result.tasks.length && result.total && this.view.offset) { this.view.offset = Math.floor((result.total - 1) / PAGE) * PAGE; result = query(); }
    }
    const offset = this.view.offset;
    const pages = result ? Math.max(1, Math.ceil(result.total / PAGE)) : 1;
    const unit = picker ? (view.mode === 'projects' ? 'projetos' : 'etiquetas') : 'tarefas';
    const subtitle = data.syncBusy ? data.syncMessage
      : result ? `${result.total} ${unit}${pages > 1 ? ` • ${Math.floor(offset / PAGE) + 1}/${pages}` : ''}`
        : `${meta.count} tarefas no cache`;
    const paged = Boolean(result) && pages > 1;
    let y = header(this, this.title(), subtitle, paged ? { w: 208 } : {});
    if (paged) {
      // Page arrows live in the title row at fixed spots; an unavailable arrow is dimmed, never removed.
      const previous = offset > 0; const next = result.hasMore;
      const arrow = (active) => active ? {} : { color: colors.muted, normal_color: colors.bg, press_color: colors.bg };
      button(this, '‹', 30, () => { if (previous) this.page(Math.max(0, offset - PAGE)); }, { x: 244, w: 56, h: 44, ...arrow(previous) });
      button(this, '›', 30, () => { if (next) this.page(offset + PAGE); }, { x: 306, w: 56, h: 44, ...arrow(next) });
    }
    if (this.notice) y = text(this, this.notice, y, { text_size: 20, color: colors.orange }) + 10;
    if (result) {
      // Back and sync share one row above the list so both stay on the first 450 px screen.
      const row = y;
      y = button(this, view.mode === 'group' || view.mode === 'projects' || view.mode === 'labels' ? '‹ Início' : '‹ Voltar', row, () => this.go(view.mode === 'project' ? { mode: 'projects' } : view.mode === 'label' ? { mode: 'labels' } : {}), { w: 140 });
      syncButton(row, { x: 176, w: 186, text_size: 21 });
      if (picker) {
        result.tasks.forEach((item) => {
          const label = `${short(view.mode === 'projects' ? (item.name || 'Sem nome') : `@${item.name}`, 18)} (${item.count})`;
          y = button(this, label, y, () => this.go(view.mode === 'projects'
            ? { mode: 'project', projectId: item.id, filterName: item.name || 'Projeto' } : { mode: 'label', label: item.name }));
        });
        if (!result.total) y = text(this, view.mode === 'projects' ? 'Nenhum projeto nas tarefas ativas.' : 'Nenhuma tarefa ativa tem etiqueta.', y);
      } else {
        result.tasks.forEach((task) => { y = this.row(task, y, prefs.checkboxInList && !meta.readOnly); });
        if (!result.total) {
          const empty = view.mode === 'project' ? `Nenhuma tarefa ativa em "${short(view.filterName || 'este projeto', 24)}". Ela pode ter sido concluída ou movida na última sincronização.`
            : view.mode === 'label' ? `Nenhuma tarefa ativa com a etiqueta @${short(view.label, 24)}. Ela pode ter sido removida na última sincronização.` : 'Nenhuma tarefa neste grupo.';
          y = text(this, empty, y, { text_size: 22 });
          if (view.mode !== 'group') y = button(this, 'Limpar filtro', y + 6, () => this.go({}));
        }
      }
    } else {
      // Sync sits right below header and notices, visible without scrolling; first run adds the instructions above it.
      if (!meta.generation) y = text(this, 'Configure o Todoist no Zepp e sincronize uma vez. Depois, consulte tudo offline.', y, { text_size: 22 });
      y = syncButton(y);
      if (meta.generation) {
        const counts = store.groupCounts({ today: clock.localDate, timezoneOffsetMinutes: clock.timezoneOffsetMinutes });
        groups.forEach(([id, title]) => { y = button(this, `${title} (${counts[id]})`, y, () => this.go({ mode: 'group', group: id }), counts[id] ? {} : { color: colors.muted }); });
        y = button(this, 'Por projeto', y, () => this.go({ mode: 'projects' }));
        y = button(this, 'Por etiqueta', y, () => this.go({ mode: 'labels' }));
      }
      if (meta.generation && !meta.readOnly) y = button(this, '+ Nova tarefa', y, () => { this.creating = { step: 'template' }; this.notice = null; this.draw(); });
      y = button(this, `Pendências (${meta.readOnly ? '?' : store.pendingOperations().length})`, y, () => push({ url: 'page/pending/index' }));
      y = button(this, 'Histórico local', y, () => push({ url: 'page/history/index' }));
      y = button(this, 'Sobre e diagnóstico', y, () => push({ url: 'page/about/index' }));
    }
    const state = describeState({ meta, operations: store.pendingOperations(), nowMs: Date.now(), offsetMinutes: clock.timezoneOffsetMinutes });
    y = text(this, state.lines.join('\n'), y, { color: toneColors[state.tone], text_size: 18 });
    footer(this, y);
  },
  // One list row: optional checkbox, colored priority chip with text, then the title with relation markers.
  row(task, y, withCheckbox) {
    const info = priorityInfo(task.priority);
    const marks = `${task.local ? '+ ' : ''}${task.parentId ? '> ' : ''}${task.childCount ? `[${task.childCount}] ` : ''}`;
    const open = () => push({ url: 'page/detail/index', params: { id: task.id } });
    let x = 28;
    if (withCheckbox) {
      // A parent with pending children, or a task not yet on the server, cannot be completed; the box explains.
      const blocked = task.childCount > 0 || task.local;
      button(this, blocked ? '[!]' : '[ ]', y, () => {
        if (task.local) { this.notice = 'Tarefa criada no relógio: sincronize antes de concluir.'; this.draw(); return; }
        if (blocked) { this.notice = `Conclua as ${task.childCount} subtarefas primeiro.`; this.draw(); return; }
        this.confirmId = task.id; this.notice = null; this.draw();
      }, { x, w: 56, h: this.rowH, text_size: 22, ...(blocked ? { color: colors.muted } : { color: colors.green }) });
      x += 60;
    }
    button(this, info.label, y, open, { x, w: 56, h: this.rowH, text_size: 20, color: colors.bg, normal_color: info.color, press_color: info.color });
    x += 60;
    return button(this, short(`${marks}${task.title}`, withCheckbox ? 18 : 24), y, open, { x, w: 390 - 28 - x, h: this.rowH, text_size: 20 });
  },
  // Two steps, both on one screen: pick a template, then pick no date, today or tomorrow.
  drawCreate(store) {
    const templates = store.preferences().templates;
    const today = watchContext().localDate;
    let y = header(this, 'Nova tarefa', this.creating.step === 'date' ? short(this.creating.title, 28) : 'Escolha um modelo');
    y = button(this, 'Cancelar', y, () => { this.creating = null; this.draw(); });
    if (this.creating.step === 'template') {
      if (!templates.length) y = text(this, 'Nenhum modelo ainda. Cadastre em Tarefas rápidas, nas configurações do Pulso no Zepp, e sincronize.', y, { text_size: 22 });
      templates.forEach((title) => { y = button(this, short(title, 26), y, () => { this.creating = { step: 'date', title }; this.draw(); }, { text_size: 21 }); });
    } else {
      [['Sem data', null], [`Hoje • ${shortDate(today)}`, today], [`Amanhã • ${shortDate(addDays(today, 1))}`, addDays(today, 1)]].forEach(([label, date]) => {
        y = button(this, label, y, () => this.create(store, this.creating.title, date));
      });
    }
    footer(this, y);
  },
  create(store, title, date) {
    this.creating = null;
    try {
      const operation = store.createTask(title, { date }, watchContext());
      // Success is shown only after the queued operation is read back.
      this.notice = store.pendingOperations().some((op) => op.uuid === operation.uuid)
        ? 'Tarefa criada no relógio. Vai para a Entrada do Todoist na próxima sincronização.'
        : 'Criação não confirmada. Confira Pendências antes de tentar de novo.';
    } catch (error) { this.notice = errorMessage(error); }
    this.draw();
  },
  drawConfirm(store) {
    const task = store.getTask(this.confirmId);
    let y = header(this, 'Concluir tarefa?');
    if (!task) { this.confirmId = null; this.notice = 'Tarefa não está mais no cache. Sincronize para atualizar.'; this.draw(); return; }
    y = text(this, short(task.title, 90), y, { text_size: 24 }) + 6;
    const recurring = Boolean(task.due && task.due.is_recurring);
    const sends = recurring && store.willSendRecurring(task);
    if (recurring) y = text(this, sends ? 'Recorrente: vai para o Todoist na próxima sincronização, com o horário do envio.' : 'Recorrente: a conclusão fica só no histórico local, sem envio ao Todoist.', y, { color: colors.orange, text_size: 20 }) + 6;
    y = button(this, 'Cancelar', y, () => { this.confirmId = null; this.draw(); });
    y = button(this, recurring && !sends ? 'Concluir só no relógio' : 'Confirmar conclusão', y + 20, () => this.complete(store, task.id), { normal_color: 0x16553b, press_color: 0x287955 });
    footer(this, y);
  },
  complete(store, id) {
    const outcome = completeWithReadback(store, id, watchContext());
    this.confirmId = null;
    // Success is shown only after the stored completion was read back.
    this.notice = outcome.ok ? 'Conclusão salva no relógio. Acompanhe o envio em Histórico local.' : outcome.message;
    this.draw();
  },
  // Once per app launch, when enabled and the cache is older than 15 minutes; offline stays quiet.
  autoSync() {
    const data = appData(); const store = data.store;
    if (!store || data.autoSyncTried || data.syncBusy) return;
    data.autoSyncTried = true;
    try {
      const meta = store.metadata();
      if (meta.readOnly || !store.preferences().autoSync) return;
      const age = meta.lastSync ? Date.parse(watchContext().completedAt) - Date.parse(meta.lastSync) : Infinity;
      if (age < AUTO_SYNC_AFTER_MS) return;
    } catch { return; }
    this.sync({ automatic: true });
  },
  sync({ automatic = false } = {}) {
    const data = appData(); if (data.syncBusy || !data.store || data.store.metadata().readOnly) return;
    data.syncBusy = true; this.notice = null;
    synchronizeDevice(data.store, (message) => this.request(message), (message) => {
      data.syncMessage = message; this.draw();
    }).then(() => { this.notice = automatic ? 'Sincronizado ao abrir.' : 'Sincronização completa. Cache disponível offline.'; }).catch((error) => {
      // An automatic attempt without the phone is normal: say so briefly and keep the cache.
      this.notice = automatic ? `Sincronização ao abrir não concluída. Usando o cache offline. ${errorMessage(error)}` : errorMessage(error);
    }).then(() => { data.syncBusy = false; data.syncMessage = ''; if (!this.destroyed) this.draw(); });
  }
}));
