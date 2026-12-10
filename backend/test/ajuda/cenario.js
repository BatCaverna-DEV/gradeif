// Cenário de exemplo usado pelos testes de integração: duas salas, dois professores,
// duas turmas de Informática e três diários (Matemática I e Programação I, esta no
// laboratório). Os mesmos dados que as planilhas de exemplo traziam quando havia
// importação.
import { db } from '../../src/db/knex.js'

// O período precisa ter os turnos Matutino e Vespertino (criarPeriodo já cria).
export async function criarCenario(periodoId) {
  const turno = async (nome) =>
    (await db('turno').where({ periodo_id: periodoId, nome }).first('id')).id

  await db('sala').insert([
    { nome: 'Sala 1', tipo: 'sala', capacidade: 40 },
    { nome: 'Lab. Informática', tipo: 'laboratorio de informatica', capacidade: 20 },
  ])
  const [ana] = await db('professor').insert({
    nome: 'Ana Souza',
    siape: '1111111',
    email: 'ana@ifma.edu.br',
    carga_maxima_semanal: 20,
  })
  const [bruno] = await db('professor').insert({
    nome: 'Bruno Lima',
    siape: '2222222',
    email: null,
    carga_maxima_semanal: 16,
  })
  const mat = { disciplina: 'Matemática I', sigla: 'MAT1', tipo_ambiente: 'sala' }
  const prog = {
    disciplina: 'Programação I',
    sigla: 'PROG1',
    tipo_ambiente: 'laboratorio de informatica',
  }
  const [curso] = await db('curso').insert({ nome: 'Técnico em Informática', nivel: 'integrado' })
  const turma = async (codigo, nomeTurno, alunos) =>
    (
      await db('turma').insert({
        periodo_id: periodoId,
        codigo,
        curso_id: curso,
        turnos_permitidos: JSON.stringify([await turno(nomeTurno)]),
        numero_alunos: alunos,
      })
    )[0]
  const inf1m = await turma('INF1M', 'Matutino', 35)
  const inf1v = await turma('INF1V', 'Vespertino', 30)

  const diario = async (turmaId, disciplina, aulas, bloco, professores) => {
    const [id] = await db('diario').insert({
      periodo_id: periodoId,
      turma_id: turmaId,
      ...disciplina,
      aulas_semanais: aulas,
      tamanho_bloco: bloco,
    })
    await db('diario_professor').insert(
      professores.map((professorId) => ({ diario_id: id, professor_id: professorId }))
    )
  }
  await diario(inf1m, mat, 4, 2, [ana])
  await diario(inf1m, prog, 4, 2, [bruno, ana])
  await diario(inf1v, mat, 4, 1, [ana])
}
