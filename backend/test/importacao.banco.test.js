// Importação do período letivo a partir do calendário ativo do Batcaverna.
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest'
import request from 'supertest'
import { criarApp } from '../src/app.js'
import { db, encerrarBanco } from '../src/db/knex.js'
import { turnosDoTexto, nivelSugerido } from '../src/integracao/importacao.js'
import { GESTOR, criarGestor, criarPeriodo, limparBanco } from './ajuda/banco.js'
import { dadosIniciais, iniciarBatcavernaFalso } from './ajuda/batcaverna.js'

const banco = inject('bancoDisponivel')
const lista = (v) => (typeof v === 'string' ? JSON.parse(v) : v)

let bc
let pararBatcaverna
beforeAll(async () => {
  pararBatcaverna = await iniciarBatcavernaFalso(() => bc)
})

afterAll(async () => {
  await pararBatcaverna()
  if (banco) await encerrarBanco()
})

describe('regras da importação', () => {
  it('lê o turno escrito na turma', () => {
    expect(turnosDoTexto('1º ADM (Matutino)')).toEqual(['Matutino'])
    expect(turnosDoTexto('2º ano vespertino ', '2027.1')).toEqual(['Vespertino'])
    expect(turnosDoTexto('Módulo I', 'M1-2027.1')).toBeNull()
  })

  it('sugere o nível do curso', () => {
    expect(nivelSugerido({ descricao: 'Bacharelado em Administração', categoria: 3 })).toBe(
      'superior'
    )
    expect(nivelSugerido({ descricao: 'Proeja - Técnico em Administração', categoria: 1 })).toBe(
      'subsequente'
    )
    expect(nivelSugerido({ descricao: 'Técnico em Administração', categoria: 1 })).toBe('integrado')
  })
})

describe.skipIf(!banco)('importação do período pelo Batcaverna', () => {
  let gestor

  beforeEach(async () => {
    bc = dadosIniciais()
    await limparBanco()
    await criarGestor()
    gestor = request.agent(criarApp())
    await gestor.post('/api/auth/login').send(GESTOR).expect(200)
  })

  it('mostra a prévia sem gravar nada', async () => {
    const previa = (await gestor.post('/api/periodos/importacao/previa').send({}).expect(200)).body
    expect(previa.podeImportar).toBe(true)
    expect(previa.calendario).toMatchObject({ descricao: '2027.1', ano: 2027, semestre: 1 })
    expect(previa.totais).toMatchObject({
      cursosNovos: 2,
      professoresNovos: 3, // Ana, Bia e Dora
      turmas: 3,
      turmasSemTurno: 2,
      diarios: 5,
      diariosSemProfessor: 1,
    })
    const mensagens = previa.avisos.map((a) => a.mensagem).join(' | ')
    expect(mensagens).toMatch(/1 turma\(s\) sem diário ativo/)
    expect(mensagens).toMatch(/1 diário\(s\) sem aulas por semana/)
    expect(mensagens).toMatch(/1 professor\(es\) afastados ou inativos/)
    expect(await db('periodo_letivo').count({ n: '*' }).first()).toEqual({ n: 0 })
  })

  it('importa período, grade, cursos, professores, turmas e diários', async () => {
    // Professor que já existia, com conta de acesso: é ligado pelo SIAPE e guarda cor e carga.
    const [anaId] = await db('professor').insert({
      nome: 'Ana S.',
      siape: '1111111',
      cor: '#123456',
      carga_maxima_semanal: 12,
    })
    const [cursoId] = await db('curso').insert({
      nome: 'Técnico em Informática',
      nivel: 'integrado',
    })

    const res = (await gestor.post('/api/periodos/importacao').send({}).expect(201)).body
    const periodo = await db('periodo_letivo').where({ id: res.periodoId }).first()
    expect(periodo).toMatchObject({ batcaverna_id: 'cal-271', descricao: '2027.1', ano: 2027 })
    expect(periodo.sincronizado_em).not.toBeNull()
    expect(
      await db('turno').where({ periodo_id: res.periodoId }).orderBy('ordem').pluck('nome')
    ).toEqual(['Matutino', 'Vespertino', 'Noturno'])
    expect(
      await db('restricao_config').where({ periodo_id: res.periodoId }).count({ n: '*' }).first()
    ).not.toEqual({ n: 0 })

    const ana = await db('professor').where({ id: anaId }).first()
    expect(ana).toMatchObject({
      batcaverna_id: 'p-ana',
      nome: 'Ana Souza',
      cor: '#123456',
      carga_maxima_semanal: 12,
    })
    expect(await db('professor').orderBy('nome').pluck('nome')).toEqual([
      'Ana Souza',
      'Bia Lima',
      'Dora Alves',
    ])
    expect((await db('curso').where({ id: cursoId }).first()).batcaverna_id).toBe('c-inf')
    expect(await db('curso').where({ batcaverna_id: 'c-ads' }).first()).toMatchObject({
      nivel: 'superior',
    })

    const turmas = await db('turma').orderBy('id')
    expect(turmas.map((t) => t.codigo)).toEqual(['1º ano matutino', 'Módulo I', 'Módulo I (2)'])
    const matutino = await db('turno').where({ nome: 'Matutino' }).first()
    expect(lista(turmas[0].turnos_permitidos)).toEqual([matutino.id])
    expect(turmas[0].turnos_definidos).toBe(1)
    expect(lista(turmas[1].turnos_permitidos)).toHaveLength(3)
    expect(turmas[1].turnos_definidos).toBe(0)

    const diarios = await db('diario').where({ turma_id: turmas[0].id }).orderBy('disciplina')
    expect(diarios.map((d) => [d.disciplina, d.sigla, d.aulas_semanais])).toEqual([
      ['Língua Portuguesa I', 'LPI', 4],
      ['Matemática I', 'MI', 3],
      ['Matemática Instrumental', 'MI2', 2],
    ])
    expect(await db('diario').count({ n: '*' }).first()).toEqual({ n: 5 })
    expect(
      await db('diario_professor')
        .join('diario', 'diario.id', 'diario_professor.diario_id')
        .where('diario.batcaverna_id', 'd1')
        .pluck('professor_id')
    ).toEqual([anaId])
  })

  it('usa o turno da turma no Batcaverna; sem ele, o que estiver no texto', async () => {
    bc.oferta.turmas[0].turno = 'noturno' // o campo vale mais que "matutino" no texto
    bc.oferta.turmas[1].turno = 'integral'
    await gestor.post('/api/periodos/importacao').send({}).expect(201)
    const turnos = new Map((await db('turno')).map((t) => [t.id, t.nome]))
    const nomes = async (id) => {
      const t = await db('turma').where({ batcaverna_id: id }).first()
      return [t.turnos_definidos, lista(t.turnos_permitidos).map((x) => turnos.get(x))]
    }
    expect(await nomes('t1')).toEqual([1, ['Noturno']])
    expect(await nomes('t2')).toEqual([1, ['Matutino', 'Vespertino']])
    expect((await nomes('t3'))[0]).toBe(0) // sem turno lá: turno a definir
  })

  it('bloqueia data invertida, calendário já importado e período com o mesmo nome', async () => {
    bc.oferta.calendario = { ...bc.oferta.calendario, fim: '2026-07-23' }
    const previa = (await gestor.post('/api/periodos/importacao/previa').send({})).body
    expect(previa.podeImportar).toBe(false)
    expect(previa.bloqueios[0]).toMatch(/termina \(2026-07-23\) antes de começar/)
    const recusa = await gestor.post('/api/periodos/importacao').send({}).expect(409)
    expect(recusa.body.detalhes[0].mensagem).toMatch(/antes de começar/)
    expect(await db('periodo_letivo').count({ n: '*' }).first()).toEqual({ n: 0 })

    bc = dadosIniciais()
    await criarPeriodo('2027.1')
    const mesmoNome = (await gestor.post('/api/periodos/importacao/previa').send({})).body
    expect(mesmoNome.bloqueios[0]).toMatch(/Já existe um período 2027.1/)

    await limparBanco()
    await criarGestor()
    await gestor.post('/api/auth/login').send(GESTOR).expect(200)
    await gestor.post('/api/periodos/importacao').send({}).expect(201)
    const outra = (await gestor.post('/api/periodos/importacao/previa').send({})).body
    expect(outra.bloqueios[0]).toMatch(/já foi importado como o período 2027.1/)
  })

  it('pede para escolher quando há mais de um calendário ativo', async () => {
    bc.calendarios.push({ ...bc.calendarios[0], id: 'cal-272', descricao: 'Outro', semestre: 2 })
    const previa = (await gestor.post('/api/periodos/importacao/previa').send({})).body
    expect(previa.escolherCalendario).toBe(true)
    expect(previa.calendariosAtivos.map((c) => c.id)).toEqual(['cal-271', 'cal-272'])
    await gestor.post('/api/periodos/importacao').send({}).expect(409)
    const escolhido = (
      await gestor.post('/api/periodos/importacao/previa').send({ calendarioId: 'cal-271' })
    ).body
    expect(escolhido.podeImportar).toBe(true)
    await gestor
      .post('/api/periodos/importacao/previa')
      .send({ calendarioId: 'nao-existe' })
      .expect(409)
  })

  it('avisa quando o Batcaverna não tem calendário ativo', async () => {
    bc.calendarios = []
    const res = await gestor.post('/api/periodos/importacao/previa').send({}).expect(409)
    expect(res.body.erro).toMatch(/não tem calendário ativo/)
  })
})
