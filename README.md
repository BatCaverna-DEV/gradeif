# Sistema de Horários — IFMA Campus Coelho Neto

Geração automática e ajuste manual da grade de horários do campus. A especificação está em `../descricao.md` e o plano de tarefas em `../tarefas.md`.

## Estrutura

```
horarios/
  backend/            API Node/Express + núcleo de regras e solver
    src/
      core/           regras, avaliação de custo e solver (sem banco nem HTTP)
      config/         variáveis de ambiente e logger
      db/             conexão Knex, migrations e seeds
      integracao/     cliente da API do Batcaverna
      middlewares/    autenticação, validação Zod, tratamento de erros
      rotas/          rotas Express
      servicos/       regras de negócio que acessam o banco
    test/             testes Vitest
  frontend/           Vue 3 + bootstrap-vue-next + Pinia + Vue Router (Vite)
  docs/               decisões e manuais
```

O diretório `backend/src/core` corresponde ao pacote `core` da descrição. Ele não importa nada de banco, HTTP ou `process.env`, para poder rodar em `worker_threads` e ser testado só com JSON.

## Requisitos

- Node.js 22 ou superior (testado com 24)
- MariaDB 10.4 ou superior (em desenvolvimento, o do XAMPP serve)

## Primeira execução

```bash
npm install
```

```bash
cp backend/.env.example backend/.env
```

Crie a base no MariaDB, com o usuário e a senha definidos no `.env`:

```sql
CREATE DATABASE horarios CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

```bash
npm run migrate
```

```bash
npm run seed
```

O seed cria o usuário gestor definido por `GESTOR_EMAIL` e `GESTOR_SENHA` no `.env`. Troque a senha antes de qualquer uso real.

Os dados do período (professores, cursos, turmas e diários) vêm do Batcaverna. Para importá-los, defina no `.env` o endereço da API dele em `BATCAVERNA_URL` e o token de serviço em `BATCAVERNA_TOKEN` (o mesmo valor de `INTEGRACAO_TOKEN` no Batcaverna). Sem os dois, a importação fica desligada.

## Desenvolvimento

```bash
npm run dev
```

Sobe a API em `http://localhost:3333` e a interface em `http://localhost:5173`. O Vite encaminha `/api` para a API, então o cookie de sessão fica na mesma origem.

Para a interface local usar outra API (por exemplo, a online), copie `frontend/.env.example` para `frontend/.env.local`, ajuste `API_URL` e suba só a interface com `npm run dev -w frontend`. Uma variável `API_URL` definida no terminal tem prioridade sobre o arquivo.

| Comando                                     | O que faz                                                     |
| ------------------------------------------- | ------------------------------------------------------------- |
| `npm run dev`                               | API e interface juntas, com recarga automática                |
| `npm test`                                  | Testes do backend (Vitest)                                    |
| `npm run lint`                              | ESLint em todo o repositório                                  |
| `npm run format`                            | Prettier em todo o repositório                                |
| `npm run build`                             | Build de produção da interface em `frontend/dist`             |
| `npm run migrate`                           | Aplica migrations pendentes                                   |
| `npm run seed`                              | Executa os seeds                                              |
| `npm run resolver -w backend -- --ficticio` | Solver na linha de comando (ver `backend/src/core/README.md`) |

## Situação

A Fase 1 está completa no código. Os dados do semestre ainda não têm como entrar: o cadastro manual de professores, turmas, diários e salas foi removido em 10/12/2026 e eles virão da sincronização com o Batcaverna; a importação de planilhas e a sincronização com o Batcaverna foram removidas em 09/12/2026, para a sincronização ser refeita depois.

- F1-01 a F1-05: monorepo, lint, testes, esqueleto da API e da interface.
- F1-06 a F1-11: todas as migrations do modelo de domínio e o seed do gestor.
- F1-12 e F1-13: login, logout, sessão por cookie e guarda de rotas por perfil.
- F1-14: CRUD de período letivo e configuração de turnos e tempos de aula.
- F1-19: impacto na grade (aulas marcadas para revisão quando uma correção as afeta).
- F1-21: tela de dados com consulta, busca e correção pontual dos cadastros, num componente de tabela reutilizado.
- F2-01 a F2-09: formato do problema, grade em memória, as 18 restrições e o avaliador completo e incremental, com testes de cada regra.
- F2-10 a F2-15: solver (construção gulosa, reparo em cadeia, recozimento simulado) e linha de comando.
- F2-16: montador que exporta um período do banco para o problema (`GET /api/periodos/:id/problema` e `npm run exportar-problema -w backend`).

Falta a F2-17, que depende dos dados reais: comparar a grade gerada com a vigente, calibrar os pesos e decidir se o solver basta. Num campus fictício de 16 turmas e 352 aulas, o solver chega a uma grade válida em menos de 1 s e melhora as flexíveis por volta de 80 mil movimentos por segundo.

- F3-01 a F3-11: restrições por período (ativação, pesos e parâmetros), geração em `worker_threads` com progresso ao vivo por Server-Sent Events e cancelamento, gravação como versão, grade por turma, professor ou sala com painel de violações, tela de versões e painel do período com pendências.

- F4-01 a F4-11: editor manual. Ao escolher uma aula (clique ou arraste), cada célula fica verde, amarela ou vermelha conforme as regras, com o motivo ao passar o mouse. Soltar no vermelho pede confirmação; soltar sobre outra aula propõe a troca. Também: fixar e liberar, lista de aulas não alocadas, aulas para revisar depois de uma correção em Dados, desfazer e refazer (Ctrl+Z, Ctrl+Y), regeração mantendo as fixadas e comparação de duas versões.

- F5-01 a F5-11: publicação (uma versão por período), consulta pública sem login em `/consulta` (com link direto e lista por dia no celular), PDF por turma, professor, sala e consolidado do campus, planilha XLSX para o SUAP, disponibilidade clicável para gestor e professor, contas de professor, sessões no banco, roteiro de implantação, backup e manual do gestor.

- Horários com nome (tabela `versao_grade`), cada um com os próprios diários (tabela `diario`, `diario.versao_id`; vazio = oferta do período). Cada horário também tem a própria disponibilidade (`indisponibilidade.versao_id`; vazio = padrão do período, informado pelos professores). Criar copia a oferta e o padrão, ou outro horário; mudar um diário num horário não afeta a oferta nem os outros. A geração preenche um horário escolhido, mantendo as aulas fixadas dele.

Falta a F5-12, o teste de ponta a ponta com um período real, que depende dos dados do campus (assim como a F2-17).

## Documentação

| Documento                                                | Para quem                                                            |
| -------------------------------------------------------- | -------------------------------------------------------------------- |
| [docs/manual-do-gestor.md](docs/manual-do-gestor.md)     | Gestor: ciclo completo de um período, do cadastro à publicação       |
| [docs/implantacao.md](docs/implantacao.md)               | Quem instala: VPS, PM2, Apache com HTTPS e SSE, backup e restauração |
| [docs/decisoes.md](docs/decisoes.md)                     | Equipe: respostas do levantamento e decisões de implementação        |
| [backend/src/core/README.md](backend/src/core/README.md) | Equipe: restrições, avaliação e solver                               |

## Editor

A simulação (`POST .../versoes/:v/edicao/simular`) usa os mesmos módulos de restrição do solver, em modo incremental: para cada horário, mede o que muda se a aula for para lá. Ao mudar de horário, a aula fica com a sala atual se ela estiver livre e servir; senão, com a primeira sala compatível livre; sem nenhuma, fica sem sala e a R7 aponta.

- O banco não aceita duas aulas na mesma sala e horário. Mover para uma sala ocupada é recusado com a explicação; a simulação já evita isso escolhendo outra sala ou nenhuma.
- Mover uma aula para outro horário resolve a marcação de revisão.
- A versão publicada não pode ser editada: duplique-a.
- O histórico de desfazer vive na página; recarregar começa um histórico novo.

## Geração

O gerenciador fica em `backend/src/geracao`. Cada período tem no máximo uma geração em andamento; o estado fica em memória, então reiniciar a API interrompe a geração e esquece o último resultado mostrado na tela (as versões gravadas continuam no banco).

| Rota                                         | Função                                                |
| -------------------------------------------- | ----------------------------------------------------- |
| `POST /api/periodos/:id/geracao`             | Inicia (tempo limite, nome, semente, versão base)     |
| `GET /api/periodos/:id/geracao/eventos`      | Server-Sent Events com o estado do job                |
| `POST /api/periodos/:id/geracao/cancelar`    | Para; com `{ "salvar": true }` grava a melhor até ali |
| `GET /api/periodos/:id/versoes/:v/avaliacao` | Pontuação e violações com as regras e os pesos atuais |

Na implantação (F5-09), o proxy precisa repassar `/geracao/eventos` sem buffer. A API já envia `X-Accel-Buffering: no` e um comentário a cada 15 s para manter a conexão.

## Tela de dados

É onde os dados do período são consultados. A tela lista, corrige um registro por vez e exclui quando nada depende dele; não há cadastro manual. A disciplina não é cadastro à parte: nome, sigla e tipo de ambiente ficam em cada diário.

- A tabela mostra indicadores do período: aulas atribuídas a cada professor contra a carga máxima, e aulas da turma contra os tempos dos turnos permitidos. Excessos aparecem em vermelho.
- Uma correção que afeta aulas já alocadas marca essas aulas para revisão, marcando-as com `revisar` (nunca as apaga).
- A exclusão é recusada quando o registro está em uso: professor em diário, sala ou diário com aula alocada, e assim por diante. Para professores e salas, a alternativa é marcar como inativo.
