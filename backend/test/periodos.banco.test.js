// F1-14 — Salvar de novo a grade horária preserva turnos e horários existentes.
import { afterAll, beforeEach, describe, expect, inject, it } from 'vitest'
import request from 'supertest'
import { criarApp } from '../src/app.js'
import { db, encerrarBanco } from '../src/db/knex.js'
import { definirGradeHoraria, excluirTurno, obterGradeHoraria } from '../src/servicos/periodos.js'
import { GESTOR, criarGestor, criarPeriodo, limparBanco } from './ajuda/banco.js'
import { criarCenario } from './ajuda/cenario.js'

const banco = inject('bancoDisponivel')

// A grade criada por criarPeriodo, no formato que a tela envia.
const GRADE = {
  dias: [1, 2, 3, 4, 5],
  turnos: [
    {
      nome: 'Matutino',
      tempos: [
        { horaInicio: '07:00', horaFim: '07:50' },
        { horaInicio: '07:50', horaFim: '08:40' },
      ],
    },
    {
      nome: 'Vespertino',
      tempos: [
        { horaInicio: '13:00', horaFim: '13:50' },
        { horaInicio: '13:50', horaFim: '14:40' },
      ],
    },
    {
      nome: 'Noturno',
      tempos: [
        { horaInicio: '18:30', horaFim: '19:20' },
        { horaInicio: '19:20', horaFim: '20:10' },
      ],
    },
  ],
}

const copia = () => structuredClone(GRADE)

describe.skipIf(!banco)('grade horária do período', () => {
  let periodo

  beforeEach(async () => {
    await limparBanco()
    periodo = await criarPeriodo()
  })

  it('salvar de novo mantém os ids e só ajusta o que mudou', async () => {
    const antes = await obterGradeHoraria(periodo.periodoId)
    const [indisponivel] = antes.horarios
    await db('indisponibilidade').insert({
      periodo_id: periodo.periodoId,
      tipo_recurso: 'professor',
      recurso_id: 1,
      horario_id: indisponivel.id,
    })

    const grade = copia()
    grade.turnos[0].tempos[0].horaFim = '07:45' // muda um horário
    grade.turnos[0].tempos.push({ horaInicio: '08:40', horaFim: '09:30' }) // acrescenta um tempo
    const depois = await definirGradeHoraria(periodo.periodoId, grade)

    expect(depois.turnos.map((t) => t.id)).toEqual(antes.turnos.map((t) => t.id))
    const idsAntes = antes.horarios.map((h) => h.id)
    expect(depois.horarios.filter((h) => idsAntes.includes(h.id))).toHaveLength(idsAntes.length)
    expect(depois.horarios).toHaveLength(35) // 30 + 1 tempo novo em 5 dias
    expect(depois.horarios.find((h) => h.id === indisponivel.id).horaFim).toBe('07:45')
    expect(await db('indisponibilidade').count({ n: '*' }).first()).toEqual({ n: 1 })
  })

  it('tirar um dia remove só os horários daquele dia', async () => {
    const grade = copia()
    grade.dias = [1, 2, 3, 4]
    const depois = await definirGradeHoraria(periodo.periodoId, grade)
    expect(depois.dias).toEqual([1, 2, 3, 4])
    expect(depois.horarios).toHaveLength(24)
  })

  it('recusa remover ou renomear turno usado por turma', async () => {
    await criarCenario(periodo.periodoId) // INF1V usa o Vespertino
    const grade = copia()
    grade.turnos = grade.turnos.filter((t) => t.nome !== 'Vespertino')
    await expect(definirGradeHoraria(periodo.periodoId, grade)).rejects.toMatchObject({
      status: 409,
      message:
        'O turno Vespertino é usado pelas turmas INF1V; ajuste-as antes de removê-lo ou renomeá-lo',
    })
    expect((await obterGradeHoraria(periodo.periodoId)).turnos).toHaveLength(3)
  })

  it('com horários criados, só aceita acrescentar turnos', async () => {
    await db('versao_grade').insert({ periodo_id: periodo.periodoId, nome: 'Horário 1' })
    const antes = await obterGradeHoraria(periodo.periodoId)

    // Turno do superior: aulas de 1 h no mesmo período do Noturno.
    const comSuperior = copia()
    comSuperior.turnos.push({
      nome: 'Superior Noturno',
      tempos: [
        { horaInicio: '18:30', horaFim: '19:30' },
        { horaInicio: '19:30', horaFim: '20:30' },
      ],
    })
    const depois = await definirGradeHoraria(periodo.periodoId, comSuperior)
    expect(depois.turnos.map((t) => t.nome)).toEqual([
      'Matutino',
      'Vespertino',
      'Noturno',
      'Superior Noturno',
    ])
    expect(depois.turnos.slice(0, 3).map((t) => t.id)).toEqual(antes.turnos.map((t) => t.id))
    expect(depois.horarios).toHaveLength(40)
    const idsAntes = antes.horarios.map((h) => h.id)
    expect(depois.horarios.filter((h) => idsAntes.includes(h.id))).toHaveLength(30)

    // Salvar de novo sem mudar nada também passa.
    await definirGradeHoraria(periodo.periodoId, comSuperior)

    const recusa = (grade, motivo) =>
      expect(definirGradeHoraria(periodo.periodoId, grade)).rejects.toMatchObject({
        status: 409,
        message: `Este período já tem horários: só é possível acrescentar turnos novos. ${motivo}`,
      })
    const outroTempo = structuredClone(comSuperior)
    outroTempo.turnos[0].tempos[0].horaFim = '07:45'
    await recusa(outroTempo, 'Os tempos do turno Matutino não podem mudar.')
    const semTurno = structuredClone(comSuperior)
    semTurno.turnos.splice(1, 1)
    await recusa(semTurno, 'O turno Vespertino não pode ser removido nem renomeado.')
    const semDia = structuredClone(comSuperior)
    semDia.dias = [1, 2, 3, 4]
    await recusa(semDia, 'Os dias letivos não podem mudar.')
    const outroSuperior = structuredClone(comSuperior)
    outroSuperior.turnos[3].tempos.pop()
    await recusa(outroSuperior, 'Os tempos do turno Superior Noturno não podem mudar.')
    expect((await obterGradeHoraria(periodo.periodoId)).horarios).toHaveLength(40)
  })

  it('remove turno sem turmas e recusa nomes repetidos', async () => {
    const semNoturno = copia()
    semNoturno.turnos.pop()
    expect((await definirGradeHoraria(periodo.periodoId, semNoturno)).turnos).toHaveLength(2)

    const repetida = copia()
    repetida.turnos[1].nome = 'matutino'
    await expect(definirGradeHoraria(periodo.periodoId, repetida)).rejects.toMatchObject({
      status: 400,
    })
  })

  it('exclui um turno, mesmo com horários criados', async () => {
    await db('versao_grade').insert({ periodo_id: periodo.periodoId, nome: 'Horário 1' })
    const antes = await obterGradeHoraria(periodo.periodoId)
    const noturno = antes.turnos.find((t) => t.nome === 'Noturno')

    await excluirTurno(periodo.periodoId, noturno.id)

    const depois = await obterGradeHoraria(periodo.periodoId)
    expect(depois.turnos.map((t) => t.nome)).toEqual(['Matutino', 'Vespertino'])
    expect(depois.horarios).toHaveLength(20)
  })

  it('recusa excluir turno usado por turma, de outro período ou o último', async () => {
    await criarCenario(periodo.periodoId) // INF1V usa o Vespertino
    const { turnos } = await obterGradeHoraria(periodo.periodoId)
    const vespertino = turnos.find((t) => t.nome === 'Vespertino')
    await expect(excluirTurno(periodo.periodoId, vespertino.id)).rejects.toMatchObject({
      status: 409,
      message: 'O turno Vespertino é usado pelas turmas INF1V; ajuste-as antes de excluí-lo',
    })

    const outro = await criarPeriodo('2027.2')
    await expect(excluirTurno(outro.periodoId, vespertino.id)).rejects.toMatchObject({
      status: 404,
    })

    const { turnos: doOutro } = await obterGradeHoraria(outro.periodoId)
    await excluirTurno(outro.periodoId, doOutro[0].id)
    await excluirTurno(outro.periodoId, doOutro[1].id)
    await expect(excluirTurno(outro.periodoId, doOutro[2].id)).rejects.toMatchObject({
      status: 409,
      message: 'O período precisa ter ao menos um turno',
    })
  })
})

describe.skipIf(!banco)('período letivo', () => {
  let gestor

  beforeEach(async () => {
    await limparBanco()
    await criarGestor()
    gestor = request.agent(criarApp())
    await gestor.post('/api/auth/login').send(GESTOR).expect(200)
  })

  it('não cria período à mão: ele vem do Batcaverna', async () => {
    await gestor
      .post('/api/periodos')
      .send({
        descricao: '2027.2',
        ano: 2027,
        semestre: 2,
        inicio: '2027-08-02',
        fim: '2027-12-17',
      })
      .expect(404)
  })

  it('só muda a situação; os outros campos são do Batcaverna', async () => {
    const { periodoId } = await criarPeriodo('2027.1')
    const editado = (
      await gestor.put(`/api/periodos/${periodoId}`).send({ situacao: 'publicado' }).expect(200)
    ).body
    expect(editado).toMatchObject({
      descricao: '2027.1',
      situacao: 'publicado',
      batcavernaId: null,
    })
    await gestor.put(`/api/periodos/${periodoId}`).send({ descricao: 'Outro' }).expect(400)
  })
})

afterAll(async () => {
  if (banco) await encerrarBanco()
})
