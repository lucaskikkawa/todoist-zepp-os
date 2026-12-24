import { BasePage } from '@zeppos/zml/base-page';
import { back } from '@zos/router';
import { PROTOCOL_VERSION } from '../../shared/protocol/constants.js';
import { watchContext } from '../../shared/adapters/watch-clock.js';
import { cacheAge } from '../../shared/domain/status.js';
import { APP_VERSION, button, colors, footer, header, storageReady, text } from '../ui.js';
// Plain numbers for physical tests and support; never task titles, tokens or the account id.
Page(BasePage({
  onInit() { this.widgets = []; },
  build() { this.draw(); },
  draw() {
    const store = storageReady(this); if (!store) return;
    const info = store.diagnostics();
    const clock = watchContext();
    let y = header(this, 'Sobre o Pulso', `Versão ${APP_VERSION}`);
    const lines = [
      `Protocolo relógio ↔ celular: ${PROTOCOL_VERSION}`,
      `Cache: ${info.count} tarefas (schema ${info.schemaVersion || '—'})`,
      `Última sincronização: ${info.lastSync ? cacheAge(info.lastSync, Date.parse(clock.completedAt), clock.timezoneOffsetMinutes) : 'nunca'}`,
      `Alterações abertas: ${info.readOnly ? '?' : info.open}`,
      `Registros no diário: ${info.operations} • Histórico: ${info.completions}`,
      `Dados no relógio: ≈ ${info.approxKb} KB`,
      info.readOnly ? 'Modo somente consulta: fila ilegível, arquivos preservados.' : 'Fila legível.'
    ];
    y = text(this, lines.join('\n'), y, { text_size: 20, color: colors.muted }) + 8;
    y = text(this, 'Sem conta Todoist nem token no relógio: o token fica só no celular.', y, { text_size: 20 }) + 8;
    y = button(this, 'Voltar', y, () => back());
    footer(this, y);
  }
}));
