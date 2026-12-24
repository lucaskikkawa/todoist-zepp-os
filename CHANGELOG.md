# Changelog

## [1.0.0] - 2026-12-24

Primeira versão completa do Pulso, reunindo a 0.3 até a 0.9: conexão verificável com o Todoist, aparência e tela inicial configuráveis, concluir, reagendar e criar tarefas offline com operações duráveis, sincronização ao abrir, manutenção automática dos dados, tela Sobre e envio opcional de recorrentes.

- `version.code` 100.
- Validação no Bip 6 e na conta real ainda pendente: ver `docs/TECHNICAL-VALIDATION.md`.

## [0.9.0] - 2026-12-24

### Release candidate

- Teste de migração dos arquivos da v0.1 (cache schema 1, fila com `date_completed`, preferências da v0.2) até a sincronização com a nova versão.
- Teste de carga com 5.000 tarefas e 100 alterações locais (listas, contagens, filtros e detalhe).
- Documentação revisada: README, arquitetura e protocolo 2, evidências da API, configurações, QA e checklist físico da 1.0.

### Correções

- Uma recorrente enviada cuja tarefa sumiu do servidor vai para revisão em vez de ficar tentando de novo para sempre.

## [0.8.0] - 2026-12-24

### Recorrentes (opcional)

- Nova opção no Zepp, desligada por padrão: Enviar conclusões de recorrentes. Ligada, a conclusão de uma tarefa recorrente feita no relógio é enviada com `POST /tasks/{id}/close` e o UUID no `X-Request-Id`; o Todoist avança para a próxima ocorrência e registra o horário do envio.
- Só uma conclusão por tarefa entre sincronizações e só se o vencimento no servidor ainda for o da ocorrência concluída; fora disso, a conclusão fica no histórico local, como antes.
- Se a resposta se perder, o celular relê a tarefa antes de reenviar: vencimento já avançado conta como enviado, então nada é fechado duas vezes.
- Telas de conclusão dizem se a recorrente vai ou não para o Todoist.

### Correções

- Uma tarefa recorrente concluída no relógio volta a aparecer assim que o servidor traz um vencimento novo, mesmo quando a regra não é diária simples.

## [0.7.0] - 2026-12-24

### Sincronização ao abrir e manutenção

- Sincronizar ao abrir (ligada por padrão, desligável no Zepp): uma tentativa por abertura quando o cache tem mais de 15 minutos. Sem celular, o Pulso segue com o cache e mostra um aviso curto.
- Compactação do diário do relógio depois de cada sincronização verificada: só sai o que está confirmado ou resolvido, já refletido no cache, com mais de 30 dias e fora das 200 conclusões mais recentes. Nada pendente é removido.
- O celular apaga registros resolvidos com mais de 90 dias (registros antigos ganham data antes), bem depois do prazo do relógio.
- Nova tela Sobre e diagnóstico: versão, protocolo, schema, contagens, tamanho aproximado dos dados e última sincronização, sem títulos nem conta.

## [0.6.0] - 2026-12-24

### Tarefas rápidas

- Configurações no Zepp ganham Tarefas rápidas: até 8 modelos de até 60 caracteres.
- No relógio, + Nova tarefa → modelo → Sem data, Hoje ou Amanhã. A tarefa é criada offline e marcada com "+".
- Cada criação vira `item_add` com UUID e `temp_id`, sem projeto (vai para a Entrada do Todoist). Uma resposta perdida é reenviada com o mesmo UUID, sem duplicar a tarefa.
- Tarefa criada no relógio só pode ser concluída ou reagendada depois de sincronizar; se o Todoist recusar, aparece como conflito e pode ser resolvida no Zepp.

## [0.5.0] - 2026-12-24

### Reagendar offline

- Detalhe da tarefa ganha Reagendar: Hoje, Amanhã, Depois de amanhã, Sábado e Próxima segunda.
- Cada reagendamento vira uma operação `item_update` com UUID imutável, aparece na hora no relógio e é enviada na próxima sincronização; uma resposta perdida é reenviada com o mesmo UUID.
- Hora flutuante é mantida. Tarefas recorrentes e com fuso fixo ficam bloqueadas, com explicação.
- Operações em sequência na mesma tarefa (reagendar e depois concluir) levam o estado esperado e o vínculo com a anterior, então não geram conflito falso; se a anterior falhar, a seguinte aguarda revisão.
- Pendências mostram o tipo da alteração; conflitos de reagendamento podem ser resolvidos no Zepp.
- Protocolo relógio ↔ celular passa para a versão 2.

## [0.4.0] - 2026-12-24

### Aparência e tela inicial

- Configurações no Zepp: tema (Padrão, Grafite, Alto contraste), tamanho do texto (Pequeno, Médio, Grande), lista Normal (4 por página) ou Compacta (5) e tela inicial (Início, Hoje, Última visualização).
- A tela inicial do relógio mostra quantas tarefas há em Atrasadas, Hoje, Próximas e Sem data.
- "Retomar a última visualização" da v0.2 vira a opção Última visualização; o valor salvo é mantido.
- As preferências seguem pela sincronização e ficam no relógio; valores inválidos voltam ao padrão.

## [0.3.0] - 2026-12-24

### Conexão com o Todoist

- Configurações no Zepp com estado da conexão (sem token, verificando, conectado, token inválido, sem internet) e horário da última verificação.
- Botão Verificar token; salvar um token novo já verifica. Apenas o estado e o horário ficam salvos, nunca o token ou dados da conta.
- Instruções de onde copiar o token e confirmação antes de apagar o token.
- A sincronização também atualiza o estado: conectado ao identificar a conta, inválido em 401/403, sem internet em falhas de rede.

### Correções

- `item_complete` passa a enviar `completed_at`, como no SDK oficial TypeScript da API v1. Operações antigas da fila mantêm `date_completed`.
- O conflito de vencimento ignora o texto gerado pelo Todoist (`string`, `lang`) e compara data, hora, fuso e recorrência.

## [0.2.0] - 2026-12-19

### Navegação e leitura offline

- Prioridades P1–P4 com cor e texto na lista e no detalhe; detalhe com projeto, etiquetas, tarefa pai e filhos.
- Filtros locais por projeto e etiqueta, com paginação e aviso de resultado vazio; retomada opcional da última visualização.
- Caixa de seleção opcional, desligada por padrão, com confirmação, aviso de recorrência e bloqueio de tarefas pai com filhos pendentes.
- Estados de cache, pendências, erro e última sincronização padronizados.
- Migração do cache v0.1 para leitura normalizada, preservando pendências e histórico; novas gerações usam schema 2 e o protocolo permanece na versão 1.

### Correções da Sprint 1

- Ajustados layout e paginação das listas, acesso à sincronização e datas no horário local.
- Melhorados os detalhes das tarefas, a confirmação de conclusão salva e os avisos sobre recorrências e dados indisponíveis.
- Aperfeiçoados os estados de erro, histórico e pendências, além das configurações de token e resolução de conflitos.

### Validação pendente

- Testes físicos no Bip 6 e integração com a API real do Todoist.
