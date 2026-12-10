# Manual do gestor (F5-11)

Este manual mostra o ciclo completo de um período letivo, da importação à publicação da grade. Os passos seguem a ordem do menu lateral. O **Painel do período** mostra em que etapa você está e o que ainda impede uma grade válida.

## 1. Importar o período do Batcaverna

O GradeIF não cria períodos: eles vêm do calendário ativo do Batcaverna, junto com os professores, cursos, turmas e diários.

1. Em **Períodos letivos**, clique em **Importar período do Batcaverna**. Se houver mais de um calendário ativo lá, escolha qual importar.
2. Confira a prévia, que ainda não grava nada:
   - **o que entra:** turmas, diários e professores, com o turno de cada turma. O turno vem do cadastro da turma no Batcaverna (integral = matutino e vespertino); nas turmas antigas, sem turno lá, o GradeIF procura "matutino", "vespertino" ou "noturno" no nome da turma;
   - **o que impede a importação**, como datas invertidas no calendário ou um período com o mesmo nome no GradeIF. Corrija no Batcaverna (ou exclua o período antigo aqui) e abra a prévia de novo;
   - **avisos**, que não impedem: diários sem professor (entram, mas ficam fora da geração até receberem um), turmas sem turno no Batcaverna (entram com "turno a definir"), turmas sem diário (ficam de fora) e professores afastados ou inativos sem diário (não vêm).
3. Clique em **Importar**. O período entra como ano.semestre (por exemplo, `2027.1`), já com os turnos e tempos de aula do campus (Matutino e Vespertino com 6 tempos, Noturno com 5, intervalo depois do 3º tempo).
4. Escolha o período no seletor do topo da tela. Todas as telas trabalham sobre o período escolhido ali.

Os professores que já estavam no GradeIF são reconhecidos pelo SIAPE (ou, sem SIAPE igual, pelo nome) e mantêm a cor, a carga máxima e a conta de acesso. Descrição, ano, semestre e datas do período vêm do Batcaverna; aqui só muda a **situação**.

### Sincronizar de novo

Quando algo mudar no Batcaverna (professor trocado, diário novo, aulas por semana, nomes), clique em **Sincronizar** no período, em **Períodos letivos**. A prévia lista as diferenças por grupo (período, cursos, professores, turmas e diários) e só grava ao confirmar.

- **Sem caixa:** entram ao sincronizar. São dados que vêm do Batcaverna: nomes, datas, aulas por semana, o professor do diário e os registros novos.
- **Com caixa, desmarcadas:** só entram se você marcar. São desativar ou reativar um professor e tirar da oferta um diário que ficou inativo, sem aulas ou saiu do Batcaverna.
- **Turno da turma:** o turno do Batcaverna entra sozinho na turma que está com "turno a definir". Se a turma já tem um turno escolhido no GradeIF e o de lá é outro, a troca vem com caixa, desmarcada.
- **Não mudam:** o código e o número de alunos das turmas; a sigla, o ambiente, o bloco e o grupo dos diários; a cor e a carga dos professores. Diário com vários professores no GradeIF e diário sem professor no Batcaverna ficam como estão, com aviso.
- **Os horários já criados não mudam.** A sincronização atualiza a oferta do período; em **Diários** de cada horário, a diferença aparece no selo "difere", e o botão **Voltar ao que está na oferta** traz a mudança para aquele horário. Para trazer tudo de uma vez, use **Sincronizar com a oferta** no horário (seção 6).

Turmas que ficaram inativas ou sem diário no Batcaverna podem sair do período pela sincronização (com caixa, desmarcada), junto com os diários delas. Turma que já tem aulas em algum horário continua, com aviso.

Em **Turnos e tempos de aula** (pelo painel ou pela lista de períodos) dá para ajustar dias, turnos e tempos enquanto o período não tiver versões de grade. Turnos usados por turmas não podem ser removidos nem renomeados.

## 2. Os dados do período

O GradeIF não tem cadastro manual de professores, turmas, diários nem salas: esses dados vêm do Batcaverna na importação do período. Em **Dados** eles são consultados e completados com o que o Batcaverna não tem, como o turno e o número de alunos das turmas. O código da turma, que aparece nas grades, vem da descrição de lá e pode ser trocado aqui. O **diário** é a disciplina de uma turma, com nome, sigla, tipo de ambiente, professores, aulas por semana e tamanho do bloco.

- o tipo de ambiente do diário (ex.: laboratorio de informatica) define a sala que ele usa;
- o tamanho do bloco (aulas geminadas) é 2 quando há 2 ou mais aulas, ajustável no diário.

**Turma dividida** (metade no laboratório, metade em sala): dê o mesmo **grupo paralelo** aos dois diários da turma. Eles podem ocorrer no mesmo horário, e cada metade só precisa de sala para metade dos alunos.

## 3. Conferir os dados

Em **Dados**, confira e corrija um registro por vez:

- professores com mais aulas que a carga máxima (em vermelho);
- turmas com mais aulas que tempos nos turnos;
- professores e salas que não devem entrar na geração, marcando-os como inativos.

Nos registros que vieram do Batcaverna, os campos de lá ficam travados, com a nota "Vem do Batcaverna; corrija lá": nome, SIAPE e e-mail do professor; curso e nível da turma; disciplina e aulas por semana do diário. Esses registros também não têm **Excluir**: o que sai do Batcaverna sai do GradeIF pela sincronização. Nos horários, as cópias dos diários continuam livres para ajuste.

O **Painel do período** lista as pendências que impedem uma grade válida, como um diário sem sala compatível em tipo e capacidade. Resolva o que estiver marcado como _impede_ antes de gerar.

**Cor do professor**: cada professor tem uma cor, e as aulas dele aparecem nela na grade, no editor e na consulta pública, com uma legenda abaixo da grade. A cor é automática; para trocar, em **Dados** > Professores clique em **Corrigir** e use **Escolher cor** (ou **Usar automática** para voltar).

**Disciplina**: não há cadastro de disciplinas. Nome, sigla e tipo de ambiente ficam no próprio diário e podem ser corrigidos em **Corrigir**, na aba Diários ou nos diários de um horário. Sem sigla, o sistema gera pelas iniciais do nome. A sigla não pode repetir a de outro diário da mesma turma, sem diferenciar acento e maiúscula.

## 4. Disponibilidade

A disponibilidade é de cada **horário**: um professor pode estar livre na segunda numa proposta e indisponível em outra. Em **Disponibilidade**, escolha no topo o horário e, à esquerda, o professor, a turma ou a sala. Depois clique nos tempos de aula. Cada clique avança um estado:

- **livre**;
- **prefere evitar** (amarelo, só para professor): o solver tenta não usar o tempo;
- **indisponível** (vermelho): o solver nunca usa o tempo.

Clique no nome do dia ou do turno para marcar todos os tempos dele. Use a disponibilidade da turma para um dia reservado sem aula, como o de reunião pedagógica.

O **padrão do período** (última opção do seletor) é o que os professores informam pela conta deles (seção 12). Todo horário novo começa com uma cópia dele; depois, cada horário segue o seu caminho. No horário, **Usar o padrão** traz de novo o que está no padrão para o recurso aberto. A lista mostra quantas marcações cada professor tem no horário escolhido.

O horário publicado não tem a disponibilidade alterada.

## 5. Restrições

Em **Restrições**, ajuste o que o solver deve priorizar.

- **Rígidas (R1 a R8):** toda grade válida cumpre. Desative uma só quando a regra não se aplicar ao campus.
- **Flexíveis (F1 a F10):** peso de 1 a 10. Peso alto é quase obrigatório; peso 1 serve só de desempate.
- Algumas têm parâmetros, como o máximo de aulas por dia da disciplina (F4) e do professor (F9).

**Restaurar valores iniciais** volta tudo ao padrão.

## 6. Criar os horários

Em **Horários**, clique em **Novo horário** e dê um nome (por exemplo, "Proposta com TDS à tarde"). Crie quantos quiser: cada horário é uma proposta independente.

- **Começar de:** a oferta do período ou a cópia de outro horário, com as aulas dele.
- Em **Diários** (na lista ou na tela do horário), ajuste cada disciplina **só neste horário**: professor, aulas por semana, tamanho do bloco e grupo paralelo. A oferta e os outros horários não mudam.
- A coluna **Comparado à oferta** mostra o que difere ("difere: professores, aulas"). No formulário, **Voltar ao que está na oferta** desfaz a mudança.
- **Excluir** tira a disciplina deste horário, com as aulas dela. A lista **Da oferta, fora deste horário** permite trazê-la de volta.

### Sincronizar o horário com a oferta

Em **Diários** do horário, **Sincronizar com a oferta** faz o horário assumir os dados da oferta do período, mesmo que isso mexa na grade. Antes de gravar, a prévia mostra o que muda; marque o que sincronizar:

- **Diários.** O diário que difere da oferta recebe os dados dela (disciplina, sigla, ambiente, aulas, bloco, grupo e professores); as aulas dele ficam na grade, marcadas para revisar, e as que passarem das aulas por semana saem (primeiro as não fixadas). O diário que está só na oferta entra no horário, ainda sem aulas. O que está só no horário sai, com as aulas dele.
- **Disponibilidade.** A do horário é trocada pela da oferta (seção 4). As aulas não mudam de lugar: as que caírem em tempo indisponível aparecem como violações.

O diário do horário é ligado ao da oferta pelo id do Batcaverna ou, sem ele, pela turma e sigla. Horário publicado não sincroniza: duplique-o antes.

## 7. Gerar o horário

Em **Geração** (ou **Gerar** na lista de horários), escolha o horário e o tempo limite e clique em **Gerar o horário**. Dá para criar um horário novo ali mesmo.

- A tela mostra o andamento ao vivo: movimentos testados e a melhor grade até agora.
- **Encerrar agora e salvar** guarda a melhor grade encontrada até o momento.
- **Cancelar sem salvar** descarta a geração e deixa o horário como estava.
- Gerar de novo um horário substitui as aulas que não estão fixadas. Para guardar a grade atual, **duplique** o horário antes.

Comece com 1 ou 2 minutos. Se a pontuação ainda estiver caindo no fim, gere de novo com mais tempo.

## 7.1. Analisar o horário

Abra o horário (pela geração ou por **Horários**) e veja a grade por turma, professor ou sala.

- **Válida** significa que nenhuma regra rígida foi violada. A **pontuação** soma as penalidades das flexíveis: quanto menor, melhor.
- O painel de **violações** lista cada problema. Clique num item para ver na grade as aulas envolvidas.
- Aulas que ficaram sem lugar aparecem como R4, com o motivo.

## 8. Ajustar à mão

Em **Editar** (no horário) ou **Editor de grade** (no menu):

1. Clique numa aula ou comece a arrastá-la. As células ficam **verdes** (livre), **amarelas** (viola regra flexível) ou **vermelhas** (viola regra rígida). Passe o mouse para ver o motivo.
2. Clique na célula de destino ou solte a aula nela. No vermelho, o sistema pede confirmação.
3. Soltar uma aula sobre outra propõe a **troca** entre as duas.

Outras ações:

- **🔒 Fixar:** a aula fica onde está nas próximas gerações. Depois, **Regenerar o resto** gera o horário de novo, mantendo as fixadas e realocando o restante.
- **Tirar da grade:** a aula vai para a lista **Não alocadas**, de onde pode ser arrastada de volta.
- **Desfazer** e **refazer** (Ctrl+Z e Ctrl+Y) cobrem toda a sessão de edição. Recarregar a página começa um histórico novo.

Para guardar o horário gerado sem alterações, **duplique-o** em **Horários** antes de editar.

## 9. Comparar horários

Em **Horários**, use **Comparar horários**. As duas grades aparecem lado a lado, com as aulas que mudaram destacadas. As turmas com mudança aparecem listadas no topo.

## 10. Publicar e divulgar

Em **Horários**, clique em **Publicar** no horário escolhido.

- Só um horário fica publicado por período. Publicar outro tira o anterior.
- Um horário com violações rígidas ou aulas sem lugar só é publicado depois de uma segunda confirmação.
- O horário publicado não pode ser editado, regerado nem excluído. Para corrigir, duplique, ajuste a cópia e publique a cópia.

A **consulta pública** (`/consulta`) mostra a grade publicada por turma, professor ou sala, sem login. No celular, a grade aparece em lista por dia. O botão **Copiar link** gera o endereço direto de uma turma, para enviar aos alunos.

## 11. Exportar

Em **Exportações** (ou **Exportar** na lista de versões):

- **PDF por turma, professor ou sala:** uma página por grade, pronta para o mural. Dá para gerar todas ou uma só.
- **Página da turma:** segue o modelo do campus: logo, "Campus Coelho Neto - período", turma e turno; em cada tempo, a disciplina em negrito no alto e o professor embaixo, sem cores. Nomes muito longos ficam com a fonte um pouco menor, para a grade caber em uma página. Turma de um turno sai em **paisagem**; de dois ou mais turnos (como as do integrado, com manhã e tarde), em **retrato**. Turma com turno "a definir" conta só os turnos em que tem aula.
- **PDF do campus:** capa com sumário e todas as grades num arquivo.
- **Planilha para o SUAP:** uma linha por aula, com professores e SIAPE, dia, turno, tempo, horário e sala.

PDF de horário não publicado sai marcado como _versão de trabalho_.

## 12. Contas e perfis

Há três perfis:

- **Presidente:** faz tudo o que o gestor faz e, além disso, altera qualquer horário sem ser o editor dele, muda o editor de qualquer horário (**Mudar editor**, no menu do editor do horário) e é o único que cria e altera contas em **Usuários**. Pode haver mais de um.
- **Gestor:** cuida do período e altera só os horários de que é editor.
- **Professor:** marca a própria disponibilidade e vê a própria grade.

O horário publicado continua bloqueado para todos, inclusive para o presidente: para ajustar, despublique ou duplique.

Em **Usuários**, o presidente cria uma conta por professor, vinculada ao cadastro dele. Defina uma senha inicial e informe-a por um canal seguro.

O professor entra, marca a própria **disponibilidade** (no padrão do período, que os horários novos copiam) e vê **Minha grade** depois da publicação. Cada pessoa troca a própria senha pelo menu do nome, no canto superior.

Desativar uma conta encerra na hora as sessões abertas dela. Ninguém pode desativar a própria conta nem mudar o próprio perfil; assim sempre resta um presidente.

## 13. Correções depois da grade pronta

Se uma correção em **Dados** mexe num diário que já tem aulas na grade, essas aulas são marcadas **para revisar**, e nunca apagadas. No editor, a aba **Para revisar** lista essas aulas. Mova a aula para outro horário ou clique em **Revisada**.

## Problemas comuns

| Sintoma                                | Causa provável                                                    | O que fazer                                                                  |
| -------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Grade nunca fica válida, sempre com R7 | Laboratório menor que a turma                                     | Divida a turma em grupos paralelos ou ajuste a capacidade e o tipo das salas |
| Aulas sem lugar (R4)                   | Turma com mais aulas que tempos, ou professor indisponível demais | Veja o motivo na violação; confira **Dados** e **Disponibilidade**           |
| Muitas aulas geminadas separadas (F1)  | Poucos tempos seguidos no turno                                   | Reduza o tamanho do bloco ou aumente o peso da F1                            |
| A geração parou sozinha                | A API foi reiniciada                                              | Gere de novo; as versões já gravadas continuam lá                            |
| Professor não consegue entrar          | Conta desativada ou senha esquecida                               | Em **Usuários**, reative a conta ou defina uma nova senha                    |
