// F1-21 — Consulta e correção pontual dos cadastros, pela API (base horarios_test).
import { afterAll, beforeEach, describe, expect, inject, it } from 'vitest'
import request from 'supertest'
import { db, encerrarBanco } from '../src/db/knex.js'
import { criarApp } from '../src/app.js'
import { GESTOR, criarGestor, criarPeriodo, limparBanco } from './ajuda/banco.js'
import { criarCenario } from './ajuda/cenario.js'
import { criarVersao } from '../src/servicos/versoes.js'

const banco = inject('bancoDisponivel')

describe.skipIf(!banco)('dados (F1-21)', () => {
  const app = criarApp()
  let periodo
  let agente
  let base

  const id = async (tabela, where) => (await db(tabela).where(where).first('id')).id
  const diarioId = async (turma, disciplina) =>
    (
      await db('diario as a')
        .join('turma as t', 't.id', 'a.turma_id')
        .where({ 't.codigo': turma, 'a.sigla': disciplina })
        .whereNull('a.versao_id')
        .first('a.id')
    ).id

  // Cria um horário (com cópia dos diários da oferta) e põe nele uma aula do
  // diário informado, para testar o impacto das correções.
  async function alocar(diario, sala) {
    const versao = await criarVersao(periodo.periodoId, { nome: 'Teste' })
    const base = await db('diario').where({ id: diario }).first()
    const copia = await db('diario')
      .where({ versao_id: versao.id, turma_id: base.turma_id, sigla: base.sigla })
      .first('id')
    const horario = await db('horario').where({ turno_id: periodo.turnos.Matutino }).first('id')
    const [aulaId] = await db('aula').insert({
      versao_id: versao.id,
      diario_id: copia.id,
      horario_id: horario.id,
      sala_id: sala,
    })
    return aulaId
  }
  const revisar = async (aulaId) => (await db('aula').where({ id: aulaId }).first()).revisar

  beforeEach(async () => {
    await limparBanco()
    periodo = await criarPeriodo()
    await criarCenario(periodo.periodoId)
    await criarGestor()
    agente = request.agent(app)
    await agente.post('/api/auth/login').send(GESTOR).expect(200)
    base = `/api/periodos/${periodo.periodoId}/dados`
  })

  afterAll(async () => {
    await encerrarBanco()
  })

  describe('listagem', () => {
    it('professores trazem a carga atribuída no período', async () => {
      const { body } = await agente.get(`${base}/professores`).expect(200)
      expect(body.map((p) => [p.nome, p.cargaAtribuida, p.diarios, p.cargaMaxima])).toEqual([
        ['Ana Souza', 12, 3, 20],
        ['Bruno Lima', 4, 1, 16],
      ])
    })

    it('turmas comparam aulas semanais com os tempos dos turnos permitidos', async () => {
      const { body } = await agente.get(`${base}/turmas`).expect(200)
      expect(body[0]).toMatchObject({
        codigo: 'INF1M',
        curso: 'Técnico em Informática',
        nivel: 'integrado',
        turnos: [periodo.turnos.Matutino],
        aulasSemanais: 8,
        temposDisponiveis: 10, // 2 tempos x 5 dias
      })
    })

    it('diários trazem turma, disciplina, sigla, ambiente e professores', async () => {
      const { body } = await agente.get(`${base}/diarios`).expect(200)
      const prog = body.find((a) => a.sigla === 'PROG1')
      expect(prog).toMatchObject({
        turma: 'INF1M',
        disciplina: 'Programação I',
        tipoAmbiente: 'laboratorio de informatica',
        aulasSemanais: 4,
        tamanhoBloco: 2,
      })
      expect(prog.professoresDetalhe.map((p) => p.nome)).toEqual(['Ana Souza', 'Bruno Lima'])
    })

    it('salas; disciplina não é mais cadastro', async () => {
      await agente.get(`${base}/disciplinas`).expect(400)
      const salas = (await agente.get(`${base}/salas`).expect(200)).body
      expect(salas.map((s) => s.nome)).toEqual(['Lab. Informática', 'Sala 1'])
    })

    it('recusa entidade desconhecida e exige gestor', async () => {
      await agente.get(`${base}/cursos`).expect(400)
      await request(app).get(`${base}/professores`).expect(401)
    })
  })

  describe('correção', () => {
    it('corrige um professor e normaliza o e-mail', async () => {
      const bruno = await id('professor', { siape: '2222222' })
      const { body } = await agente
        .put(`${base}/professores/${bruno}`)
        .send({
          nome: 'Bruno A. Lima',
          siape: '2222222',
          email: 'BRUNO@IFMA.EDU.BR',
          cargaMaxima: 18,
          ativo: true,
        })
        .expect(200)
      expect(body.registro).toMatchObject({
        nome: 'Bruno A. Lima',
        email: 'bruno@ifma.edu.br',
        cargaMaxima: 18,
      })
      expect(body.aulasMarcadas).toBe(0)
    })

    it('recusa SIAPE de outro professor e e-mail inválido', async () => {
      const bruno = await id('professor', { siape: '2222222' })
      const dup = await agente
        .put(`${base}/professores/${bruno}`)
        .send({ nome: 'Bruno', siape: '1111111', email: '', cargaMaxima: 16, ativo: true })
        .expect(409)
      expect(dup.body.erro).toBe('Já existe professor com o SIAPE 1111111')

      const invalido = await agente
        .put(`${base}/professores/${bruno}`)
        .send({ nome: 'Bruno', siape: '2222222', email: 'sem-arroba', cargaMaxima: 0, ativo: true })
        .expect(400)
      expect(invalido.body.detalhes.map((d) => d.campo)).toEqual(['email', 'cargaMaxima'])
    })

    const corpoINF1M = (mudancas) => ({
      codigo: 'INF1M',
      curso: 'Técnico em Informática',
      nivel: 'integrado',
      turnos: [periodo.turnos.Matutino],
      numeroAlunos: 35,
      ...mudancas,
    })

    it('acrescentar turno à turma não marca nenhuma aula', async () => {
      const aula = await alocar(
        await diarioId('INF1M', 'MAT1'),
        await id('sala', { nome: 'Sala 1' })
      )
      const turma = await id('turma', { codigo: 'INF1M' })
      const { body } = await agente
        .put(`${base}/turmas/${turma}`)
        .send(corpoINF1M({ turnos: [periodo.turnos.Matutino, periodo.turnos.Vespertino] }))
        .expect(200)
      expect(body).toMatchObject({ alterados: ['turnos'], aulasMarcadas: 0 })
      expect(await revisar(aula)).toBe(0)
    })

    it('mais alunos marca só as aulas em sala que deixa de comportar a turma', async () => {
      const diario = await diarioId('INF1M', 'MAT1')
      const naSala1 = await alocar(diario, await id('sala', { nome: 'Sala 1' })) // 40 lugares
      const noLab = await alocar(diario, await id('sala', { nome: 'Lab. Informática' })) // 20
      const turma = await id('turma', { codigo: 'INF1M' })

      // Menos alunos não afeta nada.
      const menos = await agente
        .put(`${base}/turmas/${turma}`)
        .send(corpoINF1M({ numeroAlunos: 30 }))
        .expect(200)
      expect(menos.body.aulasMarcadas).toBe(0)

      // 30 → 45: a Sala 1 (40) deixa de comportar; o laboratório (20) já não comportava.
      const mais = await agente
        .put(`${base}/turmas/${turma}`)
        .send(corpoINF1M({ numeroAlunos: 45 }))
        .expect(200)
      expect(mais.body.aulasMarcadas).toBe(1)
      expect(await revisar(naSala1)).toBe(1)
      expect(await revisar(noLab)).toBe(0)
    })

    it('retirar o turno da turma marca as aulas que estão nele', async () => {
      const aula = await alocar(
        await diarioId('INF1M', 'MAT1'),
        await id('sala', { nome: 'Sala 1' })
      )
      const turma = await id('turma', { codigo: 'INF1M' })
      const corpo = {
        codigo: 'INF1M',
        curso: 'Técnico em Informática',
        nivel: 'integrado',
        turnos: [periodo.turnos.Vespertino],
        numeroAlunos: 35,
      }
      const { body } = await agente.put(`${base}/turmas/${turma}`).send(corpo).expect(200)
      expect(body.aulasMarcadas).toBe(1)
      expect(body.registro.temposDisponiveis).toBe(10)
      expect(await revisar(aula)).toBe(1)
    })

    it('corrigir só o código da turma não mexe na grade', async () => {
      const aula = await alocar(
        await diarioId('INF1M', 'MAT1'),
        await id('sala', { nome: 'Sala 1' })
      )
      const turma = await id('turma', { codigo: 'INF1M' })
      const { body } = await agente
        .put(`${base}/turmas/${turma}`)
        .send({
          codigo: 'INF-1M',
          curso: 'Técnico em Informática',
          nivel: 'integrado',
          turnos: [periodo.turnos.Matutino],
          numeroAlunos: 35,
        })
        .expect(200)
      expect(body).toMatchObject({ alterados: ['codigo'], aulasMarcadas: 0 })
      expect(await revisar(aula)).toBe(0)
    })

    it('recusa turno de outro período', async () => {
      const outro = await criarPeriodo('2027.2')
      const turma = await id('turma', { codigo: 'INF1M' })
      const { body } = await agente
        .put(`${base}/turmas/${turma}`)
        .send({
          codigo: 'INF1M',
          curso: 'X',
          nivel: 'integrado',
          turnos: [outro.turnos.Matutino],
          numeroAlunos: 1,
        })
        .expect(400)
      expect(body.detalhes[0]).toEqual({
        campo: 'turnos',
        mensagem: 'Há turno que não pertence a este período',
      })
    })

    it('troca os professores de um diário da oferta sem mexer nos horários', async () => {
      const mat = await diarioId('INF1M', 'MAT1')
      const bruno = await id('professor', { siape: '2222222' })
      const aula = await alocar(mat, await id('sala', { nome: 'Sala 1' }))

      await agente
        .put(`${base}/diarios/${mat}`)
        .send({ professores: [bruno], aulasSemanais: 2, tamanhoBloco: 3, grupoParalelo: '' })
        .expect(400)

      const { body } = await agente
        .put(`${base}/diarios/${mat}`)
        .send({ professores: [bruno], aulasSemanais: 4, tamanhoBloco: 2, grupoParalelo: '' })
        .expect(200)
      expect(body.registro.professoresDetalhe.map((p) => p.nome)).toEqual(['Bruno Lima'])
      // O horário tem a própria cópia do diário: a aula dele não muda nem é marcada.
      expect(body).toMatchObject({ alterados: ['professores'], aulasMarcadas: 0 })
      expect(await revisar(aula)).toBe(0)
      const copia = await db('aula as au')
        .join('diario_professor as ap', 'ap.diario_id', 'au.diario_id')
        .join('professor as p', 'p.id', 'ap.professor_id')
        .where('au.id', aula)
        .pluck('p.nome')
      expect(copia).toEqual(['Ana Souza'])
    })

    it('reduzir a capacidade da sala marca as aulas nela', async () => {
      const sala = await id('sala', { nome: 'Sala 1' })
      const aula = await alocar(await diarioId('INF1M', 'MAT1'), sala)
      const { body } = await agente
        .put(`${base}/salas/${sala}`)
        .send({ nome: 'Sala 1', tipo: 'Sala', capacidade: 20, ativa: true })
        .expect(200)
      expect(body.registro).toMatchObject({ tipo: 'sala', capacidade: 20 })
      expect(body.aulasMarcadas).toBe(1)
      expect(await revisar(aula)).toBe(1)
    })

    it('não encontra diário de outro período', async () => {
      const outro = await criarPeriodo('2027.2')
      const mat = await diarioId('INF1M', 'MAT1')
      await agente
        .put(`/api/periodos/${outro.periodoId}/dados/diarios/${mat}`)
        .send({ professores: [1], aulasSemanais: 4, tamanhoBloco: 2 })
        .expect(404)
    })
  })

  describe('professor', () => {
    const professores = () => `${base}/professores`
    const corpo = { nome: 'Ana Souza', siape: '1111111', email: '', cargaMaxima: 16, ativo: true }

    it('cor automática, escolhida e de volta à automática', async () => {
      const ana = await id('professor', { siape: '1111111' })
      const antes = (await agente.get(professores())).body.find((p) => p.id === ana)
      expect(antes).toMatchObject({ corEscolhida: null })
      const automatica = antes.cor
      expect(automatica).toMatch(/^#[0-9a-f]{6}$/)

      const escolhida = await agente
        .put(`${professores()}/${ana}`)
        .send({ ...corpo, cor: '#FF8800' })
        .expect(200)
      expect(escolhida.body.registro).toMatchObject({ cor: '#ff8800', corEscolhida: '#ff8800' })

      const devolvida = await agente
        .put(`${professores()}/${ana}`)
        .send({ ...corpo, cor: '' })
        .expect(200)
      expect(devolvida.body.registro).toMatchObject({ cor: automatica, corEscolhida: null })

      await agente
        .put(`${professores()}/${ana}`)
        .send({ ...corpo, cor: 'laranja' })
        .expect(400)
    })

    it('recusa renomear para o nome de outro professor', async () => {
      const bruno = await id('professor', { siape: '2222222' })
      const nome = await agente
        .put(`${professores()}/${bruno}`)
        .send({ ...corpo, nome: 'ana  SOUZA', siape: '2222222' })
        .expect(409)
      expect(nome.body.detalhes).toEqual([
        { campo: 'nome', mensagem: 'Já existe professor com este nome' },
      ])
    })
  })

  describe('sem cadastro manual', () => {
    it('não cria professor, turma, sala nem diário', async () => {
      for (const entidade of ['professores', 'turmas', 'salas', 'diarios']) {
        await agente.post(`${base}/${entidade}`).send({ nome: 'X' }).expect(404)
      }
      const horario = (
        await agente
          .post(`/api/periodos/${periodo.periodoId}/versoes`)
          .send({ nome: 'A' })
          .expect(201)
      ).body
      await agente
        .post(`/api/periodos/${periodo.periodoId}/versoes/${horario.id}/diarios`)
        .send({})
        .expect(404)
    })
  })

  describe('disciplina do diário', () => {
    it('corrige nome, sigla e ambiente; sigla vazia é gerada e não repete na turma', async () => {
      const url = `${base}/diarios/${await diarioId('INF1M', 'MAT1')}`
      const prof = await id('professor', { siape: '1111111' })
      const corpo = { professores: [prof], aulasSemanais: 4, tamanhoBloco: 2 }

      // Sem os campos da disciplina, ficam como estão.
      const igual = (await agente.put(url).send(corpo).expect(200)).body
      expect(igual.registro).toMatchObject({ disciplina: 'Matemática I', sigla: 'MAT1' })

      const nova = (
        await agente
          .put(url)
          .send({
            ...corpo,
            disciplina: 'Banco de Dados II',
            sigla: '',
            tipoAmbiente: 'Laboratório',
          })
          .expect(200)
      ).body
      expect(nova.registro).toMatchObject({
        disciplina: 'Banco de Dados II',
        sigla: 'BDII',
        tipoAmbiente: 'laboratorio',
      })
      expect(nova.alterados).toEqual(
        expect.arrayContaining(['disciplina', 'sigla', 'tipoAmbiente'])
      )

      // PROG1 já é sigla de outro diário da INF1M.
      const repetida = await agente
        .put(url)
        .send({ ...corpo, sigla: 'prog1' })
        .expect(409)
      expect(repetida.body.detalhes).toEqual([
        { campo: 'sigla', mensagem: 'A turma já tem um diário com esta sigla' },
      ])
      // Na INF1V a MAT1 continua.
      expect(await diarioId('INF1V', 'MAT1')).toBeTruthy()
    })
  })

  describe('sala', () => {
    it('recusa renomear para o nome de outra (sem diferenciar acento e maiúscula)', async () => {
      const sala1 = await id('sala', { nome: 'Sala 1' })
      const repetida = await agente
        .put(`${base}/salas/${sala1}`)
        .send({ nome: 'LAB. INFORMÁTICA', tipo: 'sala', capacidade: 40, ativa: true })
        .expect(409)
      expect(repetida.body.detalhes).toEqual([
        { campo: 'nome', mensagem: 'Já existe sala com este nome' },
      ])
      await agente
        .put(`${base}/salas/${sala1}`)
        .send({ nome: 'Sala 1', tipo: 'sala', capacidade: 0, ativa: true })
        .expect(400)
    })
  })

  describe('exclusão', () => {
    it('protege professor com diários e libera depois que ele sai deles', async () => {
      const bruno = await id('professor', { siape: '2222222' })
      const recusa = await agente.delete(`${base}/professores/${bruno}`).expect(409)
      expect(recusa.body.erro).toMatch(/está em 1 diário/)

      await agente.delete(`${base}/diarios/${await diarioId('INF1M', 'PROG1')}`).expect(204)
      await agente.delete(`${base}/professores/${bruno}`).expect(204)
      expect(await db('professor').where({ id: bruno }).first()).toBeUndefined()
    })

    it('não exclui turma com aulas; o diário sai da oferta e fica nos horários', async () => {
      const mat = await diarioId('INF1M', 'MAT1')
      const aula = await alocar(mat, await id('sala', { nome: 'Sala 1' }))
      await agente.delete(`${base}/turmas/${await id('turma', { codigo: 'INF1M' })}`).expect(409)
      await agente.delete(`${base}/diarios/${mat}`).expect(204)
      expect(await db('aula').where({ id: aula }).first()).toBeTruthy()
    })

    it('excluir turma sem aulas leva junto os diários dela', async () => {
      await agente.delete(`${base}/turmas/${await id('turma', { codigo: 'INF1V' })}`).expect(204)
      expect(await db('diario').count({ n: '*' }).first()).toEqual({ n: 2 })
    })
  })
})
