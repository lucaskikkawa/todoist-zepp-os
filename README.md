# Pulso — Todoist para Zepp OS

Cliente pessoal offline-first do Todoist para o Amazfit Bip 6, **v1.0.0**, em português brasileiro.
Inclui o app do relógio (Device App), o serviço no celular (Side Service) e as configurações no app Zepp (Settings App).
Histórico de versões em [CHANGELOG.md](CHANGELOG.md), plano em [docs/ROADMAP.md](docs/ROADMAP.md) e planejamento original em [PLAN.md](PLAN.md).

## O que faz

- Baixa todas as tarefas ativas (atrasadas, hoje, futuras distantes e sem data) e guarda no relógio. Depois da primeira sincronização, tudo funciona sem celular.
- Tela inicial com contagem por grupo, filtros por projeto e etiqueta, prioridades P1–P4 com cor e texto, detalhe com projeto, etiquetas, tarefa pai e subtarefas.
- Ações offline, cada uma uma operação durável com UUID imutável, mostrada na hora e enviada na próxima sincronização:
  - **Concluir** (`item_complete` com `completed_at`, o instante do toque).
  - **Reagendar** para hoje, amanhã, depois de amanhã, sábado ou próxima segunda (`item_update`).
  - **Nova tarefa** a partir de modelos cadastrados no Zepp (`item_add` com `temp_id`, vai para a Entrada).
  - **Recorrentes**, opcional e desligado por padrão (`POST /tasks/{id}/close`, horário do envio).
- Sincroniza ao abrir quando o cache tem mais de 15 minutos (desligável) ou pelo botão Sincronizar.
- Configurações no Zepp: estado da conexão, Verificar token, trocar e apagar token, tema, tamanho do texto, densidade da lista, tela inicial, caixa de seleção na lista, modelos de tarefa e revisão de conflitos.
- Tela Sobre e diagnóstico no relógio, sem dados da conta.

O token fica só no celular (Settings Storage do Zepp) e nunca vai para o relógio, para logs ou para o repositório.

## Desenvolvimento e pacote

Node **22.15 ou superior**.

```sh
npm ci --ignore-scripts
npm run lint
npm test
npm run build
```

O pacote fica em `dist/Pulso-1.0.0-*.zab`, gerado pelo compilador oficial `@zeppos/zpm@3.1.5` (Rollup, conversão de imagens, QuickJS bytecode). `python3 tests/qa/verify-artifact.py dist/<arquivo>.zab` confere integridade, variantes do Bip 6, API 4.2 e que nada do token ou dos testes entrou no pacote.

Os testes rodam no Node com adaptadores simulados e um duplo da API v1 do Todoist (`tests/helpers/fake-todoist.js`). **Não substituem o teste no relógio nem chamadas à conta real.** Veja [QA](docs/QA.md) e a [validação técnica](docs/TECHNICAL-VALIDATION.md).

## Instalar e configurar

Guia completo em [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md). Resumo:

1. No Zepp do Android, ative o modo desenvolvedor (Perfil → Configurações → Sobre, toque 7 vezes no ícone do Zepp).
2. No computador: `npm run zeus -- login`, depois `npm run preview -- --target "Amazfit Bip 6"`.
3. Escaneie o QR no modo desenvolvedor do Zepp. Confirme no portal da Zepp se o `appId` 1052671 serve **antes da primeira instalação** e mantenha o mesmo ID nas atualizações.
4. Nas configurações do Pulso no Zepp, cole o token de API do Todoist, toque em Salvar token e confira "Conectado".
5. No relógio, abra o Pulso e espere "Sincronizado ao abrir" (ou toque em Sincronizar).

## Limitações

- Sem sincronização em segundo plano: ela acontece ao abrir o app ou pelo botão.
- Reagendar não está disponível para recorrentes nem para horários com fuso fixo; tarefa criada no relógio só pode ser alterada depois de sincronizar.
- Recorrentes enviadas registram no Todoist o horário do envio, não o do toque; só uma por tarefa entre sincronizações.
- Sem troca de conta, edição de título ou digitação no relógio (modelos substituem a digitação).
- A API do Todoist não tem compare-and-swap: uma alteração feita em outro app entre a conferência e o envio ainda é possível.
- Tudo o que depende do relógio (layout, Bluetooth, memória, permanência por 7 dias) e da conta real precisa da [validação física](docs/TECHNICAL-VALIDATION.md).
- Não desinstale para resolver erros: a desinstalação apaga os dados locais.

[Arquitetura e protocolo](docs/SYNC.md) · [Evidências da API](docs/TODOIST-API.md)
