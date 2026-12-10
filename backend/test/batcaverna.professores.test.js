// Sincronização de professores com o Batcaverna (GET /integracao/v1/professores).
import { afterAll, afterEach, beforeEach, describe, expect, inject, it, vi } from 'vitest'
import request from 'supertest'
import { criarApp } from '../src/app.js'
import { env } from '../src/config/env.js'
import { db, encerrarBanco } from '../src/db/knex.js'
import { classificarProfessores } from '../src/integracao/professores.js'
import * as servico from '../src/servicos/batcaverna.js'
import { GESTOR, criarGestor, criarPeriodo, limparBanco } from './ajuda/banco.js'

const banco = inject('bancoDisponivel')

const ext = (id, nome, siape, status = 1, email = null) => ({
  id,
  nome,
  siape,
  email,
  status,
  tipo: 1,
})
const loc = (id, nome, siape, extra = {}) => ({
  id,
  nome,
  siape,
  email: null,
  ativo: true,
  atribuicoes: 0,
  ...extra,
})
const por = (linhas, externoId) => linhas.find((l) => l.externoId === externoId)

describe('classificação dos professores', () => {
  it('acha pelo SIAPE e atualiza nome e e-mail, ignorando espaços, maiúsculas e acentos', () => {
    const { linhas } = classificarProfessores(
      [
        ext('a', ' Ana  Paula ', '1111111', 1, ' ANA@ifma.edu.br '),
        ext('b', 'BRUNO COSTA', '2222222'),
        ext('c', 'Carla Dias Souza', '3333333'),
      ],
      [
        loc(1, 'Ana Paula', '1111111'),
        loc(2, 'Bruno Costa', '2222222'),
        loc(3, 'Carla Dias', '3333333'),
      ]
    )
    expect(por(linhas, 'a')).toMatchObject({
      situacao: 'atualizar',
      mudancas: [{ campo: 'E-mail', de: '', para: 'ana@ifma.edu.br' }],
    })
    expect(por(linhas, 'b').situacao).toBe('inalterada')
    expect(por(linhas, 'c').mudancas).toEqual([
      { campo: 'Nome', chaveCampo: 'nome', de: 'Carla Dias', para: 'Carla Dias Souza' },
    ])
  })

  it('acha pelo nome e corrige o SIAPE ausente ou provisório', () => {
    const { linhas } = classificarProfessores(
      [ext('a', 'Ana Paula', '1111111'), ext('b', 'Bruno Costa', '2222222')],
      [loc(1, 'Ana Paula', null), loc(2, 'Bruno Costa', '00000001')]
    )
    expect(por(linhas, 'a').mudancas).toEqual([
      { campo: 'SIAPE', chaveCampo: 'siape', de: '', para: '1111111' },
    ])
    expect(por(linhas, 'b').registro).toEqual({ id: 2, siape: '2222222' })
    expect(por(linhas, 'b').avisos.join()).toMatch(/Achado pelo nome/)
  })

  it('cria só os ativos sem par e lista os demais', () => {
    const { linhas, avisos } = classificarProfessores(
      [ext('a', 'Nova Pessoa', '4444444'), ext('b', 'Afastada', '5555555', 2)],
      [loc(1, 'Só Aqui', '9999999')]
    )
    expect(linhas.map((l) => [l.externoId, l.situacao])).toEqual([['a', 'criar']])
    expect(avisos.join('\n')).toMatch(/1 professor\(es\) afastado.*Afastada \(afastado\)/)
    expect(avisos.join('\n')).toMatch(/1 professor\(es\) ativo\(s\) do GradeIF .*Só Aqui/)
  })

  it('propõe desativar e reativar, desmarcado, avisando das atribuições', () => {
    const { linhas } = classificarProfessores(
      [ext('a', 'Ana', '1111111', 3), ext('b', 'Bruno', '2222222', 1)],
      [loc(1, 'Ana', '1111111', { atribuicoes: 3 }), loc(2, 'Bruno', '2222222', { ativo: false })]
    )
    expect(por(linhas, 'a')).toMatchObject({
      situacao: 'atualizar',
      sugerida: false,
      registro: { id: 1, ativo: false },
    })
    expect(por(linhas, 'a').avisos.join()).toMatch(/3 atribuição/)
    expect(por(linhas, 'b')).toMatchObject({ sugerida: false, registro: { id: 2, ativo: true } })
  })

  it('rejeita SIAPE de outro professor, homônimos e SIAPE repetido', () => {
    const { linhas } = classificarProfessores(
      [
        ext('a', 'Ana', '2222222'),
        ext('b', 'Carla', '3333333'),
        ext('c', 'Duda', '4444444'),
        ext('d', 'Duda Outra', '4444444'),
      ],
      [
        loc(1, 'Ana', '1111111'),
        loc(2, 'Bruno', '2222222'),
        loc(3, 'Carla', null),
        loc(4, 'Carla', null),
      ]
    )
    // "Ana" tem o SIAPE do Bruno: é o Bruno que casa pelo SIAPE (nome muda).
    expect(por(linhas, 'a').registro).toEqual({ id: 2, nome: 'Ana' })
    expect(por(linhas, 'b').erros[0].mensagem).toMatch(/2 professores chamados "Carla"/)
    expect(por(linhas, 'c').situacao).toBe('criar')
    expect(por(linhas, 'd').erros[0].mensagem).toMatch(/SIAPE 4444444 repetido/)
  })

  it('o SIAPE decide: renomeia quem tem o SIAPE e cria o homônimo, com aviso', () => {
    const { linhas } = classificarProfessores(
      [ext('a', 'Ana', '1111111'), ext('b', 'Bia', '2222222')],
      [loc(1, 'Ana', '0000001'), loc(2, 'Bia', '1111111')]
    )
    // "Ana" (1111111) casa pelo SIAPE com a Bia do GradeIF. A Bia de lá não pode
    // casar com ela pelo nome: vira cadastro novo, avisando do homônimo.
    expect(por(linhas, 'a').registro).toEqual({ id: 2, nome: 'Ana' })
    expect(por(linhas, 'b').situacao).toBe('criar')
    expect(por(linhas, 'b').avisos.join()).toMatch(/Já há "Bia" no GradeIF/)
  })
})

describe.skipIf(!banco)('sincronização de professores no banco', () => {
  let periodoId
  let externos
  const original = { url: env.BATCAVERNA_URL, token: env.BATCAVERNA_TOKEN }

  beforeEach(async () => {
    await limparBanco()
    ;({ periodoId } = await criarPeriodo('2027.1'))
    env.BATCAVERNA_URL = 'http://batcaverna.teste/api'
    env.BATCAVERNA_TOKEN = 'token-de-teste'
    externos = [
      ext('a', 'Ana Paula e Silva', '1111111', 1, 'ana@ifma.edu.br'),
      ext('b', 'Bruno Costa', '2222222'),
      ext('c', 'Carla Dias', '3333333', 3),
    ]
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        if (new URL(url).pathname.endsWith('/integracao/v1/professores'))
          return new Response(JSON.stringify(externos), { status: 200 })
        return new Response('{}', { status: 404 })
      })
    )
    await db('professor').insert([
      { nome: 'Ana Paula', siape: '00000001', carga_maxima_semanal: 16 },
      { nome: 'Carla Dias', siape: '3333333', carga_maxima_semanal: 20 },
    ])
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    env.BATCAVERNA_URL = original.url
    env.BATCAVERNA_TOKEN = original.token
  })

  afterAll(async () => {
    await encerrarBanco()
  })

  it('mostra a prévia e grava só as linhas marcadas, com histórico', async () => {
    const p = await servico.previaProfessores(periodoId)
    const linhas = p.arquivos[0].linhas
    expect(linhas.map((l) => [l.externoId, l.situacao, l.sugerida])).toEqual([
      // "Ana Paula e Silva" não casa pelo nome com "Ana Paula": vira cadastro novo.
      ['a', 'criar', undefined],
      ['b', 'criar', undefined],
      ['c', 'atualizar', false],
    ])
    expect(linhas[0].registro).toBeUndefined()

    await servico.confirmarProfessoresDoBatcaverna(periodoId, null, ['b'])
    const ps = await db('professor').orderBy('nome').select('nome', 'siape', 'ativo')
    expect(ps).toEqual([
      { nome: 'Ana Paula', siape: '00000001', ativo: 1 },
      { nome: 'Bruno Costa', siape: '2222222', ativo: 1 },
      { nome: 'Carla Dias', siape: '3333333', ativo: 1 },
    ])
    const hist = await db('importacao').first()
    expect(hist).toMatchObject({ tipo: 'professores', criadas: 1, atualizadas: 0 })

    await servico.confirmarProfessoresDoBatcaverna(periodoId, null, ['c'])
    expect((await db('professor').where({ siape: '3333333' }).first()).ativo).toBe(0)
  })

  it('corrige o SIAPE provisório achado pelo nome e mantém a carga do GradeIF', async () => {
    externos[0].nome = 'Ana Paula'
    await servico.confirmarProfessoresDoBatcaverna(periodoId, null, ['a'])
    const ana = await db('professor').where({ nome: 'Ana Paula' }).first()
    expect(ana).toMatchObject({
      siape: '1111111',
      email: 'ana@ifma.edu.br',
      carga_maxima_semanal: 16,
    })
  })

  it('recusa gravar sem linha marcada', async () => {
    await expect(servico.confirmarProfessoresDoBatcaverna(periodoId, null, [])).rejects.toThrow(
      /Nenhuma linha marcada/
    )
  })

  it('pelas rotas: prévia e gravação das linhas marcadas, só para gestor', async () => {
    const app = criarApp()
    await request(app).post(`/api/periodos/${periodoId}/batcaverna/professores/previa`).expect(401)
    await criarGestor()
    const agente = request.agent(app)
    await agente.post('/api/auth/login').send(GESTOR).expect(200)
    const { body } = await agente
      .post(`/api/periodos/${periodoId}/batcaverna/professores/previa`)
      .expect(200)
    expect(body.arquivos[0].resumo).toMatchObject({ criar: 2, atualizar: 1 })
    await agente
      .post(`/api/periodos/${periodoId}/batcaverna/professores`)
      .send({ escolhidas: ['a', 'b'] })
      .expect(201)
    expect(await db('professor').count('* as n').first()).toEqual({ n: 4 })
    await agente
      .post(`/api/periodos/${periodoId}/batcaverna/professores`)
      .send({ escolhidas: 'a' })
      .expect(400)
  })
})
