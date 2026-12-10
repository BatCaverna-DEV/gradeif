// Impacto na grade: aulas já alocadas cujos dados mudam (correção em Dados). Essas aulas não são apagadas; são marcadas com aula.revisar = true.

// Campos que, ao mudar, podem invalidar uma aula já alocada (R4, R5, R7...).
// Na turma, quais aulas ficam marcadas é decidido por aulasAfetadasPelaTurma.
export const CAMPOS_COM_IMPACTO = {
  diarios: null, // qualquer mudança
  turmas: ['turnos', 'numeroAlunos'],
  salas: ['tipo', 'capacidade', 'ativa'],
}

// Aulas ligadas a qualquer um dos ids informados. Sem periodoId, considera todos
// os períodos (salas são cadastro compartilhado).
export async function buscarAulasAfetadas(
  trx,
  { periodoId = null, diarios = [], turmas = [], salas = [] }
) {
  if (!diarios.length && !turmas.length && !salas.length) return []

  const consulta = trx('aula as a')
    .join('versao_grade as v', 'v.id', 'a.versao_id')
    .join('diario as at', 'at.id', 'a.diario_id')
    .andWhere((q) => {
      q.whereIn('a.diario_id', diarios)
        .orWhereIn('at.turma_id', turmas)
        .orWhereIn('a.sala_id', salas)
    })
    .select('a.id', 'a.versao_id', 'a.diario_id', 'at.turma_id', 'a.sala_id')
  if (periodoId) consulta.where('v.periodo_id', periodoId)
  return consulta
}

// Marca as aulas afetadas e devolve quantas foram marcadas.
export async function marcarParaRevisao(trx, filtros) {
  return marcarAulas(
    trx,
    (await buscarAulasAfetadas(trx, filtros)).map((a) => a.id)
  )
}

export async function marcarAulas(trx, ids) {
  const unicos = [...new Set(ids)]
  if (unicos.length) await trx('aula').whereIn('id', unicos).update({ revisar: true })
  return unicos.length
}

const listaDeTurnos = (v) => (typeof v === 'string' ? JSON.parse(v) : v) ?? []

// Turma: só as aulas que a mudança deixa num lugar que não vale mais.
//   turnos retirados    → as aulas que estão num desses turnos;
//   mais alunos         → as aulas numa sala que comportava a turma e deixa de comportar.
// Acrescentar turno ou diminuir o número de alunos não afeta nenhuma aula.
// antes/depois: { turnos: [ids], numeroAlunos }.
export async function aulasAfetadasPelaTurma(trx, { periodoId = null, turmaId, antes, depois }) {
  const turnosDepois = new Set(listaDeTurnos(depois.turnos))
  const retirados = listaDeTurnos(antes.turnos).filter((t) => !turnosDepois.has(t))
  const alunosAntes = Number(antes.numeroAlunos ?? 0)
  const alunosDepois = Number(depois.numeroAlunos ?? 0)
  const cresceu = alunosDepois > alunosAntes
  if (!retirados.length && !cresceu) return []

  const consulta = trx('aula as a')
    .join('versao_grade as v', 'v.id', 'a.versao_id')
    .join('diario as at', 'at.id', 'a.diario_id')
    .join('horario as h', 'h.id', 'a.horario_id')
    .leftJoin('sala as s', 's.id', 'a.sala_id')
    .where('at.turma_id', turmaId)
    .andWhere((q) => {
      if (retirados.length) q.orWhereIn('h.turno_id', retirados)
      if (cresceu)
        q.orWhere((c) =>
          c.where('s.capacidade', '<', alunosDepois).andWhere('s.capacidade', '>=', alunosAntes)
        )
    })
    .select('a.id', 'a.versao_id', 'a.diario_id', 'at.turma_id', 'a.sala_id')
  if (periodoId) consulta.where('v.periodo_id', periodoId)
  return consulta
}

// Diz se a mudança de um registro do tipo informado afeta a grade.
export function mudancaAfetaGrade(tipo, camposAlterados) {
  const campos = CAMPOS_COM_IMPACTO[tipo]
  if (campos === undefined) return false
  return campos === null
    ? camposAlterados.length > 0
    : camposAlterados.some((c) => campos.includes(c))
}
