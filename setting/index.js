// Draft credentials stay only in memory until the explicit save action.
let tokenDraft = "";
// Screen-only feedback; never contains the token.
let notice = '';
let confirmRemove = false;
// Settings rebuild on storage changes; this key carries no data, it only forces a redraw.
function refresh(storage) { storage.setItem('pulso.settingsRefresh', String(Date.now())); }
AppSettingsPage({
  build(props) {
    const storage = props.settingsStorage;
    const configured = Boolean(storage.getItem('pulso.token'));
    let pending = []; let pendingUnreadable = false;
    try { pending = JSON.parse(storage.getItem('pulso.pending') || '[]'); } catch { pendingUnreadable = true; /* Preserve persisted data; show status. */ }
    if (!Array.isArray(pending)) { pending = []; pendingUnreadable = true; }
    const confirm = storage.getItem('pulso.confirmResolve');
    const children = [
      Text({ paragraph: true, bold: true }, 'Pulso • Todoist'),
      Text({ paragraph: true }, 'Todas as tarefas no relógio, inclusive futuras e sem data. Configure o token aqui e toque em Sincronizar no relógio.'),
      Text({ paragraph: true }, configured ? 'Token configurado' : 'Token não configurado')
    ];
    if (notice) children.push(Text({ paragraph: true, bold: true }, notice));
    children.push(
      TextInput({
        label: configured ? 'Substituir token pessoal' : 'Token pessoal Todoist',
        placeholder: 'Cole o token somente aqui',
        value: tokenDraft,
        onChange(value) {
          tokenDraft = typeof value === 'string' ? value : '';
        }
      }),
      Button({ label: 'Salvar token', onClick() {
        const token = tokenDraft.trim(); tokenDraft = ''; confirmRemove = false;
        if (token) { notice = 'Token salvo. Sincronize no relógio.'; storage.setItem('pulso.token', token); }
        else { notice = 'Cole um token antes de salvar.'; refresh(storage); }
      } }),
      Text({ paragraph: true }, 'O token é salvo no Settings Storage do Zepp. O aplicativo não o envia ao relógio nem o mostra após salvar.')
    );
    if (confirmRemove) {
      children.push(Text({ paragraph: true }, 'Remover o token? As tarefas e pendências no relógio continuam salvas.'));
      children.push(Button({ label: 'Confirmar remoção', onClick() {
        confirmRemove = false; notice = 'Token removido. Os dados locais foram mantidos.'; storage.removeItem('pulso.token');
      } }));
      children.push(Button({ label: 'Cancelar', onClick() { confirmRemove = false; notice = ''; refresh(storage); } }));
    } else if (configured) children.push(Button({ label: 'Remover token', onClick() { confirmRemove = true; notice = ''; refresh(storage); } }));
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
        label: 'Retomar a última visualização',
        value: storage.getItem('pulso.prefs.resume') === 'true',
        onChange(value) { storage.setItem('pulso.prefs.resume', value ? 'true' : 'false'); }
      }),
      Text({ paragraph: true }, 'Desativada por padrão: o Pulso abre sempre no início. Ativada, ele reabre o grupo, projeto ou etiqueta que você estava vendo, guardado só no relógio.'),
      Text({ paragraph: true, bold: true }, 'Conexão e sincronização'),
      Text({ paragraph: true }, storage.getItem('pulso.status') || 'Aguardando a primeira sincronização.'),
      Text({ paragraph: true, bold: true }, pendingUnreadable ? 'Pendências para revisão' : `Pendências para revisão (${pending.length})`)
    );
    if (pendingUnreadable) children.push(Text({ paragraph: true }, 'Lista de pendências ilegível. Os dados foram preservados.'));
    children.push(Text({ paragraph: true }, 'Recorrências permanecem apenas no histórico local nesta versão. Resolver não conclui a tarefa no Todoist: preserva o registro local e permite usar novamente o estado atual do servidor.'));
    pending.forEach((entry) => {
      children.push(Text({ paragraph: true }, `Tarefa ${entry.taskId}: ${entry.state === 'blocked_recurring' ? 'recorrência sem envio' : 'conflito'}`));
      if (confirm === entry.uuid) {
        children.push(Text({ paragraph: true }, 'Confirmar: manter esta conclusão apenas no histórico local e usar o estado atual do Todoist?'));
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
