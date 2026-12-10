// Sincronização de um período já importado com o calendário dele no Batcaverna.
// Ver docs/decisoes.md (10/12/2026) e docs/manual-do-gestor.md.
//
// Regras:
// - Prévia primeiro; a gravação refaz a comparação dentro da transação.
// - Mudanças de dados vindos de lá (nomes, aulas por semana, professor do diário,
//   registros novos) entram ao confirmar.
// - Desativar ou reativar professor e tirar diário da oferta são opcionais e vêm
//   desmarcados: quem decide é o gestor.
// - Só a oferta do período muda. Os horários têm cópias próprias dos diários e ficam
//   como estão; a diferença aparece no selo "difere da oferta".
// - Campos do GradeIF (código e número de alunos da turma, sigla, ambiente, bloco,
//   grupo, cor, carga máxima, nível do curso) não são tocados.
// - Turno da turma: entra sozinho na turma com "turno a definir"; na turma que já tem
//   turno escolhido no GradeIF, a troca é opcional.
import { db } from '../db/knex.js'
import { ErroConflito, ErroNaoEncontrado } from '../erros.js'
import { chave } from '../util/texto.js'
import * as batcaverna from './batcaverna.js'
import {
  codigoDeTurma,
  lerCalendario,
  planejarCursos,
  planejarProfessores,
  selecionarOferta,
  siglaNova,
  turnosDaTurma,
  turnosDoBatcaverna,
} from './importacao.js'

const limpo = batcaverna.limpo
const json = (v) => (typeof v === 'string' ? JSON.parse(v) : (v ?? null))
const dataIso = (v) => {
  if (!v) return null
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  return String(v).slice(0, 10)
}

const GRUPOS = [
  ['periodo', 'Período'],
  ['cursos', 'Cursos'],
  ['professores', 'Professores'],
  ['turmas', 'Turmas'],
  ['diarios', 'Diários da oferta'],
]

async function periodoImportado(trx, periodoId) {
  const periodo = await trx('periodo_letivo').where({ id: periodoId }).first()
  if (!periodo) throw new ErroNaoEncontrado('Período letivo não encontrado')
  if (!periodo.batcaverna_id) {
    throw new ErroConflito(
      'Este período não veio do Batcaverna; só períodos importados podem ser sincronizados'
    )
  }
  return periodo
}

async function lerBatcaverna(calendarioId) {
  const [oferta, professores] = await Promise.all([
    batcaverna.buscarOferta(calendarioId),
    batcaverna.listarProfessores(),
  ])
  return { oferta, professores }
}

// Compara o período com o Batcaverna. Cada mudança tem uma chave estável (para o
// gestor marcar as opcionais) e a função que a grava.
export async function montarSincronia(trx, periodo, { oferta, professores }) {
  const avisos = []
  const aviso = (mensagem, itens) => avisos.push(itens?.length ? { mensagem, itens } : { mensagem })
  const mudancas = []
  const mudar = (grupo, chaveMudanca, texto, aplicar, opcional = false) =>
    mudancas.push({ grupo, chave: chaveMudanca, texto, aplicar, opcional })

  // Período.
  const { dados: cal, bloqueios } = lerCalendario(oferta.calendario)
  const atual = {
    descricao: periodo.descricao,
    ano: periodo.ano,
    semestre: periodo.semestre,
    inicio: dataIso(periodo.inicio),
    fim: dataIso(periodo.fim),
  }
  const campos = {
    descricao: 'descrição',
    ano: 'ano',
    semestre: 'semestre',
    inicio: 'início',
    fim: 'fim',
  }
  const novosCampos = {}
  for (const [campo, rotulo] of Object.entries(campos)) {
    if (cal[campo] != null && String(cal[campo]) !== String(atual[campo])) {
      novosCampos[campo] = cal[campo]
      mudar('periodo', `periodo:${campo}`, `${rotulo}: ${atual[campo]} → ${cal[campo]}`, null)
    }
  }
  if (novosCampos.descricao) {
    const outro = await trx('periodo_letivo')
      .where({ descricao: novosCampos.descricao })
      .whereNot({ id: periodo.id })
      .first()
    if (outro) bloqueios.push(`Já existe outro período ${novosCampos.descricao} no GradeIF`)
  }
  if (Object.keys(novosCampos).length) {
    mudancas.at(-1).aplicar = (t) =>
      t('periodo_letivo').where({ id: periodo.id }).update(novosCampos)
  }

  const { diariosAtivos, diariosPorTurma, turmasBc, vazias } = selecionarOferta(oferta)

  // Cursos.
  const { cursos, cursoPorBc, semCurso } = await planejarCursos(trx, oferta.cursos, turmasBc)
  if (semCurso.length) {
    bloqueios.push(
      `${semCurso.length} turma(s) sem curso no Batcaverna: ${semCurso.map((t) => limpo(t.descricao)).join(', ')}`
    )
  }
  for (const c of cursos) {
    if (!c.localId) {
      mudar('cursos', `curso:novo:${c.bc.id}`, `Novo: ${c.nome} (${c.nivel})`, async (t) => {
        ;[c.localId] = await t('curso').insert({
          batcaverna_id: c.bc.id,
          nome: c.nome,
          nivel: c.nivel,
        })
      })
    } else if (c.nomeAntes !== c.nome) {
      mudar('cursos', `curso:nome:${c.bc.id}`, `${c.nomeAntes} → ${c.nome}`, (t) =>
        t('curso').where({ id: c.localId }).update({ batcaverna_id: c.bc.id, nome: c.nome })
      )
    } else {
      // Ligado agora pelo nome: só grava a ligação.
      mudancas.push({
        grupo: 'cursos',
        chave: `curso:ligar:${c.bc.id}`,
        oculta: true,
        aplicar: (t) => t('curso').where({ id: c.localId }).update({ batcaverna_id: c.bc.id }),
      })
    }
  }

  // Professores.
  const prof = await planejarProfessores(trx, professores, diariosAtivos, aviso)
  const ofertaDoPeriodo = () =>
    trx('diario').where({ periodo_id: periodo.id }).whereNull('versao_id')
  const diariosPorProfessor = new Map(
    (
      await trx('diario_professor as dp')
        .join('diario as d', 'd.id', 'dp.diario_id')
        .where('d.periodo_id', periodo.id)
        .whereNull('d.versao_id')
        .groupBy('dp.professor_id')
        .select('dp.professor_id', db.raw('COUNT(*) AS n'))
    ).map((r) => [r.professor_id, Number(r.n)])
  )
  for (const p of prof.itens) {
    const dados = { batcaverna_id: p.bc.id, nome: p.nome, siape: p.siape, email: p.email }
    if (!p.localId) {
      mudar('professores', `professor:novo:${p.bc.id}`, `Novo: ${p.nome}`, async (t) => {
        ;[p.localId] = await t('professor').insert({ ...dados, ativo: p.ativoLa })
      })
      continue
    }
    const l = p.local
    const diferencas = []
    if (l.nome !== p.nome) diferencas.push(`nome ${l.nome} → ${p.nome}`)
    if ((l.siape ?? null) !== p.siape)
      diferencas.push(`SIAPE ${l.siape ?? '—'} → ${p.siape ?? '—'}`)
    if ((l.email ?? null) !== p.email) diferencas.push('e-mail')
    if (diferencas.length || p.como !== 'id') {
      const texto = diferencas.length ? `${p.nome}: ${diferencas.join(', ')}` : null
      mudancas.push({
        grupo: 'professores',
        chave: `professor:dados:${p.bc.id}`,
        texto,
        oculta: !texto,
        aplicar: (t) => t('professor').where({ id: p.localId }).update(dados),
      })
    }
    if (!!l.ativo !== p.ativoLa) {
      const n = diariosPorProfessor.get(p.localId) ?? 0
      const texto = p.ativoLa
        ? `Reativar ${p.nome} (ativo no Batcaverna)`
        : `Desativar ${p.nome} (afastado ou inativo no Batcaverna${n ? `; tem ${n} diário(s) na oferta, que não mudam` : ''})`
      mudar(
        'professores',
        `professor:${p.ativoLa ? 'reativar' : 'desativar'}:${p.bc.id}`,
        texto,
        (t) => t('professor').where({ id: p.localId }).update({ ativo: p.ativoLa }),
        true
      )
    }
  }

  // Turmas do período.
  const turmasLocais = await trx('turma').where({ periodo_id: periodo.id })
  const turmaPorBc = new Map(
    turmasLocais.filter((t) => t.batcaverna_id).map((t) => [t.batcaverna_id, t])
  )
  const codigos = new Set(turmasLocais.map((t) => chave(t.codigo)))
  const turnos = await trx('turno').where({ periodo_id: periodo.id }).orderBy('ordem')
  const turnoPorNome = new Map(turnos.map((t) => [chave(t.nome), t.id]))
  const nomeDoTurno = new Map(turnos.map((t) => [t.id, t.nome]))
  const nomesDosTurnos = (ids) => ids.map((id) => nomeDoTurno.get(id) ?? '?').join(' e ')
  const semTurnoNaGrade = []
  const turmasPlano = new Map() // id de lá → { localId }
  for (const t of turmasBc) {
    const curso = cursoPorBc.get(t.cursoId)
    if (!curso) continue
    const local = turmaPorBc.get(t.id)
    const descricao = limpo(t.descricao) || null
    if (!local) {
      const item = { localId: null, codigo: codigoDeTurma(t, codigos), siglas: new Set() }
      turmasPlano.set(t.id, item)
      const nomes = turnosDaTurma(t)
      const ids = (nomes ?? []).map((n) => turnoPorNome.get(chave(n))).filter(Boolean)
      const definidos = Boolean(nomes) && ids.length === nomes.length
      mudar(
        'turmas',
        `turma:nova:${t.id}`,
        `Nova: ${item.codigo}${definidos ? '' : ' (turno a definir)'}`,
        async (trx2) => {
          ;[item.localId] = await trx2('turma').insert({
            batcaverna_id: t.id,
            periodo_id: periodo.id,
            codigo: item.codigo,
            descricao,
            curso_id: curso.localId,
            turnos_permitidos: JSON.stringify(definidos ? ids : turnos.map((x) => x.id)),
            turnos_definidos: definidos,
            numero_alunos: 0,
          })
        }
      )
      continue
    }
    const item = { localId: local.id, codigo: local.codigo, siglas: null }
    turmasPlano.set(t.id, item)
    const diferencas = {}
    const textos = []
    if ((local.descricao ?? null) !== descricao) {
      diferencas.descricao = descricao
      textos.push(`descrição ${local.descricao ?? '—'} → ${descricao ?? '—'}`)
    }
    if (curso.localId && local.curso_id !== curso.localId) {
      diferencas.curso_id = curso.localId
      textos.push(`curso → ${curso.nome}`)
    }
    if (!curso.localId) {
      textos.push(`curso → ${curso.nome}`)
    }
    // Turno: só o campo de lá (o texto já foi lido na importação). O turno de lá é o
    // principal; se a turma aqui já o permite (com contraturno, por exemplo), fica.
    const nomesLa = turnosDoBatcaverna(t.turno)
    if (nomesLa) {
      const ids = nomesLa.map((n) => turnoPorNome.get(chave(n)))
      const atuais = [...(json(local.turnos_permitidos) ?? [])].sort((a, b) => a - b)
      const novos = [...ids].sort((a, b) => a - b)
      if (ids.some((id) => !id)) {
        semTurnoNaGrade.push(`${local.codigo}: ${nomesLa.join(' e ')}`)
      } else if (!local.turnos_definidos) {
        diferencas.turnos_permitidos = JSON.stringify(novos)
        diferencas.turnos_definidos = true
        textos.push(`turno a definir → ${nomesLa.join(' e ')}`)
      } else if (!novos.every((id) => atuais.includes(id))) {
        mudar(
          'turmas',
          `turma:turno:${t.id}`,
          `${local.codigo}: turno ${nomesDosTurnos(atuais)} → ${nomesLa.join(' e ')} (o turno atual foi escolhido no GradeIF)`,
          (trx2) =>
            trx2('turma')
              .where({ id: local.id })
              .update({ turnos_permitidos: JSON.stringify(novos), turnos_definidos: true }),
          true
        )
      }
    }
    if (textos.length) {
      mudar('turmas', `turma:dados:${t.id}`, `${local.codigo}: ${textos.join(', ')}`, (trx2) =>
        trx2('turma')
          .where({ id: local.id })
          .update({ ...diferencas, curso_id: curso.localId })
      )
    }
  }
  if (semTurnoNaGrade.length) {
    aviso(
      'Turmas com turno no Batcaverna que não existe na grade horária do período (ajuste em Turnos e tempos)',
      semTurnoNaGrade
    )
  }
  // Turmas que saíram do Batcaverna (inativas ou sem diário ativo). Sem aulas em
  // horário nenhum, podem sair do período (opcional); com aulas, ficam, com aviso.
  const sairam = turmasLocais.filter((t) => t.batcaverna_id && !turmasPlano.has(t.batcaverna_id))
  const comAulas = []
  for (const turma of sairam) {
    const aulas = Number(
      (
        await trx('aula as a')
          .join('diario as d', 'd.id', 'a.diario_id')
          .where('d.turma_id', turma.id)
          .count({ n: '*' })
          .first()
      ).n
    )
    if (aulas) {
      comAulas.push(`${turma.codigo} (${aulas} aula(s) em horários)`)
      continue
    }
    mudar(
      'turmas',
      `turma:excluir:${turma.batcaverna_id}`,
      `Tirar do período: ${turma.codigo} (inativa ou sem diário no Batcaverna; os diários dela saem junto)`,
      async (t) => {
        await t('indisponibilidade').where({ tipo_recurso: 'turma', recurso_id: turma.id }).delete()
        await t('turma').where({ id: turma.id }).delete()
      },
      true
    )
  }
  if (comAulas.length) {
    aviso(
      'Turmas que saíram do Batcaverna mas têm aulas em horários: continuam no período',
      comAulas
    )
  }
  if (vazias.length) {
    const novasVazias = vazias.filter((t) => !turmaPorBc.has(t.id))
    if (novasVazias.length) {
      aviso(
        `${novasVazias.length} turma(s) sem diário ativo no Batcaverna ficam de fora`,
        novasVazias.map((t) => limpo(t.descricao) || limpo(t.codigo))
      )
    }
  }

  // Diários da oferta.
  const locaisDiarios = await ofertaDoPeriodo()
  const profsDoDiario = Map.groupBy(
    await trx('diario_professor').whereIn(
      'diario_id',
      locaisDiarios.map((d) => d.id)
    ),
    (v) => v.diario_id
  )
  const diarioPorBc = new Map(
    locaisDiarios.filter((d) => d.batcaverna_id).map((d) => [d.batcaverna_id, d])
  )
  const siglasPorTurma = Map.groupBy(locaisDiarios, (d) => d.turma_id)
  const nomeProfessor = new Map(
    (await trx('professor').select('id', 'nome')).map((p) => [p.id, p.nome])
  )
  const vistos = new Set()
  const conflitos = []
  const semProfessorLa = []
  for (const [turmaBcId, lista] of diariosPorTurma) {
    const turma = turmasPlano.get(turmaBcId)
    if (!turma) continue
    for (const d of lista) {
      const disciplina = limpo(d.descricao).slice(0, 150)
      const professor = d.professor ? prof.professorPorBc.get(d.professor.id) : null
      const local = diarioPorBc.get(d.id)
      const rotulo = `${turma.codigo}: ${disciplina}`
      if (!(d.aulasSemana > 0)) continue // tratado abaixo, como diário que sai
      if (!local) {
        turma.siglas ??= new Set(
          (siglasPorTurma.get(turma.localId) ?? []).map((x) => chave(x.sigla))
        )
        const sigla = siglaNova(disciplina, turma.siglas)
        mudar(
          'diarios',
          `diario:novo:${d.id}`,
          `Novo: ${rotulo} (${d.aulasSemana} aulas${professor ? `, ${professor.nome}` : ', sem professor'})`,
          async (t) => {
            const [id] = await t('diario').insert({
              batcaverna_id: d.id,
              periodo_id: periodo.id,
              turma_id: turma.localId,
              disciplina,
              sigla,
              tipo_ambiente: 'sala',
              aulas_semanais: d.aulasSemana,
              tamanho_bloco: 1,
            })
            if (professor) {
              await t('diario_professor').insert({ diario_id: id, professor_id: professor.localId })
            }
          }
        )
        continue
      }
      vistos.add(local.id)
      const textos = []
      const campos = {}
      if (local.disciplina !== disciplina) {
        campos.disciplina = disciplina
        textos.push(`nome ${local.disciplina} → ${disciplina}`)
      }
      if (local.aulas_semanais !== d.aulasSemana) {
        campos.aulas_semanais = d.aulasSemana
        if (local.tamanho_bloco > d.aulasSemana) campos.tamanho_bloco = d.aulasSemana
        textos.push(`aulas por semana ${local.aulas_semanais} → ${d.aulasSemana}`)
      }
      const atuais = (profsDoDiario.get(local.id) ?? []).map((v) => v.professor_id)
      let trocar = null
      if (!professor) {
        if (atuais.length) semProfessorLa.push(rotulo)
      } else if (atuais.length > 1) {
        if (!(professor.localId && atuais.includes(professor.localId))) {
          conflitos.push(`${rotulo}: ${professor.nome} no Batcaverna`)
        }
      } else if (atuais[0] !== professor.localId || !professor.localId) {
        trocar = professor
        const antes = atuais.length ? nomeProfessor.get(atuais[0]) : 'sem professor'
        textos.push(`professor ${antes} → ${professor.nome}`)
      }
      if (!textos.length) continue
      mudar('diarios', `diario:dados:${d.id}`, `${rotulo}: ${textos.join(', ')}`, async (t) => {
        if (Object.keys(campos).length) {
          await t('diario').where({ id: local.id }).update(campos)
        }
        if (trocar) {
          await t('diario_professor').where({ diario_id: local.id }).delete()
          await t('diario_professor').insert({
            diario_id: local.id,
            professor_id: trocar.localId,
          })
        }
      })
    }
  }
  // Diários da oferta que sairam do Batcaverna (inativos, sem aulas ou de turma que saiu).
  for (const local of locaisDiarios) {
    if (!local.batcaverna_id || vistos.has(local.id)) continue
    const turma = turmasLocais.find((t) => t.id === local.turma_id)
    mudar(
      'diarios',
      `diario:excluir:${local.batcaverna_id}`,
      `Tirar da oferta: ${turma?.codigo ?? '?'}: ${local.disciplina} (inativo, sem aulas ou fora do Batcaverna)`,
      async (t) => {
        await t('diario').where({ id: local.id }).delete()
      },
      true
    )
  }
  if (conflitos.length) {
    aviso(
      'Diários com vários professores no GradeIF e outro professor no Batcaverna: não mudam (ajuste em Dados)',
      conflitos
    )
  }
  if (semProfessorLa.length) {
    aviso('Diários sem professor no Batcaverna: o professor do GradeIF continua', semProfessorLa)
  }

  return { bloqueios, avisos, mudancas }
}

function resumo(periodo, plano) {
  const visiveis = plano.mudancas.filter((m) => !m.oculta)
  return {
    periodo: {
      id: periodo.id,
      descricao: periodo.descricao,
      sincronizadoEm: periodo.sincronizado_em ?? null,
    },
    podeSincronizar: plano.bloqueios.length === 0,
    bloqueios: plano.bloqueios,
    avisos: plano.avisos,
    totais: {
      mudancas: visiveis.filter((m) => !m.opcional).length,
      opcionais: visiveis.filter((m) => m.opcional).length,
    },
    grupos: GRUPOS.map(([grupo, titulo]) => ({
      grupo,
      titulo,
      mudancas: visiveis
        .filter((m) => m.grupo === grupo)
        .map((m) => ({ chave: m.chave, texto: m.texto, opcional: m.opcional })),
    })).filter((g) => g.mudancas.length),
  }
}

// Prévia: o que a sincronização fará, sem gravar.
export async function previaSincronia(periodoId) {
  const periodo = await periodoImportado(db, periodoId)
  const lido = await lerBatcaverna(periodo.batcaverna_id)
  return resumo(periodo, await montarSincronia(db, periodo, lido))
}

// Grava as mudanças obrigatórias e as opcionais escolhidas, numa transação só.
export async function sincronizar(periodoId, escolhidas = []) {
  const periodo = await periodoImportado(db, periodoId)
  const lido = await lerBatcaverna(periodo.batcaverna_id)
  const marcadas = new Set(escolhidas)
  return db.transaction(async (trx) => {
    const atual = await periodoImportado(trx, periodoId)
    const plano = await montarSincronia(trx, atual, lido)
    if (plano.bloqueios.length) {
      throw new ErroConflito(
        'A sincronização não pode ser feita',
        plano.bloqueios.map((mensagem) => ({ mensagem }))
      )
    }
    const aplicadas = []
    for (const m of plano.mudancas) {
      if (m.opcional && !marcadas.has(m.chave)) continue
      if (m.aplicar) await m.aplicar(trx)
      if (!m.oculta) aplicadas.push(m.texto)
    }
    await trx('periodo_letivo').where({ id: periodoId }).update({ sincronizado_em: trx.fn.now() })
    const ignoradas = plano.mudancas.filter((m) => m.opcional && !marcadas.has(m.chave)).length
    return { aplicadas, ignoradas }
  })
}
