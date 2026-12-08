// Sincronização com o Batcaverna: cada diário vira uma atribuição.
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

const ADS = { id: 'c1', nome: 'Tecnologia em Análise e Desenvolvimento de Sistemas', categoria: 2 }
const INFO = { id: 'c2', nome: 'Técnico em Informática', categoria: 1 }

let n = 0
const diario = (turma, curso, disciplina, aulasSemana, professor) => ({
  id: `d${++n}`,
  disciplina,
  carga: aulasSemana * 20,
  aulasSemana,
  turma: { id: `t-${turma}`, codigo: turma, descricao: '' },
  curso,
  professor,
})
const ANA = { siape: '1111111', nome: 'Ana Paula e Silva' }
const BRUNO = { siape: '2222222', nome: 'Bruno Costa' }

const DIARIOS = () => [
  diario('20271.1.ADS.CNT.917.3N', ADS, 'Programação Web', 4, ANA),
  diario('20271.1.ADS.CNT.917.3N', ADS, 'Banco de Dados', 3, BRUNO),
  diario('20271.1.INF.CNT.1191.1M', INFO, 'Lógica de Programação', 2, ANA),
  diario('20271.1.INF.CNT.1191.1M', INFO, 'Física I', 2, null),
]

describe('conversão dos diários em linhas de oferta', () => {
  it('lê série e turno no fim do código da turma', () => {
    expect(lerCodigoDaTurma('20261.1.TDS.CNT.1191.1N')).toEqual({ serie: 1, turno: 'N' })
    expect(lerCodigoDaTurma('20261.1.ADS.CNT.917.3m')).toEqual({ serie: 3, turno: 'M' })
    expect(lerCodigoDaTurma('Turma A')).toEqual({ serie: null, turno: null })
  })

  it('monta uma planilha de oferta e deixa de fora os diários sem professor', () => {
    const { leitura, avisos } = diariosParaOferta(
      { diarios: DIARIOS() },
      { periodo: '2027.1', turnos: ['Matutino', 'Vespertino', 'Noturno'] }
    )
    expect(detectarTipo(leitura.cabecalhos)).toBe('oferta')
    expect(leitura.linhas).toHaveLength(3)
    const [web, , logica] = leitura.linhas.map((l) =>
      Object.fromEntries(leitura.cabecalhos.map((c, i) => [c, l.valores[i]]))
    )
    expect(web).toMatchObject({
      Semestre: '2027.1',
      Turma: '20271.1.ADS.CNT.917.3N',
      Período: '3º período',
      'Aulas/semana': '4',
      Professor: 'Ana Paula e Silva',
      SIAPE: '1111111',
      Turno: 'noturno',
    })
    expect(logica).toMatchObject({ Período: '1º ano', Turno: 'matutino' })
    expect(avisos).toHaveLength(1)
    expect(avisos[0]).toMatch(/1 diário\(s\) do Batcaverna ainda sem professor/)
  })

  it('junta a mesma disciplina repetida na turma e avisa turno que o período não tem', () => {
    const { leitura, avisos } = diariosParaOferta(
      {
        diarios: [
          diario('20271.1.ADS.CNT.917.3N', ADS, 'TCC', 2, ANA),
          diario('20271.1.ADS.CNT.917.3N', ADS, 'TCC', 3, BRUNO),
        ],
      },
      { periodo: '2027.1', turnos: ['Matutino'] }
    )
    expect(leitura.linhas).toHaveLength(1)
    const valores = leitura.linhas[0].valores
    expect(valores).toContain('Ana Paula e Silva, Bruno Costa')
    expect(valores).toContain('1111111, 2222222')
    expect(valores).toContain('3')
    expect(valores).toContain('') // turno em branco
    expect(avisos.join(' ')).toMatch(/viraram uma atribuição só/)
    expect(avisos.join(' ')).toMatch(/não tem o\(s\) turno\(s\) noturno/)
  })
})

describe.skipIf(!banco)('sincronização com o Batcaverna', () => {
  let periodoId
  let turnos
  let resposta
  const original = { url: env.BATCAVERNA_URL, chave: env.BATCAVERNA_CHAVE }

  const responder = (status, corpo) =>
    vi.fn(async () => new Response(JSON.stringify(corpo), { status }))
  const lerTurnos = (v) => (typeof v === 'string' ? JSON.parse(v) : v)

  beforeEach(async () => {
    await limparBanco()
    ;({ periodoId, turnos } = await criarPeriodo('2027.1'))
    env.BATCAVERNA_URL = 'http://batcaverna.teste/api'
    env.BATCAVERNA_CHAVE = 'chave-de-teste'
    resposta = { calendario: { descricao: '2027.1' }, diarios: DIARIOS() }
    vi.stubGlobal('fetch', responder(200, resposta))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    env.BATCAVERNA_URL = original.url
    env.BATCAVERNA_CHAVE = original.chave
  })

  afterAll(async () => {
    await encerrarBanco()
  })

  it('busca os diários do calendário com o nome do período, enviando a chave', async () => {
    await previaBatcaverna(periodoId)
    const [url, opcoes] = fetch.mock.calls[0]
    expect(String(url)).toBe(
      'http://batcaverna.teste/api/integracao/gradeif/diarios?periodo=2027.1'
    )
    expect(opcoes.headers['X-Chave-Integracao']).toBe('chave-de-teste')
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
      .select('t.codigo', 't.turnos_permitidos', 't.turnos_definidos', 'c.nivel')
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
    resposta.diarios[0] = { ...resposta.diarios[0], aulasSemana: 5, professor: BRUNO }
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

  it('explica quando a sincronização não está configurada ou o Batcaverna falha', async () => {
    env.BATCAVERNA_CHAVE = undefined
    expect(situacaoBatcaverna()).toEqual({ configurada: false })
    await expect(previaBatcaverna(periodoId)).rejects.toMatchObject({ status: 409 })

    env.BATCAVERNA_CHAVE = 'chave-de-teste'
    vi.stubGlobal(
      'fetch',
      responder(404, { message: 'Calendário 2027.1 não encontrado no Batcaverna.' })
    )
    await expect(previaBatcaverna(periodoId)).rejects.toMatchObject({
      status: 404,
      message: 'Calendário 2027.1 não encontrado no Batcaverna.',
    })

    vi.stubGlobal('fetch', responder(401, { message: 'Chave de integração inválida.' }))
    await expect(previaBatcaverna(periodoId)).rejects.toMatchObject({ status: 502 })

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed')
      })
    )
    await expect(previaBatcaverna(periodoId)).rejects.toMatchObject({ status: 502 })

    vi.stubGlobal('fetch', responder(200, { diarios: 'x' }))
    await expect(previaBatcaverna(periodoId)).rejects.toMatchObject({
      status: 502,
      message: 'O Batcaverna respondeu num formato inesperado',
    })
  })
})
