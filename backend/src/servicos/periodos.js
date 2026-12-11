// F1-14 — Período letivo e grade horária (turnos e tempos de aula).
import { db } from '../db/knex.js'
import { ErroConflito, ErroNaoEncontrado, ErroValidacao } from '../erros.js'
import { chave } from '../util/texto.js'

const json = (v) => (typeof v === 'string' ? JSON.parse(v) : (v ?? null))

function dataIso(valor) {
  if (!valor) return null
  if (valor instanceof Date) return valor.toISOString().slice(0, 10)
  return String(valor).slice(0, 10)
}

function horaCurta(valor) {
  return valor ? String(valor).slice(0, 5) : null
}

export function paraPeriodo(linha) {
  return {
    id: linha.id,
    descricao: linha.descricao,
    ano: linha.ano,
    semestre: linha.semestre,
    inicio: dataIso(linha.inicio),
    fim: dataIso(linha.fim),
    situacao: linha.situacao,
    batcavernaId: linha.batcaverna_id ?? null,
    sincronizadoEm: linha.sincronizado_em ?? null,
  }
}

export async function listarPeriodos() {
  const linhas = await db('periodo_letivo').orderBy([
    { column: 'ano', order: 'desc' },
    { column: 'semestre', order: 'desc' },
    { column: 'descricao', order: 'asc' },
  ])
  return linhas.map(paraPeriodo)
}

async function buscarLinha(id, trx = db) {
  const linha = await trx('periodo_letivo').where({ id }).first()
  if (!linha) throw new ErroNaoEncontrado('Período letivo não encontrado')
  return linha
}

export async function obterPeriodo(id) {
  const periodo = paraPeriodo(await buscarLinha(id))
  return { ...periodo, ...(await obterGradeHoraria(id)) }
}

// O período vem do Batcaverna (integracao/importacao.js): descrição, ano, semestre,
// início e fim são de lá. Aqui só muda a situação (planejamento, publicado, encerrado).
export async function atualizarPeriodo(id, { situacao }) {
  await buscarLinha(id)
  if (situacao) await db('periodo_letivo').where({ id }).update({ situacao })
  return paraPeriodo(await buscarLinha(id))
}

export async function excluirPeriodo(id) {
  await buscarLinha(id)
  const versoes = await db('versao_grade').where({ periodo_id: id }).count({ total: '*' }).first()
  if (Number(versoes.total) > 0) {
    throw new ErroConflito('O período já tem versões de grade; exclua-as antes')
  }
  await db('periodo_letivo').where({ id }).delete()
}

export async function obterGradeHoraria(periodoId) {
  const turnos = await db('turno').where({ periodo_id: periodoId }).orderBy('ordem')
  const horarios = await db('horario')
    .where({ periodo_id: periodoId })
    .orderBy(['dia_semana', 'turno_id', 'ordem'])

  const dias = [...new Set(horarios.map((h) => h.dia_semana))].sort((a, b) => a - b)
  const versoes = await db('versao_grade')
    .where({ periodo_id: periodoId })
    .count({ total: '*' })
    .first()

  return {
    dias,
    // Com horários criados, a grade horária só pode ganhar turnos novos.
    soAcrescentar: Number(versoes.total) > 0,
    turnos: turnos.map((t) => {
      // Os tempos são iguais em todos os dias; usa o primeiro dia como modelo.
      const doTurno = horarios.filter((h) => h.turno_id === t.id && h.dia_semana === dias[0])
      return {
        id: t.id,
        nome: t.nome,
        ordem: t.ordem,
        tempos: doTurno.map((h) => ({
          ordem: h.ordem,
          horaInicio: horaCurta(h.hora_inicio),
          horaFim: horaCurta(h.hora_fim),
        })),
      }
    }),
    horarios: horarios.map((h) => ({
      id: h.id,
      turnoId: h.turno_id,
      diaSemana: h.dia_semana,
      ordem: h.ordem,
      horaInicio: horaCurta(h.hora_inicio),
      horaFim: horaCurta(h.hora_fim),
    })),
  }
}

// Exclui um turno do período (e seus tempos de aula, com as indisponibilidades neles).
// Funciona mesmo com versões de grade, desde que nenhuma turma o use e nenhuma aula
// esteja marcada em seus tempos.
export async function excluirTurno(periodoId, turnoId) {
  await buscarLinha(periodoId)
  await db.transaction(async (trx) => {
    const turno = await trx('turno').where({ id: turnoId, periodo_id: periodoId }).first()
    if (!turno) throw new ErroNaoEncontrado('Turno não encontrado')

    const [{ total }] = await trx('turno').where({ periodo_id: periodoId }).count({ total: '*' })
    if (Number(total) <= 1) throw new ErroConflito('O período precisa ter ao menos um turno')

    const turmas = await trx('turma')
      .where({ periodo_id: periodoId })
      .select('codigo', 'turnos_permitidos')
    const usam = turmas
      .filter((t) => (json(t.turnos_permitidos) ?? []).includes(turno.id))
      .map((t) => t.codigo)
    if (usam.length) {
      throw new ErroConflito(
        `O turno ${turno.nome} é usado pelas turmas ${usam.join(', ')}; ajuste-as antes de excluí-lo`
      )
    }

    const aulas = await trx('aula')
      .join('horario', 'horario.id', 'aula.horario_id')
      .where('horario.turno_id', turno.id)
      .count({ total: '*' })
      .first()
    if (Number(aulas.total) > 0) {
      throw new ErroConflito(
        `O turno ${turno.nome} tem aulas em versões de grade; exclua-as antes de excluí-lo`
      )
    }

    await trx('turno').where({ id: turno.id }).delete() // horários saem em cascata
  })
}

// Com horários (versões de grade) criados, as aulas apontam para os tempos de aula:
// a grade horária só pode ganhar turnos novos (um turno do superior com aulas de
// 1 h, por exemplo). Dias letivos e os turnos e tempos que já existem ficam como
// estão; a ordem de exibição dos turnos pode mudar.
async function soAcrescentaTurnos(trx, periodoId, { dias, turnos }) {
  const recusar = (motivo) => {
    throw new ErroConflito(
      `Este período já tem horários: só é possível acrescentar turnos novos. ${motivo}`
    )
  }
  const existentes = await trx('turno').where({ periodo_id: periodoId })
  const horarios = await trx('horario')
    .where({ periodo_id: periodoId })
    .orderBy(['turno_id', 'dia_semana', 'ordem'])
  const diasAtuais = [...new Set(horarios.map((h) => h.dia_semana))].sort((a, b) => a - b)
  const diasPedidos = [...new Set(dias)].sort((a, b) => a - b)
  if (diasAtuais.join() !== diasPedidos.join()) recusar('Os dias letivos não podem mudar.')

  const enviados = new Map(turnos.map((t) => [chave(t.nome), t]))
  for (const turno of existentes) {
    const enviado = enviados.get(chave(turno.nome))
    if (!enviado) recusar(`O turno ${turno.nome} não pode ser removido nem renomeado.`)
    const atuais = horarios
      .filter((h) => h.turno_id === turno.id && h.dia_semana === diasAtuais[0])
      .map((h) => `${horaCurta(h.hora_inicio)}-${horaCurta(h.hora_fim)}`)
    const pedidos = enviado.tempos.map((t) => `${t.horaInicio}-${t.horaFim}`)
    if (atuais.join() !== pedidos.join())
      recusar(`Os tempos do turno ${turno.nome} não podem mudar.`)
  }
}

// Ajusta turnos e horários do período ao que foi enviado, preservando os registros
// que continuam existindo: turmas guardam ids de turno e indisponibilidades guardam
// ids de horário. Turno é reconhecido pelo nome; horário, por turno + dia + ordem.
// Só é permitido enquanto não houver versões de grade, pois as aulas referenciam os horários.
export async function definirGradeHoraria(periodoId, { dias, turnos }) {
  await buscarLinha(periodoId)

  const nomes = turnos.map((t) => chave(t.nome))
  const repetido = nomes.find((n, i) => nomes.indexOf(n) !== i)
  if (repetido !== undefined) {
    throw new ErroValidacao([{ campo: 'turnos', mensagem: 'Há dois turnos com o mesmo nome' }])
  }

  await db.transaction(async (trx) => {
    const versoes = await trx('versao_grade')
      .where({ periodo_id: periodoId })
      .count({ total: '*' })
      .first()
    if (Number(versoes.total) > 0) await soAcrescentaTurnos(trx, periodoId, { dias, turnos })

    const existentes = await trx('turno').where({ periodo_id: periodoId })
    const porNome = new Map(existentes.map((t) => [chave(t.nome), t]))
    const mantidos = new Set()

    // Turnos removidos não podem estar em uso por turmas do período.
    const removidos = existentes.filter((t) => !nomes.includes(chave(t.nome)))
    if (removidos.length) {
      const turmas = await trx('turma')
        .where({ periodo_id: periodoId })
        .select('codigo', 'turnos_permitidos')
      for (const turno of removidos) {
        const usam = turmas
          .filter((t) => (json(t.turnos_permitidos) ?? []).includes(turno.id))
          .map((t) => t.codigo)
        if (usam.length) {
          throw new ErroConflito(
            `O turno ${turno.nome} é usado pelas turmas ${usam.join(', ')}; ajuste-as antes de removê-lo ou renomeá-lo`
          )
        }
      }
      // Os horários do turno (e as indisponibilidades neles) saem em cascata.
      await trx('turno')
        .whereIn(
          'id',
          removidos.map((t) => t.id)
        )
        .delete()
    }

    for (const [indice, turno] of turnos.entries()) {
      const ordem = turno.ordem ?? indice + 1
      let turnoId = porNome.get(chave(turno.nome))?.id
      if (turnoId) await trx('turno').where({ id: turnoId }).update({ nome: turno.nome, ordem })
      else [turnoId] = await trx('turno').insert({ periodo_id: periodoId, nome: turno.nome, ordem })
      mantidos.add(turnoId)

      const atuais = new Map(
        (await trx('horario').where({ turno_id: turnoId })).map((h) => [
          `${h.dia_semana}|${h.ordem}`,
          h,
        ])
      )
      const desejados = new Set()
      const novos = []
      for (const dia of dias) {
        for (const [i, tempo] of turno.tempos.entries()) {
          const k = `${dia}|${i + 1}`
          desejados.add(k)
          const atual = atuais.get(k)
          const horas = { hora_inicio: tempo.horaInicio, hora_fim: tempo.horaFim }
          if (!atual)
            novos.push({
              periodo_id: periodoId,
              turno_id: turnoId,
              dia_semana: dia,
              ordem: i + 1,
              ...horas,
            })
          else if (
            horaCurta(atual.hora_inicio) !== tempo.horaInicio ||
            horaCurta(atual.hora_fim) !== tempo.horaFim
          ) {
            await trx('horario').where({ id: atual.id }).update(horas)
          }
        }
      }
      const sobrando = [...atuais].filter(([k]) => !desejados.has(k)).map(([, h]) => h.id)
      if (sobrando.length) await trx('horario').whereIn('id', sobrando).delete()
      if (novos.length) await trx('horario').insert(novos)
    }
  })

  return obterGradeHoraria(periodoId)
}
