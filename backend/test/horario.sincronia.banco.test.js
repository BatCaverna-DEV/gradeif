// Sincronizar um horário com a oferta: o horário assume os diários e a
// disponibilidade da oferta do período, mesmo que isso mexa na grade.
import { afterAll, beforeEach, describe, expect, inject, it } from 'vitest'
import request from 'supertest'
import { db, encerrarBanco } from '../src/db/knex.js'
import { criarApp } from '../src/app.js'
import { GESTOR, criarGestor, criarPeriodo, limparBanco } from './ajuda/banco.js'
import { criarCenario } from './ajuda/cenario.js'

const banco = inject('bancoDisponivel')

describe.skipIf(!banco)('sincronizar horário com a oferta', () => {
  const app = criarApp()
  let periodo
  let agente
  let versaoId
  let url

  const oferta = (turma, sigla) =>
    db('diario as d')
      .join('turma as t', 't.id', 'd.turma_id')
      .where({ 't.codigo': turma, 'd.sigla': sigla })
      .whereNull('d.versao_id')
      .first('d.*')
  const doHorario = (turma, sigla) =>
    db('diario as d')
      .join('turma as t', 't.id', 'd.turma_id')
      .where({ 't.codigo': turma, 'd.sigla': sigla, 'd.versao_id': versaoId })
      .first('d.*')
  const tempos = () => db('horario').where({ turno_id: periodo.turnos.Matutino }).orderBy('id')
  async function aula(diarioId, horarioId, extra = {}) {
    const [id] = await db('aula').insert({
      versao_id: versaoId,
      diario_id: diarioId,
      horario_id: horarioId,
      ...extra,
    })
    return id
  }

  beforeEach(async () => {
    await limparBanco()
    periodo = await criarPeriodo()
    await criarCenario(periodo.periodoId)
    await criarGestor()
    agente = request.agent(app)
    await agente.post('/api/auth/login').send(GESTOR).expect(200)
    versaoId = (
      await agente
        .post(`/api/periodos/${periodo.periodoId}/versoes`)
        .send({ nome: 'H1' })
        .expect(201)
    ).body.id
    url = `/api/periodos/${periodo.periodoId}/versoes/${versaoId}/diarios/sincronizacao`
  })

  afterAll(async () => {
    await encerrarBanco()
  })

  it('horário igual à oferta: nada a mudar', async () => {
    const p = (await agente.post(`${url}/previa`).expect(200)).body
    expect(p.diarios).toEqual({ alterar: [], entrar: [], sair: [] })
    expect(p.disponibilidade).toEqual({ entram: 0, saem: 0 })
  })

  it('assume os diários da oferta, mexendo na grade', async () => {
    const [t1, t2, t3] = await tempos()
    const mat = await doHorario('INF1M', 'MAT1')
    const prog = await doHorario('INF1M', 'PROG1')
    const fixa = await aula(mat.id, t1.id, { fixada: true })
    await aula(mat.id, t2.id)
    await aula(mat.id, t3.id)
    await aula(prog.id, t1.id)

    // Na oferta: MAT1 passa a ter 1 aula e só o Bruno; PROG1 sai da oferta; entra FIS1.
    const matO = await oferta('INF1M', 'MAT1')
    const bruno = (await db('professor').where({ siape: '2222222' }).first()).id
    await db('diario').where({ id: matO.id }).update({ aulas_semanais: 1, tamanho_bloco: 1 })
    await db('diario_professor').where({ diario_id: matO.id }).delete()
    await db('diario_professor').insert({ diario_id: matO.id, professor_id: bruno })
    await db('diario')
      .where({ id: (await oferta('INF1M', 'PROG1')).id })
      .delete()
    const [fis] = await db('diario').insert({
      periodo_id: periodo.periodoId,
      turma_id: matO.turma_id,
      disciplina: 'Física I',
      sigla: 'FIS1',
      tipo_ambiente: 'sala',
      aulas_semanais: 2,
      tamanho_bloco: 1,
    })
    await db('diario_professor').insert({ diario_id: fis, professor_id: bruno })

    const p = (await agente.post(`${url}/previa`).expect(200)).body
    expect(p.diarios.alterar).toEqual([
      expect.objectContaining({
        sigla: 'MAT1',
        diferencas: ['aulas', 'bloco', 'professores'],
        aulasNaGrade: 3,
        aulasSaem: 2,
        aulasRevisar: 1,
      }),
    ])
    expect(p.diarios.entrar).toEqual([expect.objectContaining({ sigla: 'FIS1' })])
    expect(p.diarios.sair).toEqual([expect.objectContaining({ sigla: 'PROG1', aulas: 1 })])
    expect(p.totais).toEqual({ aulasSaem: 3, aulasRevisar: 1 })

    const r = (await agente.post(url).send({ disponibilidade: false }).expect(200)).body
    expect(r.diarios).toMatchObject({
      alterados: 1,
      adicionados: 1,
      removidos: 1,
      aulasRemovidas: 3,
      aulasMarcadas: 1,
    })
    expect(r.disponibilidade).toBeNull()

    const novo = await doHorario('INF1M', 'MAT1')
    expect(novo).toMatchObject({ aulas_semanais: 1, tamanho_bloco: 1 })
    expect(
      await db('diario_professor').where({ diario_id: novo.id }).pluck('professor_id')
    ).toEqual([bruno])
    // Fica a aula fixada, marcada para revisar.
    expect(await db('aula').where({ diario_id: novo.id }).select('id', 'revisar')).toEqual([
      { id: fixa, revisar: 1 },
    ])
    expect(await doHorario('INF1M', 'PROG1')).toBeUndefined()
    expect(await doHorario('INF1M', 'FIS1')).toBeTruthy()

    // Depois disso, o horário está igual à oferta.
    const depois = (await agente.post(`${url}/previa`).expect(200)).body
    expect(depois.diarios).toEqual({ alterar: [], entrar: [], sair: [] })
  })

  it('liga pelo id do Batcaverna mesmo com a sigla trocada', async () => {
    const matO = await oferta('INF1M', 'MAT1')
    await db('diario').where({ id: matO.id }).update({ batcaverna_id: 'd-mat' })
    await db('diario')
      .where({ id: (await doHorario('INF1M', 'MAT1')).id })
      .update({ batcaverna_id: 'd-mat', sigla: 'MATEM' })
    const [t1] = await tempos()
    const aulaId = await aula((await doHorario('INF1M', 'MATEM')).id, t1.id)

    const p = (await agente.post(`${url}/previa`).expect(200)).body
    expect(p.diarios.alterar).toEqual([
      expect.objectContaining({ sigla: 'MATEM', novaSigla: 'MAT1', diferencas: ['sigla'] }),
    ])
    expect(p.diarios.sair).toEqual([])
    await agente.post(url).send({}).expect(200)
    expect((await db('aula').where({ id: aulaId }).first()).diario_id).toBe(
      (await doHorario('INF1M', 'MAT1')).id
    )
  })

  it('troca a disponibilidade do horário pela da oferta', async () => {
    const [t1, t2] = await tempos()
    const ana = (await db('professor').where({ siape: '1111111' }).first()).id
    const base = { periodo_id: periodo.periodoId, tipo_recurso: 'professor', recurso_id: ana }
    await db('indisponibilidade').insert({ ...base, versao_id: versaoId, horario_id: t1.id })
    await db('indisponibilidade').insert({ ...base, versao_id: null, horario_id: t2.id })

    const p = (await agente.post(`${url}/previa`).expect(200)).body
    expect(p.disponibilidade).toEqual({ entram: 1, saem: 1 })
    const r = (await agente.post(url).send({ diarios: false }).expect(200)).body
    expect(r.diarios).toBeNull()
    expect(r.disponibilidade).toEqual({ entram: 1, saem: 1, total: 1 })
    expect(
      await db('indisponibilidade').where({ versao_id: versaoId }).pluck('horario_id')
    ).toEqual([t2.id])
  })

  it('não sincroniza horário publicado nem sem escolher o que', async () => {
    await agente.post(url).send({ diarios: false, disponibilidade: false }).expect(400)
    await db('versao_grade').where({ id: versaoId }).update({ publicada: true })
    await agente.post(`${url}/previa`).expect(409)
    await agente.post(url).send({}).expect(409)
  })
})
