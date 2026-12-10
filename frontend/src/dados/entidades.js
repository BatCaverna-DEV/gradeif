// Definição dos quatro cadastros da tela de dados (F1-21): colunas da tabela,
// campos de busca e campos do formulário de correção.
// Os nomes dos campos do formulário são os mesmos que a API espera no PUT.

const NIVEIS = [
  { value: 'integrado', text: 'Integrado' },
  { value: 'subsequente', text: 'Subsequente' },
  { value: 'superior', text: 'Superior' },
]

// Disciplina do diário: nome, sigla e o ambiente que ela exige (regra R7).
export const CAMPOS_DISCIPLINA = [
  { campo: 'disciplina', rotulo: 'Disciplina', tipo: 'texto', tamanho: 150 },
  {
    campo: 'sigla',
    rotulo: 'Sigla',
    tipo: 'texto',
    tamanho: 20,
    ajuda: 'Em branco: gerada pelas iniciais do nome. Não pode repetir na turma.',
  },
  {
    campo: 'tipoAmbiente',
    rotulo: 'Tipo de ambiente exigido',
    tipo: 'texto',
    tamanho: 40,
    ajuda: 'Deve coincidir com o tipo das salas (ex.: sala, laboratorio de informatica).',
  },
]

export const ENTIDADES = [
  {
    chave: 'professores',
    titulo: 'Professores',
    compartilhado: true,
    // Não há cadastro manual: professores, turmas e diários vêm do Batcaverna. Aqui eles
    // são consultados e completados; os campos com doBatcaverna ficam só leitura.
    placeholder: 'Buscar por nome, SIAPE ou e-mail',
    colunas: [
      { key: 'cor', label: 'Cor' },
      { key: 'nome', label: 'Nome', sortable: true },
      { key: 'siape', label: 'SIAPE', sortable: true, formatter: (v) => v ?? '—' },
      { key: 'email', label: 'E-mail', formatter: (v) => v ?? '' },
      {
        key: 'carga',
        label: 'Aulas no período / máximo',
        sortable: true,
        sortByFormatted: true,
        formatter: (_v, _k, p) => p.cargaAtribuida,
      },
      { key: 'ativo', label: 'Situação' },
    ],
    busca: ['nome', 'siape', 'email'],
    rotulo: (p) => (p.siape ? `${p.nome} (SIAPE ${p.siape})` : p.nome),
    formulario: [
      { campo: 'nome', rotulo: 'Nome', tipo: 'texto', tamanho: 120, doBatcaverna: true },
      {
        campo: 'siape',
        rotulo: 'SIAPE',
        tipo: 'texto',
        tamanho: 12,
        ajuda: 'Opcional.',
        doBatcaverna: true,
      },
      { campo: 'email', rotulo: 'E-mail', tipo: 'email', tamanho: 120, doBatcaverna: true },
      {
        campo: 'cor',
        // O formulário edita só a cor escolhida; vazia = automática.
        origem: 'corEscolhida',
        rotulo: 'Cor nas grades',
        tipo: 'cor',
        ajuda: 'As aulas do professor aparecem nesta cor na grade e no editor de horários.',
      },
      {
        campo: 'cargaMaxima',
        rotulo: 'Carga máxima semanal (aulas)',
        tipo: 'numero',
        min: 1,
        max: 60,
      },
      {
        campo: 'ativo',
        rotulo: 'Ativo',
        tipo: 'checkbox',
        ajuda: 'Inativos ficam fora das próximas gerações de grade.',
      },
    ],
    avisoExclusao:
      'Só é possível excluir professor que não está em nenhum diário (e que não veio do Batcaverna).',
  },
  {
    chave: 'turmas',
    titulo: 'Turmas',
    placeholder: 'Buscar por código, descrição, curso ou nível',
    colunas: [
      { key: 'codigo', label: 'Código', sortable: true },
      { key: 'descricao', label: 'No Batcaverna', formatter: (v) => v ?? '' },
      { key: 'curso', label: 'Curso', sortable: true },
      { key: 'nivel', label: 'Nível', sortable: true },
      { key: 'turnos', label: 'Turnos' },
      { key: 'numeroAlunos', label: 'Alunos', sortable: true },
      {
        key: 'carga',
        label: 'Aulas / tempos disponíveis',
        sortable: true,
        sortByFormatted: true,
        formatter: (_v, _k, t) => t.aulasSemanais,
      },
    ],
    busca: ['codigo', 'descricao', 'curso', 'nivel'],
    rotulo: (t) => `turma ${t.codigo}`,
    formulario: [
      {
        campo: 'codigo',
        rotulo: 'Código',
        tipo: 'texto',
        tamanho: 50,
        ajuda: 'Nome curto da turma nas grades e no PDF. Não pode repetir no período.',
      },
      {
        campo: 'curso',
        rotulo: 'Curso',
        tipo: 'texto',
        tamanho: 120,
        ajuda: 'Um nome novo cria o curso.',
        doBatcaverna: true,
      },
      { campo: 'nivel', rotulo: 'Nível', tipo: 'select', opcoes: NIVEIS, doBatcaverna: true },
      { campo: 'turnos', rotulo: 'Turnos permitidos', tipo: 'checkboxes' },
      { campo: 'numeroAlunos', rotulo: 'Número de alunos', tipo: 'numero', min: 0, max: 1000 },
    ],
    avisoExclusao:
      'Os diários da turma também serão excluídos. Turmas com aulas na grade não podem ser excluídas. Turmas do Batcaverna saem pela sincronização.',
  },
  {
    chave: 'diarios',
    titulo: 'Diários (oferta)',
    placeholder: 'Buscar por turma, disciplina ou professor',
    colunas: [
      { key: 'turma', label: 'Turma', sortable: true },
      { key: 'disciplina', label: 'Disciplina', sortable: true },
      { key: 'tipoAmbiente', label: 'Ambiente', sortable: true },
      { key: 'professoresDetalhe', label: 'Professores' },
      { key: 'aulasSemanais', label: 'Aulas', sortable: true },
      { key: 'tamanhoBloco', label: 'Bloco', sortable: true },
      { key: 'grupoParalelo', label: 'Grupo paralelo', formatter: (v) => v ?? '' },
    ],
    busca: [
      'turma',
      'disciplina',
      'sigla',
      'tipoAmbiente',
      (a) => a.professoresDetalhe.map((p) => `${p.nome} ${p.siape ?? ''}`).join(' '),
    ],
    rotulo: (a) => `${a.turma} · ${a.sigla}`,
    formulario: [
      ...CAMPOS_DISCIPLINA.map((c) =>
        c.campo === 'disciplina' ? { ...c, doBatcaverna: true } : c
      ),
      {
        campo: 'professores',
        rotulo: 'Professores',
        tipo: 'multiselect',
        ajuda:
          'O professor do diário vem do Batcaverna; acrescentar outro aqui (aula compartilhada) é mantido na sincronização.',
      },
      {
        campo: 'aulasSemanais',
        rotulo: 'Aulas semanais',
        tipo: 'numero',
        min: 1,
        max: 40,
        doBatcaverna: true,
      },
      {
        campo: 'tamanhoBloco',
        rotulo: 'Tamanho do bloco (aulas geminadas)',
        tipo: 'numero',
        min: 1,
        max: 6,
      },
      {
        campo: 'grupoParalelo',
        rotulo: 'Grupo paralelo',
        tipo: 'texto',
        tamanho: 40,
        ajuda: 'Diários da mesma turma com o mesmo grupo podem ocorrer no mesmo horário.',
      },
    ],
    avisoExclusao:
      'Diários com aulas na grade não podem ser excluídos. Diários do Batcaverna saem pela sincronização.',
  },
  {
    chave: 'salas',
    titulo: 'Salas',
    compartilhado: true,
    placeholder: 'Buscar por nome ou tipo',
    colunas: [
      { key: 'nome', label: 'Nome', sortable: true },
      { key: 'tipo', label: 'Tipo', sortable: true },
      { key: 'capacidade', label: 'Capacidade', sortable: true },
      { key: 'ativa', label: 'Situação' },
    ],
    busca: ['nome', 'tipo'],
    rotulo: (s) => `sala ${s.nome}`,
    formulario: [
      {
        campo: 'nome',
        rotulo: 'Nome',
        tipo: 'texto',
        tamanho: 60,
        ajuda: 'Único (sem diferenciar acento e maiúscula).',
      },
      {
        campo: 'tipo',
        rotulo: 'Tipo',
        tipo: 'texto',
        tamanho: 40,
        ajuda: 'Deve coincidir com o tipo de ambiente dos diários.',
      },
      { campo: 'capacidade', rotulo: 'Capacidade', tipo: 'numero', min: 1, max: 1000 },
      {
        campo: 'ativa',
        rotulo: 'Ativa',
        tipo: 'checkbox',
        ajuda: 'Salas inativas ficam fora das próximas gerações de grade.',
      },
    ],
    avisoExclusao: 'Salas usadas em alguma grade não podem ser excluídas; marque-as como inativas.',
  },
]
