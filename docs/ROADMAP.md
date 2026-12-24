# Pulso — roadmap até a 1.0

Base: `main` em `e00f528` (v0.2.0, 19/12/2026). Plano escrito em 24/12/2026.

**Estado em 24/12/2026:** marcos 0.3.0 a 1.0.0 implementados na branch local `pulso-1.0`, um commit por marco,
com lint, 146 testes e build verdes. Validação no Bip 6 e na conta real: **pendente** (lista no fim).
Cada marco fecha com `npm run lint`, `npm test` e `npm run build` verdes e um commit local.
Nada aqui foi testado no Bip 6 nem com uma conta Todoist real: isso fica na lista de testes físicos no fim.

Referência de recursos e de visual: a tela de configurações e a descrição do Todoist Micro na loja do Zepp
(conferir, trocar e apagar o token; aparência; reagendar para amanhã, depois de amanhã, fim de semana e próxima semana;
tela inicial padrão). Nenhum código de terceiros foi usado.

O que o Pulso mantém como diferencial: tudo funciona offline depois da primeira sincronização, e cada ação vira uma
operação durável com UUID, enviada quando o celular voltar.

## 0.3.0 — Conexão com o Todoist

- Configurações no Zepp com cartão de conexão: estado (sem token, não verificado, conectado, token inválido, sem
  internet) e horário da última verificação.
- Botão **Verificar token**: o Side Service chama `GET /user` e grava só o estado, nunca o token nem dados da conta.
- Salvar um token novo já dispara a verificação. Remover continua com confirmação.
- Instruções de onde copiar o token (Todoist → Configurações → Integrações → Desenvolvedor).
- Correção de API: o comando `item_complete` passa a enviar `completed_at`, nome usado pelo SDK oficial TypeScript
  da API v1. Operações antigas ainda na fila mantêm o payload original (UUID e argumentos imutáveis).
- Comparação de vencimento passa a usar só data, hora, fuso e recorrência, sem o texto livre do Todoist.

## 0.4.0 — Aparência e tela inicial

- Preferências no Zepp: tema (Escuro, Grafite, Preto), tamanho do texto (Pequeno, Médio, Grande),
  densidade da lista (Normal com 4 tarefas por página, Compacta com 5) e tela inicial (Início, Hoje, Última visualização).
- Tela inicial mostra a contagem de cada grupo: Atrasadas, Hoje, Próximas e Sem data.
- As preferências seguem o caminho da v0.2: Zepp → manifesto da sincronização → arquivo local do relógio.

## 0.5.0 — Reagendar offline

- No detalhe da tarefa: Hoje, Amanhã, Depois de amanhã, Sábado e Próxima segunda.
- Vira operação `item_update` com UUID, mostrada na hora no relógio e enviada na próxima sincronização.
- Tarefas com hora flutuante mantêm a hora. Recorrentes e tarefas com fuso fixo ficam bloqueadas (mensagem explica).
- Concluir depois de reagendar funciona: o envio confere o estado esperado depois das operações anteriores.
- Protocolo relógio ↔ celular sobe para 2 (os dois lados vêm no mesmo pacote).

## 0.6.0 — Tarefas rápidas

- Modelos de tarefa cadastrados no Zepp (até 8). No relógio: **Nova tarefa** → modelo → sem data, hoje ou amanhã.
- Vira `item_add` com `temp_id` e UUID, aparece na hora com marca de "a enviar" e vai para a Entrada.
- Tarefa criada no relógio só pode ser concluída ou reagendada depois de sincronizar.
- Digitação e voz ficam para depois da 1.0 (dependem de API do relógio que precisa de teste físico).

## 0.7.0 — Sincronização ao abrir e manutenção

- Opção **Sincronizar ao abrir** (ligada por padrão): tenta sincronizar quando o cache tem mais de 15 minutos;
  sem celular, segue offline com um aviso discreto.
- Histórico local compactado: mantém tudo o que está pendente e as últimas 200 conclusões ou 30 dias.
- Tela **Sobre e diagnóstico**: versão, protocolo, schema, contagens, tamanho aproximado dos arquivos e última sincronização.

## 0.8.0 — Recorrentes (opt-in)

- Opção **Enviar recorrentes** (desligada por padrão). Ligada, uma conclusão de tarefa recorrente é enviada com
  `POST /tasks/{id}/close` quando for a única pendente da tarefa e o vencimento no servidor ainda for o da ocorrência
  concluída. O Todoist registra o horário do envio, não o horário em que você tocou no relógio.
- Se a resposta se perder, o reenvio só acontece depois de reler a tarefa: se o vencimento já avançou, conta como enviada.
- Fora dessas condições, continua como hoje: fica no histórico local e pede resolução no Zepp.

## 0.9.0 — Release candidate

- Testes de migração dos dados da v0.1 e v0.2, carga de 5.000 tarefas com as novas operações, revisão de mensagens.
- Documentação atualizada (README, DEVELOPMENT, SYNC, TODOIST-API, QA) e checklist físico da 1.0.

## 1.0.0

- Versão 1.0.0 (`version.code` 100), CHANGELOG, pacote `.zab` gerado e verificado.
- Ajuste feito na implementação: a tela inicial ganhou o botão Sobre e diagnóstico; a opção de recorrentes ficou nas Preferências do relógio.

## Decisões que são suas

1. **appId**: confirmar no portal da Zepp se 1052671 serve, antes da primeira instalação.
2. **Sincronizar ao abrir** ligado por padrão (escolhi ligado; dá pra desligar no Zepp).
3. **Recorrentes**: envio desligado por padrão, porque o Todoist perde o horário original.
4. **Tarefas rápidas** vão para a Entrada (Inbox).
5. **Push e PR**: tudo fica na branch local `pulso-1.0` até você aprovar.

## Só dá para validar no relógio ou na conta real

- Instalação por QR, `appId` e atualização mantendo os dados.
- Layout em 390 × 450 com os três tamanhos de texto e os três temas; toque e rolagem.
- Chamadas reais à API v1: `GET /user`, paginação, `item_complete` com `completed_at`, `item_update`, `item_add`,
  `POST /tasks/{id}/close` em recorrente.
- Bluetooth real, Zepp suspenso pelo Android, sincronização ao abrir sem celular.
- Persistência depois de reiniciar o relógio, 48 horas e 7 dias; espaço e memória com o volume da sua conta.
