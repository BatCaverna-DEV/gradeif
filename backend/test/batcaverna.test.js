// Sincronização com o Batcaverna (API /integracao/v1) pelos vínculos de calendário e
// turma, com as regras de conflito de docs/sincronia.md.
import { afterAll, afterEach, beforeEach, describe, expect, inject, it, vi } from 'vitest'
import { env } from '../src/config/env.js'
import { db, encerrarBanco } from '../src/db/knex.js'
import { lerCodigoDaTurma } from '../src/integracao/batcaverna.js'
import { cursosParecidos, serieDoTexto, sugerirTurmas } from '../src/integracao/sincronia.js'
import * as servico from '../src/servicos/batcaverna.js'
import { criarVersao } from '../src/servicos/versoes.js'
import { criarPeriodo, limparBanco } from './ajuda/banco.js'

const banco = inject('bancoDisponivel')

const ANA = { id: 'p1', siape: '1111111', nome: 'Ana Paula e Silva ' }
const BRUNO = { id: 'p2', siape: '2222222', nome: 'Bruno Costa' }
const CARLA = { id: 'p3', siape: '3333333', nome: 'Carla Dias' }

// Resposta de GET /integracao/v1/calendarios/:id/oferta (textos como vêm do banco).
function oferta() {
  let n = 0
  const diario = (turmaId, descricao, aulasSemana, professor, status = 1) => ({
    id: `d${++n}`,
    descricao,
    carga: aulasSemana * 20,
    aulasSemana,
    status,
    turmaId,
    professor,
  })
  return {
    geradoEm: '2027-01-10T12:00:00.000Z',
    calendario: {
      id: 'cal-1',
      descricao: 'Calendario - 2027.1',
      ano: 2027,
      semestre: 1,
      status: 1,
    },
    cursos: [
      { id: 'tds', descricao: 'Técnico em Desenvolvimento de Sistemas', categoria: 1 },
      { id: 'bad', descricao: 'Bacharelado em Administração', categoria: 3 },
    ],
    turmas: [
      {
        id: 't-tds1',
        codigo: '20271.1.TDS.CNT.1191.1V',
        descricao: '1º TDS',
        status: 1,
        cursoId: 'tds',
      },
      { id: 't-bad-a', codigo: '2027.1-BAD', descricao: '1º BAD', status: 1, cursoId: 'bad' },
      // Mesmo código, outra turma: só o UUID distingue.
      { id: 't-bad-b', codigo: '2027.1-BAD', descricao: '3º BAD', status: 1, cursoId: 'bad' },
      {
        id: 't-falsa',
        codigo: '142718 Língua Portuguesa I',
        descricao: null,
        status: 1,
        cursoId: 'tds',
      },
      {
        id: 't-velha',
        codigo: '20262.1.TDS.CNT.1191.2V',
        descricao: '2º TDS',
        status: 0,
        cursoId: 'tds',
      },
    ],
    diarios: [
      diario('t-tds1', ' Banco  de Dados ', 4, ANA),
      diario('t-tds1', 'Algoritmos', 3, BRUNO),
      diario('t-tds1', 'Inglês', 2, null),
      diario('t-tds1', 'Física', 2, CARLA, 0),
      diario('t-bad-a', 'Gestão', 4, BRUNO),
      diario('t-bad-b', 'Finanças', 2, null),
      diario('t-falsa', 'Língua Portuguesa I', 2, ANA),
      diario('t-velha', 'Redes', 2, ANA),
    ],
  }
}

describe('leitura do código e sugestões de turma', () => {
  it('lê série e turno do código do SUAP', () => {
    expect(lerCodigoDaTurma('20261.1.TDS.CNT.1191.1V')).toEqual({ serie: 1, turno: 'V' })
    expect(lerCodigoDaTurma('ADS.REG.2026.1')).toEqual({ serie: null, turno: null })
    expect(lerCodigoDaTurma('2026.2-BAD')).toEqual({ serie: null, turno: null })
  })

  it('lê a série de textos como "1º TDS" e "Mod 3"', () => {
    expect(serieDoTexto('1º TDS')).toBe(1)
    expect(serieDoTexto('Mod 3')).toBe(3)
    expect(serieDoTexto('TDS')).toBe(null)
  })

  it('aceita nomes de curso abreviados', () => {
    expect(cursosParecidos('Téc. Desenv. Sistemas', 'Técnico em Desenvolvimento de Sistemas')).toBe(
      true
    )
    expect(
      cursosParecidos('Técnico em Informática', 'Técnico em Desenvolvimento de Sistemas')
    ).toBe(false)
    expect(
      cursosParecidos(
        'Técnico em Desenvolvimento de Sistemas',
        'Tecnologia em Análise e Desenvolvimento de Sistemas'
      )
    ).toBe(false)
  })

  it('sugere pelo nome, pela série com sigla e não sugere quando há dúvida', () => {
    const externas = [
      {
        id: 'a',
        codigo: '20271.1.TDS.CNT.1191.1V',
        descricao: '1º TDS',
        curso: 'Técnico em Desenvolvimento de Sistemas',
      },
      { id: 'b', codigo: '2027.1-BAD', descricao: '3º BAD', curso: 'Bacharelado em Administração' },
      { id: 'c', codigo: 'X', descricao: 'Sem série', curso: 'Qualquer' },
      {
        id: 'd',
        codigo: '20271.1.INF.CNT.1.2M',
        descricao: '2º INF',
        curso: 'Técnico em Informática',
      },
    ]
    const locais = [
      { id: 1, codigo: '1º TDS', curso: 'Téc. Desenv. Sistemas' },
      { id: 2, codigo: '3 BAD', curso: 'Administração' },
      { id: 3, codigo: '2º INF A', curso: 'Técnico em Informática' },
      { id: 4, codigo: '2º INF B', curso: 'Técnico em Informática' },
    ]
    const s = sugerirTurmas(externas, locais)
    expect(s.get('a')).toEqual({ turmaId: 1, motivo: 'mesmo nome' })
    expect(s.get('b')).toEqual({ turmaId: 2, motivo: 'mesma série e sigla' })
    expect(s.has('c')).toBe(false)
    expect(s.has('d')).toBe(false) // duas candidatas
  })
})

describe.skipIf(!banco)('sincronização pelos vínculos', () => {
  let periodoId
  let turnos
  let dados
  let tds1
  let bad3
  const original = { url: env.BATCAVERNA_URL, token: env.BATCAVERNA_TOKEN }
  const json = (status, corpo) => new Response(JSON.stringify(corpo), { status })
  const calendarios = [
    { id: 'cal-1', descricao: ' Calendario  - 2027.1', ano: 2027, semestre: 1, status: 1 },
    { id: 'cal-0', descricao: 'Calendario - 2026.2', ano: 2026, semestre: 2, status: 0 },
  ]

  beforeEach(async () => {
    await limparBanco()
    ;({ periodoId, turnos } = await criarPeriodo('2027.1'))
    const [cursoId] = await db('curso').insert({
      nome: 'Téc. Desenv. Sistemas',
      nivel: 'integrado',
    })
    const [cursoAdm] = await db('curso').insert({ nome: 'Administração', nivel: 'superior' })
    const turma = (codigo, curso, turno) =>
      db('turma')
        .insert({
          periodo_id: periodoId,
          codigo,
          curso_id: curso,
          turnos_permitidos: JSON.stringify([turno]),
          turnos_definidos: true,
          numero_alunos: 30,
        })
        .then(([id]) => id)
    tds1 = await turma('1º TDS', cursoId, turnos.Vespertino)
    bad3 = await turma('3 BAD', cursoAdm, turnos.Noturno)
    env.BATCAVERNA_URL = 'http://batcaverna.teste/api'
    env.BATCAVERNA_TOKEN = 'token-de-teste'
    dados = oferta()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const caminho = new URL(url).pathname
        if (caminho.endsWith('/integracao/v1/calendarios')) return json(200, calendarios)
        if (caminho.endsWith('/integracao/v1/calendarios/cal-1/oferta')) return json(200, dados)
        return json(404, { message: 'Calendário não encontrado.' })
      })
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    env.BATCAVERNA_URL = original.url
    env.BATCAVERNA_TOKEN = original.token
  })

  afterAll(async () => {
    await encerrarBanco()
  })

  const vincular = async () => {
    await servico.vincularCalendario(periodoId, 'cal-1')
    await servico.salvarVinculosDeTurmas(periodoId, [
      { externoId: 't-tds1', turmaId: tds1, ignorado: false },
      { externoId: 't-falsa', turmaId: null, ignorado: true },
    ])
  }
  const linha = (previa, texto) => previa.arquivos[0].linhas.find((l) => l.chave.includes(texto))

  it('exige o calendário antes das turmas e da prévia', async () => {
    await expect(servico.turmas(periodoId)).rejects.toThrow(/calendário do Batcaverna/)
    await expect(servico.previa(periodoId)).rejects.toThrow(/calendário do Batcaverna/)
    const s = await servico.situacao(periodoId)
    expect(s).toMatchObject({ configurada: true, calendario: null })
  })

  it('vincula o calendário pelo UUID e manda o token', async () => {
    const s = await servico.vincularCalendario(periodoId, 'cal-1')
    expect(s.calendario).toMatchObject({ externoId: 'cal-1', rotulo: 'Calendario - 2027.1' })
    expect(fetch.mock.calls[0][1].headers['X-Integracao-Token']).toBe('token-de-teste')
    await expect(servico.vincularCalendario(periodoId, 'nao-existe')).rejects.toThrow(
      /não encontrado/
    )
  })

  it('lista as turmas com sugestões, separando códigos repetidos pelo UUID', async () => {
    await servico.vincularCalendario(periodoId, 'cal-1')
    const { turmas: lista } = await servico.turmas(periodoId)
    const de = (id) => lista.find((t) => t.externoId === id)
    expect(de('t-tds1')).toMatchObject({
      diarios: 3,
      comProfessor: 2,
      sugestao: { turmaId: tds1, motivo: 'mesmo nome' },
    })
    expect(de('t-bad-b').sugestao).toEqual({ turmaId: bad3, motivo: 'mesma série e sigla' })
    expect(de('t-bad-a').sugestao).toBe(null)
    expect(de('t-velha')).toMatchObject({ ativa: false, sugestao: null })
    expect(lista.at(-1).externoId).toBe('t-velha') // inativas no fim
  })

  it('trocar o calendário desfaz os vínculos de turma', async () => {
    await vincular()
    dados.calendario.id = 'cal-0'
    await servico.vincularCalendario(periodoId, 'cal-0')
    expect(await db('vinculo_batcaverna').where({ tipo: 'turma' })).toHaveLength(0)
  })

  it('recusa turma de outro período e turma fora do calendário', async () => {
    await servico.vincularCalendario(periodoId, 'cal-1')
    await expect(
      servico.salvarVinculosDeTurmas(periodoId, [{ externoId: 'x', turmaId: tds1 }])
    ).rejects.toThrow(/não é do calendário/)
    await expect(
      servico.salvarVinculosDeTurmas(periodoId, [{ externoId: 't-tds1', turmaId: 9999 }])
    ).rejects.toThrow(/não pertence ao período/)
  })

  it('só traz diários de turmas vinculadas, sem criar nem alterar turmas', async () => {
    await vincular()
    const p = await servico.previa(periodoId)
    const [arquivo] = p.arquivos
    expect(arquivo.linhas.map((l) => [l.chave, l.situacao])).toEqual([
      [expect.stringMatching(/^1º TDS · .*Banco de Dados/), 'criar'],
      [expect.stringMatching(/^1º TDS · .*Algoritmos/), 'criar'],
    ])
    const avisos = arquivo.avisos.join('\n')
    expect(avisos).toMatch(
      /2 turma\(s\) do Batcaverna .* sem vínculo .*2027\.1-BAD – 1º BAD \(1\); 2027\.1-BAD – 3º BAD \(1\)/
    )
    expect(avisos).toMatch(/só com diários sem professor.*1º TDS · Inglês/)
    expect(avisos).toMatch(/desativado.*1º TDS · Física/)
    expect(avisos).not.toMatch(/Língua Portuguesa/) // ignorada
    expect(p.podeConfirmar).toBe(true)

    await servico.confirmar(periodoId, null)
    const turmas = await db('turma').where({ periodo_id: periodoId }).orderBy('id')
    expect(turmas.map((t) => t.codigo)).toEqual(['1º TDS', '3 BAD'])
    const turno = turmas[0].turnos_permitidos
    expect(typeof turno === 'string' ? JSON.parse(turno) : turno).toEqual([turnos.Vespertino])
    const profs = await db('professor').orderBy('siape').select('nome', 'siape')
    expect(profs).toEqual([
      { nome: 'Ana Paula e Silva', siape: '1111111' },
      { nome: 'Bruno Costa', siape: '2222222' },
    ])
    const at = await db('atribuicao as a')
      .join('disciplina as d', 'd.id', 'a.disciplina_id')
      .where('a.turma_id', tds1)
      .orderBy('d.nome')
      .select('d.nome', 'a.aulas_semanais', 'a.tamanho_bloco')
    expect(at).toEqual([
      { nome: 'Algoritmos', aulas_semanais: 3, tamanho_bloco: 2 },
      { nome: 'Banco de Dados', aulas_semanais: 4, tamanho_bloco: 2 },
    ])
    const hist = await db('importacao').first()
    expect(hist).toMatchObject({
      tipo: 'batcaverna',
      criadas: 2,
      arquivo: 'Batcaverna · Calendario - 2027.1',
    })
    const cal = await db('vinculo_batcaverna').where({ tipo: 'calendario' }).first()
    expect(cal.sincronizado_em).not.toBe(null)

    // Sem mudanças no Batcaverna, nada a gravar.
    await expect(servico.confirmar(periodoId, null)).rejects.toThrow(/Não há nada a gravar/)
  })

  describe('regras de conflito', () => {
    let disciplinaId
    let atribuicaoId
    const professor = (nome, siape = null) =>
      db('professor')
        .insert({ nome, siape, carga_maxima_semanal: 20 })
        .then(([id]) => id)
    const atribuicao = async (nome, aulas, bloco, professores) => {
      ;[disciplinaId] = await db('disciplina').insert({
        sigla: nome.slice(0, 3).toUpperCase(),
        nome,
        tipo_ambiente: 'sala',
      })
      ;[atribuicaoId] = await db('atribuicao').insert({
        periodo_id: periodoId,
        turma_id: tds1,
        disciplina_id: disciplinaId,
        aulas_semanais: aulas,
        tamanho_bloco: bloco,
      })
      await db('atribuicao_professor').insert(
        professores.map((id) => ({ atribuicao_id: atribuicaoId, professor_id: id }))
      )
    }
    const professoresDe = (id) =>
      db('atribuicao_professor as ap')
        .join('professor as p', 'p.id', 'ap.professor_id')
        .where('ap.atribuicao_id', id)
        .orderBy('p.nome')
        .pluck('p.nome')

    it('troca o professor e mantém o bloco do GradeIF', async () => {
      await atribuicao('Algoritmos', 3, 1, [await professor('Zé')])
      await professor('Bruno Costa')
      await vincular()
      const l = linha(await servico.previa(periodoId), 'Algoritmos')
      expect(l.situacao).toBe('atualizar')
      expect(l.mudancas).toEqual([
        { campo: 'SIAPE de Bruno Costa', chaveCampo: 'siape', de: '', para: '2222222' },
        { campo: 'Professores', chaveCampo: 'professores', de: 'Zé', para: 'Bruno Costa' },
      ])
      await servico.confirmar(periodoId, null)
      expect(await professoresDe(atribuicaoId)).toEqual(['Bruno Costa'])
      const a = await db('atribuicao').where({ id: atribuicaoId }).first()
      expect(a).toMatchObject({ aulas_semanais: 3, tamanho_bloco: 1 })
    })

    it('não sobrescreve atribuição com vários professores', async () => {
      await atribuicao('Banco de Dados', 2, 2, [await professor('Zé'), await professor('Maria')])
      await vincular()
      const l = linha(await servico.previa(periodoId), 'Banco de Dados')
      expect(l.situacao).toBe('atualizar')
      expect(l.mudancas.map((m) => m.chaveCampo)).toEqual(['aulasSemanais'])
      expect(l.avisos.join()).toMatch(/Conflito: no GradeIF a atribuição tem 2 professores/)
      await servico.confirmar(periodoId, null)
      expect(await professoresDe(atribuicaoId)).toEqual(['Maria', 'Zé'])
      expect((await db('atribuicao').where({ id: atribuicaoId }).first()).aulas_semanais).toBe(4)
    })

    it('diário sem professor mantém o professor do GradeIF', async () => {
      await atribuicao('Inglês', 2, 2, [await professor('Zé')])
      await vincular()
      const l = linha(await servico.previa(periodoId), 'Inglês')
      expect(l.situacao).toBe('inalterada')
      expect(l.avisos.join()).toMatch(/mantido o professor do GradeIF/)
    })

    it('atribuição sem diário continua e é listada; o horário de destino é atualizado', async () => {
      await atribuicao('Química', 2, 2, [await professor('Zé')])
      await vincular()
      const versao = await criarVersao(periodoId, { nome: 'Rascunho' })
      const p = await servico.previa(periodoId, { versaoId: versao.id })
      expect(p.arquivos[0].avisos.join()).toMatch(
        /1 atribuição\(ões\) das turmas vinculadas .*Química/
      )
      expect(p.horario).toMatchObject({ adicionar: 2 })
      await servico.confirmar(periodoId, null, { versaoId: versao.id })
      expect(await db('atribuicao').where({ id: atribuicaoId }).first()).toBeTruthy()
      expect(await db('atribuicao').where({ versao_id: versao.id })).toHaveLength(3)
    })
  })
})
