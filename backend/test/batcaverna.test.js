// Sincronização com o Batcaverna (API /integracao/v1): cada diário vira uma atribuição.
import { afterAll, afterEach, beforeEach, describe, expect, inject, it, vi } from 'vitest'
import { env } from '../src/config/env.js'
import { db, encerrarBanco } from '../src/db/knex.js'
import { diariosParaOferta, lerCodigoDaTurma } from '../src/integracao/batcaverna.js'
import { detectarTipo } from '../src/importacao/planilhas.js'
import {
  confirmarBatcaverna,
  previaBatcaverna,
  situacaoBatcaverna,
} from '../src/servicos/importacoes.js'
import { criarVersao } from '../src/servicos/versoes.js'
import { criarPeriodo, limparBanco } from './ajuda/banco.js'

const banco = inject('bancoDisponivel')

const ANA = { id: 'p1', siape: '1111111', nome: 'Ana Paula e Silva ' }
const BRUNO = { id: 'p2', siape: '2222222', nome: 'Bruno Costa' }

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
    calendario: { id: 'cal-2027-1', descricao: 'Calendario - 2027.1', ano: 2027, semestre: 1 },
    cursos: [
      {
        id: 'ads',
        descricao: 'Tecnologia em Análise e Desenvolvimento de Sistemas',
        categoria: 3,
        status: 1,
      },
      { id: 'inf', descricao: 'Técnico em Informática ', categoria: 1, status: 1 },
      { id: 'adm', descricao: 'Técnico em Administração', categoria: 2, status: 1 },
    ],
    turmas: [
      {
        id: 'ads3n',
        codigo: '20271.1.ADS.CNT.917.3N',
        descricao: '3º ADS',
        status: 1,
        cursoId: 'ads',
      },
      {
        id: 'inf1m',
        codigo: '20271.1.INF.CNT.1191.1M',
        descricao: '1º INF',
        status: 1,
        cursoId: 'inf',
      },
      {
        id: 'velha',
        codigo: '20271.1.INF.CNT.1191.2M',
        descricao: '2º INF',
        status: 0,
        cursoId: 'inf',
      },
    ],
    diarios: [
      diario('ads3n', 'Programação Web', 4, ANA),
      diario('ads3n', 'Banco  de Dados ', 3, BRUNO),
      diario('ads3n', 'Optativa Encerrada', 2, BRUNO, 0),
      diario('inf1m', 'Lógica de Programação', 2, ANA),
      diario('inf1m', 'Física I', 2, null),
      diario('velha', 'Química II', 2, BRUNO),
    ],
  }
}

const turnosTodos = ['Matutino', 'Vespertino', 'Noturno']
const comoObjetos = (leitura) =>
  leitura.linhas.map((l) => Object.fromEntries(leitura.cabecalhos.map((c, i) => [c, l.valores[i]])))

describe('conversão da oferta do Batcaverna em linhas de oferta', () => {
  it('lê série e turno no fim do código da turma', () => {
    expect(lerCodigoDaTurma('20261.1.TDS.CNT.1191.1N')).toEqual({ serie: 1, turno: 'N' })
    expect(lerCodigoDaTurma(' 20261.1.ADS.CNT.917.3m ')).toEqual({ serie: 3, turno: 'M' })
    expect(lerCodigoDaTurma('Turma A')).toEqual({ serie: null, turno: null })
  })

  it('usa só diários ativos de turmas ativas, com textos limpos', () => {
    const { leitura, avisos } = diariosParaOferta(oferta(), {
      periodo: '2027.1',
      turnos: turnosTodos,
    })
    expect(detectarTipo(leitura.cabecalhos)).toBe('oferta')
    const linhas = comoObjetos(leitura)
    expect(linhas.map((l) => l.Disciplina)).toEqual([
      'Programação Web',
      'Banco de Dados',
      'Lógica de Programação',
    ])
    expect(linhas[0]).toMatchObject({
      Semestre: '2027.1',
      Turma: '20271.1.ADS.CNT.917.3N',
      Curso: 'Tecnologia em Análise e Desenvolvimento de Sistemas',
      Período: '3º período',
      'Aulas/semana': '4',
      Professor: 'Ana Paula e Silva',
      SIAPE: '1111111',
      Turno: 'noturno',
    })
    expect(linhas[2]).toMatchObject({ Curso: 'Técnico em Informática', Período: '1º ano' })
    expect(avisos).toHaveLength(1)
    expect(avisos[0]).toMatch(/1 diário\(s\) do Batcaverna ainda sem professor.*Física I/)
  })

  it('deduz a série pela categoria do curso: 1 ano, 2 módulo, 3 período', () => {
    const dados = oferta()
    dados.turmas[1].cursoId = 'adm'
    const linhas = comoObjetos(diariosParaOferta(dados, { periodo: '2027.1' }).leitura)
    expect(linhas.find((l) => l.Disciplina === 'Lógica de Programação').Período).toBe('1º módulo')
  })

  it('junta a mesma disciplina repetida na turma e avisa turno que o período não tem', () => {
    const dados = oferta()
    dados.diarios = [
      { ...dados.diarios[0], descricao: 'TCC', aulasSemana: 2 },
      { ...dados.diarios[1], descricao: 'TCC ', aulasSemana: 3 },
    ]
    const { leitura, avisos } = diariosParaOferta(dados, {
      periodo: '2027.1',
      turnos: ['Matutino'],
    })
    const [linha] = comoObjetos(leitura)
    expect(leitura.linhas).toHaveLength(1)
    expect(linha).toMatchObject({
      Professor: 'Ana Paula e Silva, Bruno Costa',
      SIAPE: '1111111, 2222222',
      'Aulas/semana': '3',
      Turno: '',
    })
    expect(avisos.join(' ')).toMatch(/viraram uma atribuição só/)
    expect(avisos.join(' ')).toMatch(/não tem o\(s\) turno\(s\) noturno/)
  })
})

describe.skipIf(!banco)('sincronização com o Batcaverna', () => {
  let periodoId
  let turnos
  let dados
  let calendarios
  const original = { url: env.BATCAVERNA_URL, token: env.BATCAVERNA_TOKEN }

  const json = (status, corpo) => new Response(JSON.stringify(corpo), { status })
  // Simula a API: lista de calendários e a oferta de cada um.
  const api = () =>
    vi.fn(async (url) => {
      const caminho = new URL(url).pathname
      if (caminho.endsWith('/integracao/v1/calendarios')) return json(200, calendarios)
      if (caminho.endsWith(`/integracao/v1/calendarios/${dados.calendario.id}/oferta`))
        return json(200, dados)
      return json(404, { message: 'Calendário não encontrado.' })
    })
  const lerTurnos = (v) => (typeof v === 'string' ? JSON.parse(v) : v)

  beforeEach(async () => {
    await limparBanco()
    ;({ periodoId, turnos } = await criarPeriodo('2027.1'))
    env.BATCAVERNA_URL = 'http://batcaverna.teste/api'
    env.BATCAVERNA_TOKEN = 'token-de-teste'
    dados = oferta()
    calendarios = [
      { id: 'cal-2027-2', ano: 2027, semestre: 2, status: 1 },
      { id: 'cal-2027-1-velho', ano: 2027, semestre: 1, status: 0 },
      { id: 'cal-2027-1', ano: 2027, semestre: 1, status: 1 },
    ]
    vi.stubGlobal('fetch', api())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    env.BATCAVERNA_URL = original.url
    env.BATCAVERNA_TOKEN = original.token
  })

  afterAll(async () => {
    await encerrarBanco()
  })

  it('acha o calendário ativo do mesmo ano e semestre e lê a oferta dele, com o token', async () => {
    await previaBatcaverna(periodoId)
    const urls = fetch.mock.calls.map(([url]) => String(url))
    expect(urls).toEqual([
      'http://batcaverna.teste/api/integracao/v1/calendarios',
      'http://batcaverna.teste/api/integracao/v1/calendarios/cal-2027-1/oferta',
    ])
    expect(fetch.mock.calls[0][1].headers['X-Integracao-Token']).toBe('token-de-teste')
  })

  it('cria professores com SIAPE, turmas com turno e uma atribuição por diário', async () => {
    const p = await previaBatcaverna(periodoId)
    const [arquivo] = p.arquivos
    expect(arquivo).toMatchObject({ tipo: 'oferta', arquivo: 'Batcaverna · 2027.1' })
    expect(arquivo.resumo).toMatchObject({ total: 3, criar: 3, rejeitar: 0 })
    expect(arquivo.avisos[0]).toMatch(/sem professor ficaram de fora/)
    expect(p.podeConfirmar).toBe(true)

    await confirmarBatcaverna(periodoId, null)

    const professores = await db('professor').orderBy('nome').select('nome', 'siape')
    expect(professores).toEqual([
      { nome: 'Ana Paula e Silva', siape: '1111111' },
      { nome: 'Bruno Costa', siape: '2222222' },
    ])
    const turmas = await db('turma as t')
      .join('curso as c', 'c.id', 't.curso_id')
      .orderBy('t.codigo')
      .select('t.codigo', 't.turnos_permitidos', 'c.nivel')
    expect(turmas.map((t) => [t.codigo, t.nivel, lerTurnos(t.turnos_permitidos)])).toEqual([
      ['20271.1.ADS.CNT.917.3N', 'superior', [turnos.Noturno]],
      ['20271.1.INF.CNT.1191.1M', 'integrado', [turnos.Matutino]],
    ])
    const atribuicoes = await db('atribuicao as a')
      .join('disciplina as d', 'd.id', 'a.disciplina_id')
      .join('atribuicao_professor as ap', 'ap.atribuicao_id', 'a.id')
      .join('professor as p', 'p.id', 'ap.professor_id')
      .orderBy('d.nome')
      .select('d.nome', 'a.aulas_semanais', 'p.siape')
    expect(atribuicoes).toEqual([
      { nome: 'Banco de Dados', aulas_semanais: 3, siape: '2222222' },
      { nome: 'Lógica de Programação', aulas_semanais: 2, siape: '1111111' },
      { nome: 'Programação Web', aulas_semanais: 4, siape: '1111111' },
    ])
    const [historico] = await db('importacao')
    expect(historico).toMatchObject({ tipo: 'oferta', arquivo: 'Batcaverna · 2027.1', criadas: 3 })
  })

  it('sincronizar de novo atualiza só o que mudou no Batcaverna', async () => {
    await confirmarBatcaverna(periodoId, null)
    expect((await previaBatcaverna(periodoId)).podeConfirmar).toBe(false)

    // Bruno passou a dar Programação Web, que agora tem 5 aulas.
    dados.diarios[0] = { ...dados.diarios[0], aulasSemana: 5, professor: BRUNO }
    const p = await previaBatcaverna(periodoId)
    expect(p.arquivos[0].resumo).toMatchObject({ atualizar: 1, inalterada: 2 })
    const linha = p.arquivos[0].linhas.find((l) => l.situacao === 'atualizar')
    expect(linha.mudancas.map((m) => m.campo)).toEqual(['Aulas semanais', 'Professores'])

    await confirmarBatcaverna(periodoId, null)
    const web = await db('atribuicao as a')
      .join('disciplina as d', 'd.id', 'a.disciplina_id')
      .join('atribuicao_professor as ap', 'ap.atribuicao_id', 'a.id')
      .join('professor as p', 'p.id', 'ap.professor_id')
      .where('d.nome', 'Programação Web')
      .first('a.aulas_semanais', 'p.siape')
    expect(web).toEqual({ aulas_semanais: 5, siape: '2222222' })
    expect(await db('professor').count({ n: '*' }).first()).toEqual({ n: 2 })
  })

  it('reconhece pelo nome o professor cadastrado sem SIAPE e registra o SIAPE', async () => {
    const [anaId] = await db('professor').insert({ nome: 'ANA PAULA E SILVA', siape: null })
    const p = await previaBatcaverna(periodoId)
    const avisos = p.arquivos[0].linhas.flatMap((l) => l.avisos)
    expect(avisos).toContain('O SIAPE 1111111 será registrado para ANA PAULA E SILVA')

    await confirmarBatcaverna(periodoId, null)
    expect(await db('professor').where({ id: anaId }).first('siape')).toEqual({
      siape: '1111111',
    })
    expect(await db('professor').count({ n: '*' }).first()).toEqual({ n: 2 })
  })

  it('reconhece pelo SIAPE o professor com o nome escrito de outro jeito', async () => {
    await db('professor').insert({ nome: 'Ana P. Silva', siape: '1111111' })
    await confirmarBatcaverna(periodoId, null)
    expect(await db('professor').orderBy('nome').pluck('nome')).toEqual([
      'Ana P. Silva',
      'Bruno Costa',
    ])
  })

  it('recusa homônimo cadastrado com outro SIAPE, sem gravar nada', async () => {
    await db('professor').insert({ nome: 'Bruno Costa', siape: '9999999' })
    const p = await previaBatcaverna(periodoId)
    const rejeitada = p.arquivos[0].linhas.find((l) => l.situacao === 'rejeitar')
    expect(rejeitada.erros[0].mensagem).toMatch(/SIAPE 9999999, não 2222222/)
    expect(p.podeConfirmar).toBe(false)
    await expect(confirmarBatcaverna(periodoId, null)).rejects.toMatchObject({ status: 409 })
    expect(await db('atribuicao').count({ n: '*' }).first()).toEqual({ n: 0 })
  })

  it('grava também nas atribuições de um horário escolhido', async () => {
    const versao = await criarVersao(periodoId, { nome: 'Proposta A' })
    const p = await previaBatcaverna(periodoId, { versaoId: versao.id })
    expect(p.horario).toMatchObject({ adicionar: 3 })
    await confirmarBatcaverna(periodoId, null, { versaoId: versao.id })
    expect(
      await db('atribuicao').where({ versao_id: versao.id }).count({ n: '*' }).first()
    ).toEqual({ n: 3 })
  })

  it('explica quando não está configurada, não há calendário ou o Batcaverna falha', async () => {
    env.BATCAVERNA_TOKEN = undefined
    expect(situacaoBatcaverna()).toEqual({ configurada: false })
    await expect(previaBatcaverna(periodoId)).rejects.toMatchObject({ status: 409 })
    env.BATCAVERNA_TOKEN = 'token-de-teste'
    expect(situacaoBatcaverna()).toEqual({ configurada: true })

    calendarios = [{ id: 'cal-2027-2', ano: 2027, semestre: 2, status: 1 }]
    await expect(previaBatcaverna(periodoId)).rejects.toMatchObject({
      status: 404,
      message: 'O Batcaverna não tem o calendário 2027.1',
    })

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json(401, { message: 'Token inválido.' }))
    )
    await expect(previaBatcaverna(periodoId)).rejects.toMatchObject({
      status: 502,
      message: expect.stringMatching(/recusou o token/),
    })

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed')
      })
    )
    await expect(previaBatcaverna(periodoId)).rejects.toMatchObject({ status: 502 })

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json(200, { calendarios: 'x' }))
    )
    await expect(previaBatcaverna(periodoId)).rejects.toMatchObject({
      status: 502,
      message: 'O Batcaverna respondeu num formato inesperado',
    })
  })
})
