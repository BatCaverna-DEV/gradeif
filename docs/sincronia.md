# Sincronização com o BatCaverna

Acompanhamento da funcionalidade que traz para o GradeIF os dados do BatCaverna:
professores, turmas e diários, estes últimos como atribuições.
Este documento diz o que já foi feito, o que falta e como continuar.

Última atualização: 09/12/2026.

## Situação em uma linha

Tudo publicado na VPS em 09/12/2026: as rotas de leitura do BatCaverna
([PR #15](https://github.com/BatCaverna-DEV/batcaverna/pull/15)) e a sincronização pelos
vínculos no GradeIF (PRs #23 e #24), com o token configurado nos dois sistemas. Falta o
gestor ligar o calendário e as turmas de 2027.1 e fazer a primeira sincronização.

## Decisões tomadas

- **Sentido único:** BatCaverna → GradeIF. O BatCaverna é a referência de quem dá cada
  disciplina (os professores assumem os diários lá). Devolver dados ao BatCaverna fica
  para uma etapa opcional no fim.
- **Primeiro os endpoints, depois o consumo:** o BatCaverna expõe uma API de leitura com
  contrato escrito; o GradeIF consome essa API.
- **API, e não leitura direta do banco:** os dois sistemas estão no mesmo MySQL da VPS,
  mas a API isola o GradeIF das mudanças de esquema do BatCaverna (o `Diario` já perdeu
  `horario` e ganhou `plano`) e funciona igual localmente e na VPS.
- **Token de serviço:** cabeçalho `X-Integracao-Token`, valor em `INTEGRACAO_TOKEN`.
  Não reaproveita o JWT dos usuários do BatCaverna (expira em 1 h e pertence a uma pessoa).
  Quem chama é o backend do GradeIF; o token nunca vai ao navegador.
- **Uma fotografia por calendário:** a oferta inteira vem numa resposta só, para não
  misturar dados de momentos diferentes.
- **Textos crus:** o BatCaverna devolve os textos como estão no banco. Normalizar e
  comparar é papel do GradeIF (uma regra só, em `backend/src/importacao/texto.js`).
- **Inativos incluídos:** registros desativados vêm com o `status`, para o GradeIF
  distinguir "desativado" de "nunca existiu".

## Feito

### BatCaverna — PR #15 (branch `feat/integracao-gradeif`, commit `70182c0`)

Repositório `BatCaverna-DEV/batcaverna`, cópia local em `D:\Github\batcaverna`.

| Arquivo | O que é |
|---|---|
| `INTEGRACAO.md` | Contrato: formato JSON de cada resposta, token, status, exemplos |
| `batcaverna-back/helpers/integracao.js` | Middleware do token (`timingSafeEqual` sobre SHA-256) |
| `batcaverna-back/controllers/IntegracaoController.js` | As três rotas |
| `batcaverna-back/routes/integracao.js` | Registro das rotas |
| `batcaverna-back/index.js` | `app.use('/integracao', ...)` |
| `batcaverna-back/.env.example`, `batcaverna.md` | `INTEGRACAO_TOKEN` e documentação das rotas |

Rotas (todas `GET`, todas só de leitura):

| Rota | Devolve |
|---|---|
| `/integracao/v1/calendarios` | Calendários, do mais recente para o mais antigo |
| `/integracao/v1/calendarios/:id/oferta` | `{ geradoEm, calendario, cursos, turmas, diarios }`; cada diário com `professor: { id, siape, nome }` ou `null` |
| `/integracao/v1/professores` | `{ id, nome, siape, email, status, tipo, atualizadoEm }` de todos |

Respostas: 401 sem token ou com token errado; 503 sem `INTEGRACAO_TOKEN` configurado;
404 para calendário inexistente.

Testado localmente numa cópia do banco (`batcaverna_verif`, já apagada): calendário
2026.2 com 7 cursos, 34 turmas e 146 diários (45 com professor), 45 professores.

### GradeIF — sincronização pelos vínculos (PRs #23 e #24)

O PR #22 fez uma primeira gravação sem vínculos (achava o calendário pelo nome, criava
turmas novas, mudava turnos e sobrescrevia atribuições com vários professores). Este PR
a substitui pelo que está abaixo.

| Arquivo | O que é |
|---|---|
| `backend/src/integracao/batcaverna.js` | Cliente da API `/v1` (`BATCAVERNA_URL`, `BATCAVERNA_TOKEN`, tempo limite, 401/503/404/rede) |
| `backend/src/integracao/sincronia.js` | Sugestão de turmas, classificação dos diários com as regras de conflito, prévia e gravação |
| `backend/src/servicos/batcaverna.js`, `rotas/batcaverna.js` | `/api/periodos/:id/batcaverna`: situação, `calendarios`, `calendario` (PUT), `turmas` (GET/PUT), `previa`, `sincronizar` |
| `backend/src/db/migrations/20261208000015_vinculo_batcaverna.js` | Tabela `vinculo_batcaverna` e o tipo `batcaverna` no histórico de importações |
| `frontend/src/views/BatcavernaView.vue` | Tela "Vínculos com o Batcaverna": calendário e turmas (sugestão, "ignorar") |
| `frontend/src/views/ImportacaoView.vue` | Botão "Sincronizar com o Batcaverna", liberado depois dos vínculos; mesma prévia da planilha |
| `backend/test/batcaverna.test.js` | Sugestões, vínculos e regras de conflito |

Como funciona:

- O gestor escolhe o calendário (pelo UUID). Trocar o calendário desfaz os vínculos de turma.
- Cada turma do BatCaverna é ligada a uma turma do GradeIF, ignorada ou deixada sem
  decisão (fica de fora). Códigos repetidos não atrapalham: o vínculo é pelo UUID.
- Sugestão: mesmo nome (descrição de lá = código daqui); senão a mesma série (do fim do
  código do SUAP ou da descrição) e, nesta ordem, sigla em comum, mesmo curso ou curso de
  nome parecido. Só sugere quando há uma candidata.
- A sincronização nunca cria nem altera turmas. Cada disciplina de uma turma vinculada
  vira ou atualiza uma atribuição; vários diários da mesma disciplina viram uma só.
- O professor é achado pelo SIAPE; sem SIAPE igual, pelo nome (e o SIAPE é registrado).
- Aulas geminadas: as do GradeIF; só diminuem se passarem das aulas por semana.
- Diário sem aulas por semana fica de fora, com aviso.

Tabela `vinculo_batcaverna`: `periodo_id`, `tipo` (`calendario` ou `turma`),
`externo_id` (UUID), `rotulo`, `turma_id`, `ignorado`, `sincronizado_em`; única por
(`tipo`, `externo_id`, `periodo_id`). Professor não precisa de vínculo (o SIAPE basta) e
diário não precisa (a chave é turma + disciplina).

## Falta

### 1. Publicar o BatCaverna (feito em 09/12/2026)

- [x] Revisar e mesclar o PR #15.
- [x] Na VPS: `cd /root/github/batcaverna && git pull --ff-only` (commit `229f25f`).
- [x] Gerar o token, pôr `INTEGRACAO_TOKEN` em `batcaverna-back/.env` e reiniciar o PM2
      `BATCAVERNA:3003`. O mesmo valor está em `BATCAVERNA_TOKEN` no `backend/.env` do
      GradeIF, com `BATCAVERNA_URL=http://localhost:3003`. Os dois `.env` ficaram só
      para o root (600); as cópias anteriores estão em `/root/backups/*-env-20261209-*`.
      **O token é segredo:** foi gerado na VPS e nunca impresso; não copiar para fora dela.
- [x] Conferir se o banco de produção tem as colunas `professores.tipo` e `diarios.plano`
      (tem).
- [x] Conferir se os acentos de produção estão corretos (estão).
- [x] Testar na VPS: sem token, 401; com token, 9 calendários.
- [x] Ver se já existe o calendário 2027.1 no BatCaverna de produção: existe e está ativo
      ("Calendário 2027.1": 6 cursos, 16 turmas, 229 diários, 177 com professor).

### 2. GradeIF — primeira sincronização (com o gestor)

- [ ] Em Importação → Vínculos, escolher "Calendário 2027.1" para o período 2027.1.
- [ ] Confirmar as 16 turmas (aceitar ou corrigir as sugestões; ignorar as que não são
      deste período).
- [ ] Rodar a prévia, conferir conflitos e avisos, e gravar.

### 3. GradeIF — etapa de leitura (um PR)

Nada é gravado nesta etapa; serve para ver como os dados reais se casam.

- [x] `BATCAVERNA_URL` (na VPS, `http://localhost:3003`) e `BATCAVERNA_TOKEN` no `.env`
      e no `.env.example` do backend.
- [x] Cliente HTTP no servidor (tempo limite, mensagem clara para 401/503/rede fora):
      está em `backend/src/integracao/batcaverna.js`.
- [ ] (Dispensado: os testes simulam a API.) Exemplo de resposta anonimizado em `backend/test/fixtures/batcaverna/`, no formato
      do `INTEGRACAO.md`, para os testes não dependerem do BatCaverna rodando.
- [x] Correspondência (em `integracao/sincronia.js`), usando `chave()`/`normalizar()` de
      `importacao/texto.js`:
  - professor: SIAPE; sem SIAPE igual, nome normalizado (e propor corrigir o SIAPE);
  - turma: sugestão por curso + série/período + turno, a partir de `codigo` e `descricao`;
  - diário → atribuição: nome da disciplina normalizado, dentro da turma correspondente.
- [x] Rotas do GradeIF só para gestor: listar calendários e montar a prévia de um calendário.
- [ ] (Em parte: a tela de vínculos mostra as turmas e diários, e a prévia mostra conflitos.) Tela em Dados, "Dados do BatCaverna": escolher o calendário e ver turmas, diários
      e professores com o que casou, o que ficou sem par e os conflitos.
- [x] Testes (com a API simulada).

### 4. GradeIF — vínculos (um PR)

- [x] Migração da tabela `vinculo_batcaverna` (ficou só `calendario` e `turma`; ver acima): `tipo` (periodo, turma, diario, professor),
      `externo_id` (UUID do BatCaverna), `local_id`, `periodo_id`, `ignorado`,
      `sincronizado_em`; único por (`tipo`, `externo_id`, `periodo_id`).
- [x] Tela para ligar o calendário ao período e confirmar as turmas sugeridas, com
      opção "ignorar".
- [x] A prévia usa só os vínculos salvos (as sugestões só aparecem na tela de vínculos).

### 5. GradeIF — gravação (um PR)

- [x] Transformar a oferta do BatCaverna em linhas no formato da planilha de oferta e
      reaproveitar `classificarOferta` / `gravarOferta` (`backend/src/importacao/oferta.js`),
      a prévia/confirmação (`previa.js`, `gravacao.js`), o histórico (`importacao`) e a
      marcação "rever" (`impacto.js`). Verificar no início se o reaproveitamento cabe;
      se não couber, escrever um gravador próprio com as mesmas garantias.
- [x] Destino: a oferta do período (`versao_id` nulo) ou um horário não publicado, como
      na importação (`horarioDeDestino` em `servicos/importacoes.js`).
- [x] Regras de conflito (abaixo).
- [x] Testes de banco (`backend/test/batcaverna.test.js`).

### 6. Opcional, depois

- [ ] Devolver ao BatCaverna o horário publicado de cada diário.
- [ ] Sincronização periódica ou aviso de "há mudanças desde a última sincronização"
      (usando `atualizadoEm`).

## Regras de conflito combinadas

| Dado | Quem vale |
|---|---|
| Professor de um diário que tem professor | BatCaverna |
| Diário sem professor | Mantém o professor do GradeIF e mostra um aviso |
| Atribuição com vários professores no GradeIF | Não sobrescrever; mostrar como conflito (o diário tem um professor só) |
| Aulas por semana | Proposta do BatCaverna, mostrada na prévia com o impacto; nada muda sem confirmação |
| Turnos, número de alunos, salas, aulas geminadas, grupo paralelo | Só o GradeIF; a sincronização não toca |
| Atribuição que só existe no GradeIF | Nunca apagada automaticamente; aparece listada |
| Registro inativo no BatCaverna | Mostrado como desativado; o gestor decide |
| Turma do GradeIF | Só muda no GradeIF; a sincronização usa a turma vinculada como está |

## Correspondência entre os sistemas

| BatCaverna | GradeIF | Observação |
|---|---|---|
| `professores` (UUID, `siape`, `nome`, `email`, `status` 1/2/3, `tipo`) | `professor` (`siape` único) | SIAPEs do BatCaverna são numéricos e únicos. No GradeIF há SIAPEs provisórios (`00000001`, `12121212`) e o "Sem Professor" sem SIAPE |
| `calendarios` ("Calendario - 2026.2", `ano`, `semestre`) | `periodo_letivo` ("2027.1") | Ligação escolhida pelo gestor |
| `cursos` (`descricao`, `categoria` 1 = 40 h, 2 = 20 h, 3 = superior) | `curso` (`nome`, `nivel`) | Nomes parecidos; casar por nome normalizado |
| `turmas` (`codigo`, `descricao`, `curso_id`, `calendario_id`) | `turma` (`codigo` curto, `chave_oferta`, `curso_id`) | Os códigos não batem ("20261.1.TDS.CNT.1191.1V" × "1º TDS"); precisa de vínculo confirmado |
| `diarios` (`descricao` = disciplina, `carga`, `aulas_semana`, `professor_id`, `turma_id`) | `atribuicao` (turma + `disciplina`, `aulas_semanais`) + `atribuicao_professor` | Um professor por diário × vários por atribuição |

## Cuidados com os dados do BatCaverna

Vistos na cópia local (calendário 2026.2); a produção pode estar diferente.

- **Turmas falsas:** 14 turmas de Automação Industrial cujo código é número de diário
  do SUAP (`142718 Língua Portuguesa I`), todas sem diários. Precisam de "ignorar".
- **Códigos repetidos:** três turmas do Bacharelado com o código `2026.2-BAD`. O UUID
  é que identifica.
- **Formatos de código variados:** `20261.1.TDS.CNT.1191.1V`, `ADS.REG.2026.1`,
  `20261.1.AII`, `2026.2-BAD`.
- **Textos sujos:** espaços sobrando no início e no fim (" Língua Portuguesa I ").
- **Aulas por semana:** o BatCaverna calcula `round(carga / 40)` na categoria 1 e
  `round(carga / 20)` nas demais, inclusive no superior (categoria 3).
- **Poucos diários com professor:** 45 de 146.

## Como continuar

1. Abrir este documento e seguir a próxima caixa não marcada (a seção 2).
2. Para testar contra um BatCaverna local: copiar o banco para `batcaverna_verif`
   (`mysqldump batcaverna | mysql batcaverna_verif`), alinhar o esquema com
   `DB_NAME=batcaverna_verif node config/gerador.js --alter` em `batcaverna-back`, e subir
   o back com `PORTA`, `DB_NAME` e `INTEGRACAO_TOKEN` de teste no ambiente. Apagar a cópia no fim.
3. Ao concluir cada etapa, marcar as caixas aqui e atualizar a data no topo.
