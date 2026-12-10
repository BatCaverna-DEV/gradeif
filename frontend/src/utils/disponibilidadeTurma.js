// Tempos em que uma turma pode ter aula num horário: o turno é um dos permitidos
// da turma (Dados) e o tempo não está marcado como indisponível na disponibilidade
// daquele horário. É a mesma regra do gerador; o editor e a visualização usam
// para mostrar os turnos da turma e bloquear os tempos fechados.

// Resposta de GET .../disponibilidade/turmas → Map(turmaId → Set(horarioId)).
export function mapaDeIndisponiveis(resposta) {
  return new Map((resposta?.turmas ?? []).map((t) => [t.turmaId, new Set(t.horarios)]))
}

// Tempos fechados da turma: turno não permitido ou marcado como indisponível.
export function temposFechados(turma, horarios, indisponiveis) {
  const permitidos = new Set(turma?.turnos ?? [])
  const marcados = indisponiveis?.get(turma?.id) ?? new Set()
  return new Set(
    horarios.filter((h) => !permitidos.has(h.turnoId) || marcados.has(h.id)).map((h) => h.id)
  )
}

// Turnos com pelo menos um tempo aberto para a turma.
export function turnosAbertos(turma, horarios, indisponiveis) {
  const fechados = temposFechados(turma, horarios, indisponiveis)
  return new Set(horarios.filter((h) => !fechados.has(h.id)).map((h) => h.turnoId))
}

// Turno principal da turma (para agrupá-la nos seletores): o turno com mais tempos
// abertos para ela; no empate, o com mais aulas dela (aulasPorTurno: Map turnoId → n)
// e, depois, o primeiro na ordem da grade (ordem: ids dos turnos). O contraturno do
// integrado costuma ter só parte dos tempos abertos, por isso perde para o principal.
export function turnoPrincipal(turma, horarios, indisponiveis, aulasPorTurno, ordem) {
  const fechados = temposFechados(turma, horarios, indisponiveis)
  const abertos = new Map()
  for (const h of horarios) {
    if (!fechados.has(h.id)) abertos.set(h.turnoId, (abertos.get(h.turnoId) ?? 0) + 1)
  }
  const candidatos = ordem.filter((id) => abertos.has(id) || aulasPorTurno?.get(id))
  if (!candidatos.length) return ordem.find((id) => (turma?.turnos ?? []).includes(id)) ?? null
  return candidatos.sort(
    (x, y) =>
      (abertos.get(y) ?? 0) - (abertos.get(x) ?? 0) ||
      (aulasPorTurno?.get(y) ?? 0) - (aulasPorTurno?.get(x) ?? 0) ||
      ordem.indexOf(x) - ordem.indexOf(y)
  )[0]
}
