# Changelog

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
