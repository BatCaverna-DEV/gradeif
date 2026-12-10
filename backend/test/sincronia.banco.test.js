// Sincronização de um período importado com o Batcaverna.
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest'
import request from 'supertest'
import { criarApp } from '../src/app.js'
import { db, encerrarBanco } from '../src/db/knex.js'
import { copiarDiarios } from '../src/servicos/versoes.js'
import { GESTOR, criarGestor, criarPeriodo, limparBanco } from './ajuda/banco.js'
import { dadosIniciais, iniciarBatcavernaFalso } from './ajuda/batcaverna.js'

const banco = inject('bancoDisponivel')

let bc
let pararBatcaverna
beforeAll(async () => {
  pararBatcaverna = await iniciarBatcavernaFalso(() => bc)
})

afterAll(async () => {
  await pararBatcaverna()
  if (banco) await encerrarBanco()
})

const diarioDe = (batcavernaId) =>
  db('diario').where({ batcaverna_id: batcavernaId }).whereNull('versao_id').first()
const professoresDo = async (batcavernaId) =>
  db('diario_professor')
    .join('professor', 'professor.id', 'diario_professor.professor_id')
    .where('diario_professor.diario_id', (await diarioDe(batcavernaId)).id)
    .orderBy('professor.nome')
    .pluck('professor.nome')
const textos = (previa) => previa.grupos.flatMap((g) => g.mudancas.map((m) => m.texto))

describe.skipIf(!banco)('sincronização com o Batcaverna', () => {
  let gestor
  let periodoId
  const previa = async () =>
    (await gestor.post(`/api/periodos/${periodoId}/sincronizacao/previa`).send({}).expect(200)).body
  const sincronizar = async (escolhidas = []) =>
    (await gestor.post(`/api/periodos/${periodoId}/sincronizacao`).send({ escolhidas }).expect(200))
      .body

  beforeEach(async () => {
    bc = dadosIniciais()
    await limparBanco()
    await criarGestor()
    gestor = request.agent(criarApp())
    await gestor.post('/api/auth/login').send(GESTOR).expect(200)
    periodoId = (await gestor.post('/api/periodos/importacao').send({}).expect(201)).body.periodoId
  })

  it('logo depois da importação não há nada a mudar', async () => {
    const p = await previa()
    expect(p.podeSincronizar).toBe(true)
    expect(p.totais).toEqual({ mudancas: 0, opcionais: 0 })
    expect(p.grupos).toEqual([])
  })

  it('traz as mudanças do Batcaverna e guarda os campos do GradeIF', async () => {
    // Campos do GradeIF, que a sincronização não toca.
    const t1 = await db('turma').where({ batcaverna_id: 't1' }).first()
    await db('turma').where({ id: t1.id }).update({ codigo: '1º INF', numero_alunos: 35 })
    await db('diario')
      .where({ id: (await diarioDe('d1')).id })
      .update({ tamanho_bloco: 3, sigla: 'MAT1' })

    // Um horário já criado, com cópia dos diários.
    const [versaoId] = await db('versao_grade').insert({ periodo_id: periodoId, nome: 'H1' })
    await db.transaction((trx) => copiarDiarios(trx, periodoId, versaoId))

    // Mudanças no Batcaverna.
    const o = bc.oferta
    o.calendario = { ...o.calendario, fim: '2027-07-30' }
    o.turmas[0].descricao = '1º ano matutino (Informática)'
    const d1 = o.diarios.find((d) => d.id === 'd1')
    d1.aulasSemana = 2 // bloco 3 cai para 2
    const d2 = o.diarios.find((d) => d.id === 'd2')
    d2.professor = { id: 'p-ana', siape: '1111111', nome: 'Ana Souza' }
    o.diarios.find((d) => d.id === 'd4').descricao = 'Algoritmos e Lógica'
    o.diarios.find((d) => d.id === 'd3').status = 0 // sai: opcional
    bc.professores.push({
      id: 'p-gil',
      nome: 'Gil Rocha',
      siape: '7777777',
      email: null,
      status: 1,
      tipo: 1,
    })
    o.turmas.push({
      id: 't6',
      codigo: 'Z',
      descricao: '2º ano noturno',
      status: 1,
      cursoId: 'c-inf',
    })
    o.diarios.push({
      id: 'd8',
      descricao: 'Física',
      carga: 80,
      aulasSemana: 2,
      status: 1,
      turmaId: 't6',
      professor: { id: 'p-gil', siape: '7777777', nome: 'Gil Rocha' },
    })
    o.diarios.push({
      id: 'd9',
      descricao: 'Matemática Aplicada',
      carga: 40,
      aulasSemana: 1,
      status: 1,
      turmaId: 't1',
      professor: null,
    })
    bc.professores.find((p) => p.id === 'p-bia').status = 3 // opcional: desativar

    const p = await previa()
    expect(p.podeSincronizar).toBe(true)
    expect(p.totais.opcionais).toBe(2)
    const todos = textos(p)
    expect(todos).toEqual(
      expect.arrayContaining([
        'fim: 2027-07-23 → 2027-07-30',
        'Novo: Gil Rocha',
        'Nova: 2º ano noturno',
        '1º INF: descrição 1º ano matutino → 1º ano matutino (Informática)',
        '1º INF: Matemática I: aulas por semana 3 → 2',
        '1º INF: Língua Portuguesa I: professor Bia Lima → Ana Souza',
        'Módulo I: Algoritmos e Lógica: nome Algoritmos → Algoritmos e Lógica',
        'Novo: 2º ano noturno: Física (2 aulas, Gil Rocha)',
        'Novo: 1º INF: Matemática Aplicada (1 aulas, sem professor)',
      ])
    )
    const opcionais = p.grupos.flatMap((g) => g.mudancas.filter((m) => m.opcional))
    expect(opcionais.map((m) => m.chave).sort()).toEqual([
      'diario:excluir:d3',
      'professor:desativar:p-bia',
    ])

    // Sem marcar as opcionais: Bia continua ativa e d3 continua na oferta.
    const r = await sincronizar()
    expect(r.ignoradas).toBe(2)
    expect((await db('professor').where({ batcaverna_id: 'p-bia' }).first()).ativo).toBe(1)
    expect(await diarioDe('d3')).toBeTruthy()

    const periodo = await db('periodo_letivo').where({ id: periodoId }).first()
    expect(periodo.fim.toISOString().slice(0, 10)).toBe('2027-07-30')
    const turma = await db('turma').where({ id: t1.id }).first()
    expect(turma).toMatchObject({
      codigo: '1º INF',
      numero_alunos: 35,
      descricao: '1º ano matutino (Informática)',
    })
    expect(await diarioDe('d1')).toMatchObject({
      aulas_semanais: 2,
      tamanho_bloco: 2,
      sigla: 'MAT1',
    })
    expect(await professoresDo('d2')).toEqual(['Ana Souza'])
    expect((await diarioDe('d4')).disciplina).toBe('Algoritmos e Lógica')
    expect((await diarioDe('d9')).sigla).toBe('MA')
    const t6 = await db('turma').where({ batcaverna_id: 't6' }).first()
    const noturno = await db('turno').where({ periodo_id: periodoId, nome: 'Noturno' }).first()
    expect(t6.turnos_definidos).toBe(1)
    expect(JSON.stringify(t6.turnos_permitidos)).toContain(String(noturno.id))
    expect(await professoresDo('d8')).toEqual(['Gil Rocha'])

    // O horário não muda.
    const copia = await db('diario').where({ versao_id: versaoId, batcaverna_id: 'd1' }).first()
    expect(copia.aulas_semanais).toBe(3)
    expect(await db('diario').where({ versao_id: versaoId }).count({ n: '*' }).first()).toEqual({
      n: 5,
    })

    // Marcando as opcionais.
    await sincronizar(['professor:desativar:p-bia', 'diario:excluir:d3'])
    expect((await db('professor').where({ batcaverna_id: 'p-bia' }).first()).ativo).toBe(0)
    expect(await diarioDe('d3')).toBeUndefined()
    expect((await previa()).totais).toEqual({ mudancas: 0, opcionais: 0 })
  })

  it('não troca o professor de diário com vários professores nem tira o do GradeIF', async () => {
    const d5 = await diarioDe('d5')
    const bia = await db('professor').where({ batcaverna_id: 'p-bia' }).first()
    await db('diario_professor').insert({ diario_id: d5.id, professor_id: bia.id })
    bc.oferta.diarios.find((d) => d.id === 'd5').professor = {
      id: 'p-dora',
      siape: '4444444',
      nome: 'Dora Alves',
    }
    bc.oferta.diarios.find((d) => d.id === 'd1').professor = null

    const p = await previa()
    expect(p.totais.mudancas).toBe(0)
    const avisos = p.avisos.map((a) => a.mensagem).join(' | ')
    expect(avisos).toMatch(/vários professores no GradeIF/)
    expect(avisos).toMatch(/sem professor no Batcaverna: o professor do GradeIF continua/)
    await sincronizar()
    expect(await professoresDo('d5')).toEqual(['Ana Souza', 'Bia Lima'])
    expect(await professoresDo('d1')).toEqual(['Ana Souza'])
  })

  it('traz o turno do Batcaverna: sozinho no turno a definir, opcional no escolhido aqui', async () => {
    bc.oferta.turmas[0].turno = 'vespertino' // t1 já tem Matutino (do texto)
    bc.oferta.turmas[1].turno = 'integral' // t2 está com turno a definir

    const p = await previa()
    const mudancas = p.grupos.flatMap((g) => g.mudancas)
    expect(mudancas).toEqual([
      {
        chave: 'turma:turno:t1',
        texto:
          '1º ano matutino: turno Matutino → Vespertino (o turno atual foi escolhido no GradeIF)',
        opcional: true,
      },
      {
        chave: 'turma:dados:t2',
        texto: 'Módulo I: turno a definir → Matutino e Vespertino',
        opcional: false,
      },
    ])

    const turnos = new Map((await db('turno')).map((t) => [t.nome, t.id]))
    const turma = (id) => db('turma').where({ batcaverna_id: id }).first()
    const ids = (t) =>
      typeof t.turnos_permitidos === 'string'
        ? JSON.parse(t.turnos_permitidos)
        : t.turnos_permitidos

    await sincronizar()
    expect(ids(await turma('t1'))).toEqual([turnos.get('Matutino')])
    const t2 = await turma('t2')
    expect(t2.turnos_definidos).toBe(1)
    expect(ids(t2)).toEqual([turnos.get('Matutino'), turnos.get('Vespertino')])

    await sincronizar(['turma:turno:t1'])
    expect(ids(await turma('t1'))).toEqual([turnos.get('Vespertino')])

    // Turma que aqui tem o turno de lá e mais um (contraturno): nada a mudar.
    await db('turma')
      .where({ batcaverna_id: 't1' })
      .update({
        turnos_permitidos: JSON.stringify([turnos.get('Matutino'), turnos.get('Vespertino')]),
      })
    const depois = await previa()
    expect(depois.grupos.flatMap((g) => g.mudancas).some((m) => m.chave === 'turma:turno:t1')).toBe(
      false
    )
    expect((await previa()).grupos).toEqual([])
  })

  it('tira do período, se marcada, a turma que saiu do Batcaverna', async () => {
    bc.oferta.turmas.find((t) => t.id === 't2').status = 0
    const p = await previa()
    const opcional = p.grupos.flatMap((g) => g.mudancas).find((m) => m.chave === 'turma:excluir:t2')
    expect(opcional).toMatchObject({ opcional: true })
    await sincronizar()
    expect(await db('turma').where({ batcaverna_id: 't2' }).first()).toBeTruthy()
    await sincronizar(['turma:excluir:t2'])
    expect(await db('turma').where({ batcaverna_id: 't2' }).first()).toBeUndefined()
    expect(await diarioDe('d4')).toBeUndefined()
  })

  it('em Dados, os campos do Batcaverna não mudam e os registros não são excluídos', async () => {
    const dados = `/api/periodos/${periodoId}/dados`
    const ana = await db('professor').where({ batcaverna_id: 'p-ana' }).first()
    const r = (
      await gestor
        .put(`${dados}/professores/${ana.id}`)
        .send({
          nome: 'Outro Nome',
          siape: '9999999',
          email: 'outro@x.br',
          cor: '#112233',
          cargaMaxima: 14,
          ativo: true,
        })
        .expect(200)
    ).body.registro
    expect(r).toMatchObject({
      nome: 'Ana Souza',
      siape: '1111111',
      corEscolhida: '#112233',
      cargaMaxima: 14,
      doBatcaverna: true,
    })
    await gestor.delete(`${dados}/professores/${ana.id}`).expect(409)

    const d1 = await diarioDe('d1')
    const diario = (
      await gestor
        .put(`${dados}/diarios/${d1.id}`)
        .send({
          disciplina: 'Outra',
          sigla: 'MAT',
          professores: [ana.id],
          aulasSemanais: 6,
          tamanhoBloco: 2,
          grupoParalelo: '',
        })
        .expect(200)
    ).body.registro
    expect(diario).toMatchObject({ disciplina: 'Matemática I', sigla: 'MAT', aulasSemanais: 3 })
    await gestor.delete(`${dados}/diarios/${d1.id}`).expect(409)

    const t1 = await db('turma').where({ batcaverna_id: 't1' }).first()
    await gestor.delete(`${dados}/turmas/${t1.id}`).expect(409)

    // Nos horários, as cópias continuam livres.
    const [versaoId] = await db('versao_grade').insert({ periodo_id: periodoId, nome: 'H1' })
    await db.transaction((trx) => copiarDiarios(trx, periodoId, versaoId))
    const copias = (await gestor.get(`/api/periodos/${periodoId}/versoes/${versaoId}/diarios`)).body
    const lista = Array.isArray(copias) ? copias : (copias.diarios ?? copias.itens ?? [])
    expect(lista.length).toBeGreaterThan(0)
    expect(lista.every((d) => !d.doBatcaverna)).toBe(true)
  })

  it('bloqueia datas invertidas e recusa período que não veio do Batcaverna', async () => {
    bc.oferta.calendario = { ...bc.oferta.calendario, fim: '2026-01-01' }
    const p = await previa()
    expect(p.podeSincronizar).toBe(false)
    await gestor.post(`/api/periodos/${periodoId}/sincronizacao`).send({}).expect(409)

    const antigo = await criarPeriodo('2026.2')
    const res = await gestor
      .post(`/api/periodos/${antigo.periodoId}/sincronizacao/previa`)
      .send({})
      .expect(409)
    expect(res.body.erro).toMatch(/não veio do Batcaverna/)
  })
})
