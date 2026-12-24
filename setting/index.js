import { PREFERENCE_DEFAULTS, PREFERENCE_KEYS, PREFERENCE_OPTIONS, TEMPLATE_LIMIT, sanitizeTemplates, validChoice } from '../shared/domain/preferences.js';
// Draft credentials stay only in memory until the explicit save action.
let tokenDraft = "";
// Screen-only feedback; never contains the token.
let notice = '';
let confirmRemove = false;
let templateDraft = '';
function readTemplates(storage) { try { return sanitizeTemplates(JSON.parse(storage.getItem(PREFERENCE_KEYS.templates) || '[]')) || []; } catch { return []; } }
// Settings rebuild on storage changes; this key carries no data, it only forces a redraw.
function refresh(storage) { storage.setItem('pulso.settingsRefresh', String(Date.now())); }
// Mirrors app-side/connection.js; the Settings App only reads the stored state.
const CONNECTION_KEY = 'pulso.connection';
const CHECK_KEY = 'pulso.checkRequest';
const CONNECTION_LABELS = {
  missing: ['Sem token', '#ffc36b'], checking: ['Verificando…', '#adb9c5'], connected: ['Conectado', '#59e0a4'],
  invalid: ['Token inválido: substitua o token', '#ff8a80'], offline: ['Sem internet no celular: tente de novo', '#ffc36b'],
  error: ['Não foi possível verificar agora', '#ffc36b']
};
function stamp(iso) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms); const pad = (value) => String(value).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function readConnection(storage, configured) {
  let stored = null;
  try { stored = JSON.parse(storage.getItem(CONNECTION_KEY) || 'null'); } catch { stored = null; }
  const state = !configured ? 'missing' : stored && CONNECTION_LABELS[stored.state] ? stored.state : null;
  const [label, color] = state ? CONNECTION_LABELS[state] : ['Token salvo, ainda não verificado', '#adb9c5'];
  return { state, label, color, checkedAt: state && state !== 'missing' && stored ? stamp(stored.checkedAt) : null };
}
const PREFERENCE_FIELDS = [['theme', 'Tema'], ['fontSize', 'Tamanho do texto'], ['density', 'Lista de tarefas'], ['startView', 'Tela inicial']];
// v0.2 stored only "resume"; it is shown as "Última visualização" until another start view is chosen.
function currentChoice(storage, name) {
  const value = storage.getItem(PREFERENCE_KEYS[name]);
  if (validChoice(name, value)) return value;
  if (name === 'startView' && storage.getItem('pulso.prefs.resume') === 'true') return 'ultima';
  return PREFERENCE_DEFAULTS[name];
}
function templateSection(storage) {
  const templates = readTemplates(storage);
  const nodes = [
    Text({ paragraph: true, bold: true }, `Tarefas rápidas (${templates.length}/${TEMPLATE_LIMIT})`),
    Text({ paragraph: true }, 'Modelos que você cria no relógio, mesmo offline, em Nova tarefa. A tarefa vai para a Entrada do Todoist na próxima sincronização.')
  ];
  if (templates.length < TEMPLATE_LIMIT) {
    nodes.push(TextInput({ label: 'Novo modelo', placeholder: 'Ex.: Comprar pão', value: templateDraft, onChange(value) { templateDraft = typeof value === 'string' ? value : ''; } }));
    nodes.push(Button({ label: 'Adicionar modelo', onClick() {
      const next = sanitizeTemplates(readTemplates(storage).concat([templateDraft])) || [];
      templateDraft = '';
      storage.setItem(PREFERENCE_KEYS.templates, JSON.stringify(next));
    } }));
  }
  templates.forEach((template, index) => {
    nodes.push(Button({ label: `Remover: ${template}`, onClick() {
      storage.setItem(PREFERENCE_KEYS.templates, JSON.stringify(readTemplates(storage).filter((_, position) => position !== index)));
    } }));
  });
  return nodes;
}
function requestCheck(storage) {
  storage.setItem(CONNECTION_KEY, JSON.stringify({ state: 'checking', checkedAt: new Date().toISOString() }));
  storage.setItem(CHECK_KEY, String(Date.now()));
}
AppSettingsPage({
  build(props) {
    const storage = props.settingsStorage;
    const configured = Boolean(storage.getItem('pulso.token'));
    let pending = []; let pendingUnreadable = false;
    try { pending = JSON.parse(storage.getItem('pulso.pending') || '[]'); } catch { pendingUnreadable = true; /* Preserve persisted data; show status. */ }
    if (!Array.isArray(pending)) { pending = []; pendingUnreadable = true; }
    const confirm = storage.getItem('pulso.confirmResolve');
    const connection = readConnection(storage, configured);
    const children = [
      Text({ paragraph: true, bold: true }, 'Pulso • Todoist'),
      Text({ paragraph: true }, 'Todas as tarefas no relógio, inclusive futuras e sem data. Configure o token aqui e toque em Sincronizar no relógio.'),
      Text({ paragraph: true, bold: true }, 'Conexão com o Todoist'),
      Text({ paragraph: true }, 'No Todoist pelo navegador, abra Configurações → Integrações → Desenvolvedor e toque em Copiar token de API. Cole o token aqui.'),
      View({ style: { color: connection.color } }, [Text({ paragraph: true, bold: true }, `● ${connection.label}`)])
    ];
    if (connection.checkedAt) children.push(Text({ paragraph: true }, `Última verificação: ${connection.checkedAt}`));
    if (notice) children.push(Text({ paragraph: true, bold: true }, notice));
    children.push(
      TextInput({
        label: configured ? 'Substituir token' : 'Token de API do Todoist',
        placeholder: 'Cole o token somente aqui',
        value: tokenDraft,
        onChange(value) {
          tokenDraft = typeof value === 'string' ? value : '';
        }
      }),
      Button({ label: 'Salvar token', onClick() {
        const token = tokenDraft.trim(); tokenDraft = ''; confirmRemove = false;
        if (token) {
          notice = 'Token salvo. Verificando a conexão…';
          storage.setItem('pulso.token', token);
          requestCheck(storage);
        } else { notice = 'Cole um token antes de salvar.'; refresh(storage); }
      } })
    );
    if (configured) children.push(Button({ label: 'Verificar token', onClick() { notice = ''; confirmRemove = false; requestCheck(storage); } }));
    children.push(Text({ paragraph: true }, 'O token fica só no celular, nas configurações do Zepp. O Pulso não o envia ao relógio nem o mostra depois de salvo.'));
    if (confirmRemove) {
      children.push(Text({ paragraph: true }, 'Remover o token? As tarefas e pendências no relógio continuam salvas.'));
      children.push(Button({ label: 'Confirmar remoção', onClick() {
        confirmRemove = false; notice = 'Token removido. Os dados locais foram mantidos.';
        storage.removeItem('pulso.token');
        storage.setItem(CONNECTION_KEY, JSON.stringify({ state: 'missing', checkedAt: new Date().toISOString() }));
      } }));
      children.push(Button({ label: 'Cancelar', onClick() { confirmRemove = false; notice = ''; refresh(storage); } }));
    } else if (configured) children.push(Button({ label: 'Apagar token', onClick() { confirmRemove = true; notice = ''; refresh(storage); } }));
    children.push(
      Text({ paragraph: true, bold: true }, 'Preferências do relógio'),
      Text({ paragraph: true }, 'As preferências chegam ao relógio na próxima sincronização.'),
      Toggle({
        label: 'Caixa de seleção na lista',
        value: storage.getItem('pulso.prefs.checkbox') === 'true',
        onChange(value) { storage.setItem('pulso.prefs.checkbox', value ? 'true' : 'false'); }
      }),
      Text({ paragraph: true }, 'Desativada por padrão, para evitar toques acidentais. Ativada, cada tarefa ganha uma caixa [ ] que pede confirmação antes de concluir. Tarefas com subtarefas pendentes ficam bloqueadas e recorrentes continuam só no histórico local.'),
      Toggle({
        label: 'Sincronizar ao abrir',
        value: storage.getItem(PREFERENCE_KEYS.autoSync) !== 'false',
        onChange(value) { storage.setItem(PREFERENCE_KEYS.autoSync, value ? 'true' : 'false'); }
      }),
      Text({ paragraph: true }, 'Ligada por padrão: ao abrir o Pulso, se a última sincronização tiver mais de 15 minutos, ele tenta sincronizar. Sem celular por perto, segue offline com o cache.'),
      Toggle({
        label: 'Enviar conclusões de recorrentes',
        value: storage.getItem(PREFERENCE_KEYS.sendRecurring) === 'true',
        onChange(value) { storage.setItem(PREFERENCE_KEYS.sendRecurring, value ? 'true' : 'false'); }
      }),
      Text({ paragraph: true }, 'Desligada por padrão. Ligada, a conclusão de uma tarefa recorrente feita no relógio é enviada ao Todoist, que avança para a próxima ocorrência e registra o horário do envio, não o do toque. Só uma conclusão por tarefa entre sincronizações; outras ficam só no histórico local.'),
      Text({ paragraph: true, bold: true }, 'Aparência e início'),
      ...PREFERENCE_FIELDS.map(([name, label]) => Select({
        label,
        options: PREFERENCE_OPTIONS[name].map(([value, title]) => ({ name: title, value })),
        value: currentChoice(storage, name),
        onChange(value) { if (validChoice(name, value)) storage.setItem(PREFERENCE_KEYS[name], value); }
      })),
      Text({ paragraph: true }, 'Tela inicial: Início mostra os grupos; Hoje abre direto nas tarefas de hoje; Última visualização reabre o grupo, projeto ou etiqueta que você estava vendo.'),
      ...templateSection(storage),
      Text({ paragraph: true, bold: true }, 'Conexão e sincronização'),
      Text({ paragraph: true }, storage.getItem('pulso.status') || 'Aguardando a primeira sincronização.'),
      Text({ paragraph: true, bold: true }, pendingUnreadable ? 'Pendências para revisão' : `Pendências para revisão (${pending.length})`)
    );
    if (pendingUnreadable) children.push(Text({ paragraph: true }, 'Lista de pendências ilegível. Os dados foram preservados.'));
    children.push(Text({ paragraph: true }, 'Resolver não altera o Todoist: mantém o registro no histórico do relógio e volta a usar o estado atual do servidor.'));
    pending.forEach((entry) => {
      children.push(Text({ paragraph: true }, `Tarefa ${entry.taskId}: ${entry.state === 'blocked_recurring' ? 'recorrência sem envio' : entry.type === 'item_update' ? 'reagendamento em conflito' : entry.type === 'item_add' ? 'criação em conflito' : entry.type === 'task_close' ? 'conclusão recorrente em conflito' : 'conclusão em conflito'}`));
      if (confirm === entry.uuid) {
        children.push(Text({ paragraph: true }, 'Confirmar: manter esta alteração apenas no relógio e usar o estado atual do Todoist?'));
        children.push(Button({ label: 'Confirmar resolução local', onClick() {
          storage.setItem('pulso.resolve', JSON.stringify({ accountId: entry.accountId, uuid: entry.uuid }));
          storage.removeItem('pulso.confirmResolve');
        } }));
        children.push(Button({ label: 'Cancelar', onClick() { storage.removeItem('pulso.confirmResolve'); } }));
      } else children.push(Button({ label: 'Revisar e resolver', onClick() { storage.setItem('pulso.confirmResolve', entry.uuid); } }));
    });
    children.push(Text({ paragraph: true }, 'Após resolver, sincronize no relógio. Não desinstale para corrigir erros: a desinstalação apaga os dados locais.'));
    return View({ style: { padding: '20px', backgroundColor: '#101820', color: '#f3f6f8' } }, children);
  }
});
