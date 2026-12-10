// Importação do período letivo a partir do calendário ativo do Batcaverna.
// Ver docs/decisoes.md (10/12/2026) e docs/manual-do-gestor.md.
//
// O Batcaverna é a fonte de período, professores, cursos, turmas e diários.
// O GradeIF completa o que lá não existe: grade horária (turnos e tempos do campus),
// sigla dos diários, nível dos cursos, cor e carga dos professores.
//
// montarPlano() só lê o banco: a prévia mostra o plano, e a gravação o refaz dentro
// da transação, para gravar exatamente o que o banco tem naquele momento.
import { db } from '../db/knex.js'
import { configuracaoInicial } from '../core/restricoes/catalogo.js'
import { ErroConflito } from '../erros.js'
import { chave, normalizar, siglaDe } from '../util/texto.js'
import { DIAS_CAMPUS, TURNOS_CAMPUS } from '../servicos/gradeCampus.js'
import * as batcaverna from './batcaverna.js'

const { ATIVO, STATUS_PROFESSOR, TIPO_PROFESSOR } = batcaverna
const limpo = batcaverna.limpo

const dataIso = (v) => (v ? String(v).slice(0, 10) : null)

// Nível do curso, que o Batcaverna não tem: categoria 3 é superior; Proeja e
// subsequente pelo nome; o resto, integrado. O gestor corrige em Dados.
export function nivelSugerido(curso) {
  if (curso.categoria === 3) return 'superior'
  const nome = normalizar(curso.descricao)
  if (/\bproeja\b|\bsubsequente\b/.test(nome)) return 'subsequente'
  return 'integrado'
}

// Turno da turma no Batcaverna → turnos do GradeIF. Integral: manhã e tarde.
const TURNOS_BATCAVERNA = {
  matutino: ['Matutino'],
  vespertino: ['Vespertino'],
  noturno: ['Noturno'],
  integral: ['Matutino', 'Vespertino'],
}
export const turnosDoBatcaverna = (turno) => TURNOS_BATCAVERNA[turno] ?? null

// Turnos de uma turma de lá: o campo turno; nas turmas antigas, sem ele, o que estiver
// escrito na descrição ou no código. null: não se sabe.
export const turnosDaTurma = (t) =>
  turnosDoBatcaverna(t.turno) ?? turnosDoTexto(t.descricao, t.codigo)

// Turno escrito na turma ("1º ADM (Matutino)", "2º ano vespertino"). null: não diz.
const PALAVRAS_TURNO = [
  ['Matutino', /\b(matutino|manha)\b/],
  ['Vespertino', /\b(vespertino|tarde)\b/],
  ['Noturno', /\b(noturno|noite)\b/],
]
export function turnosDoTexto(...textos) {
  const texto = normalizar(textos.join(' '))
  const achados = PALAVRAS_TURNO.filter(([, re]) => re.test(texto)).map(([nome]) => nome)
  return achados.length ? achados : null
}

// Corta no fim de uma palavra, sem pontuação sobrando no fim.
export function encurtar(texto, maximo) {
  if (texto.length <= maximo) return texto
  const corte = texto.slice(0, maximo + 1)
  const espaco = corte.lastIndexOf(' ')
  return (espaco > maximo / 2 ? corte.slice(0, espaco) : corte.slice(0, maximo)).replace(
    /[\s/,;:.-]+$/,
    ''
  )
}

// "2027.1" a partir do ano e do semestre; sem eles, a descrição de lá.
export function descricaoDoPeriodo(c) {
  return c.ano && c.semestre ? `${c.ano}.${c.semestre}` : limpo(c.descricao)
}

// Lê o Batcaverna. Com mais de um calendário ativo, o gestor escolhe (calendarioId).
export async function lerBatcaverna(calendarioId) {
  const ativos = await batcaverna.listarCalendariosAtivos()
  if (!ativos.length) {
    throw new ErroConflito('O Batcaverna não tem calendário ativo para importar')
  }
  const calendario = calendarioId ? ativos.find((c) => c.id === calendarioId) : ativos[0]
  if (!calendario) throw new ErroConflito('Este calendário não está ativo no Batcaverna')
  if (ativos.length > 1 && !calendarioId) return { ativos, calendario: null }
  const [oferta, professores] = await Promise.all([
    batcaverna.buscarOferta(calendario.id),
    batcaverna.listarProfessores(),
  ])
  return { ativos, calendario: oferta.calendario, oferta, professores }
}

// Período a partir do calendário: dados e o que impede usá-los.
export function lerCalendario(calendario) {
  const bloqueios = []
  const inicio = dataIso(calendario.inicio)
  const fim = dataIso(calendario.fim)
  const descricao = descricaoDoPeriodo(calendario)
  const ano = calendario.ano ?? (inicio ? Number(inicio.slice(0, 4)) : null)
  const semestre =
    calendario.semestre ?? (inicio ? (Number(inicio.slice(5, 7)) <= 6 ? 1 : 2) : null)
  if (!inicio || !fim) {
    bloqueios.push('O calendário não tem data de início ou de fim; corrija no Batcaverna')
  } else if (inicio > fim) {
    bloqueios.push(
      `O calendário termina (${fim}) antes de começar (${inicio}); corrija as datas no Batcaverna`
    )
  }
  if (!descricao || !ano || ![1, 2].includes(semestre)) {
    bloqueios.push('O calendário não tem ano e semestre válidos; corrija no Batcaverna')
  }
  const dados = {
    id: calendario.id,
    nome: limpo(calendario.descricao),
    descricao,
    ano,
    semestre,
    inicio,
    fim,
  }
  return { dados, bloqueios }
}

// Diários ativos por turma; turma ativa sem diário ativo fica de fora.
export function selecionarOferta(oferta) {
  const diariosAtivos = oferta.diarios.filter((d) => d.status === ATIVO && d.turmaId)
  const diariosPorTurma = Map.groupBy(diariosAtivos, (d) => d.turmaId)
  const turmasAtivas = oferta.turmas.filter((t) => t.status === ATIVO)
  return {
    diariosAtivos,
    diariosPorTurma,
    turmasBc: turmasAtivas.filter((t) => diariosPorTurma.has(t.id)),
    vazias: turmasAtivas.filter((t) => !diariosPorTurma.has(t.id)),
  }
}

// Cursos: ligados pelo batcaverna_id; senão pelo nome (preferindo o nível sugerido).
export async function planejarCursos(trx, cursosDeLa, turmasBc) {
  const cursosBc = cursosDeLa.filter((c) => turmasBc.some((t) => t.cursoId === c.id))
  const cursosLocais = await trx('curso').select('id', 'batcaverna_id', 'nome', 'nivel')
  const cursos = cursosBc.map((c) => {
    const nome = limpo(c.descricao)
    const nivel = nivelSugerido(c)
    const ligado = cursosLocais.find((l) => l.batcaverna_id === c.id)
    const mesmoNome = cursosLocais.filter((l) => !l.batcaverna_id && chave(l.nome) === chave(nome))
    const local = ligado ?? mesmoNome.find((l) => l.nivel === nivel) ?? mesmoNome[0]
    const nomeAntes = local?.nome ?? null
    if (local) local.batcaverna_id = c.id // não liga o mesmo curso duas vezes
    return { bc: c, nome, nomeAntes, nivel: local?.nivel ?? nivel, localId: local?.id ?? null }
  })
  const cursoPorBc = new Map(cursos.map((c) => [c.bc.id, c]))
  return { cursos, cursoPorBc, semCurso: turmasBc.filter((t) => !cursoPorBc.has(t.cursoId)) }
}

// Professores: docentes ativos, quem tem diário (administrador inclusive) e quem já está
// ligado a um professor do GradeIF. Cada um é
// ligado a um professor do GradeIF pelo batcaverna_id, pelo SIAPE ou pelo nome, nesta
// ordem, para o resultado não depender da ordem da lista; sem par, é novo.
export async function planejarProfessores(trx, professores, diariosAtivos, aviso) {
  const locais = await trx('professor').select(
    'id',
    'batcaverna_id',
    'nome',
    'siape',
    'email',
    'ativo'
  )
  // Já ligados ao GradeIF entram sempre, para a situação deles ser comparada.
  const ligados = new Set(locais.map((l) => l.batcaverna_id).filter(Boolean))
  const comDiario = new Set(diariosAtivos.filter((d) => d.professor).map((d) => d.professor.id))
  const professoresBc = professores.filter(
    (p) =>
      ligados.has(p.id) ||
      comDiario.has(p.id) ||
      (p.status === STATUS_PROFESSOR.ATIVO && p.tipo !== TIPO_PROFESSOR.ADMINISTRADOR)
  )
  const siapesBc = Map.groupBy(
    professoresBc.filter((p) => limpo(p.siape)),
    (p) => limpo(p.siape)
  )
  const siapeRepetido = [...siapesBc].filter(([, ps]) => ps.length > 1)
  if (siapeRepetido.length) {
    aviso(
      'SIAPE repetido no Batcaverna; esses professores entram sem SIAPE',
      siapeRepetido.map(([s, ps]) => `${s}: ${ps.map((p) => limpo(p.nome)).join(', ')}`)
    )
  }

  const usados = new Set()
  // Professor do GradeIF ainda sem par: nem ligado a outro do Batcaverna, nem usado aqui.
  const livre = (l) => l && !usados.has(l.id) && !l.batcaverna_id
  const porNome = Map.groupBy(locais, (l) => normalizar(l.nome))
  const itens = []
  const pendentes = new Map(professoresBc.map((p) => [p.id, p]))
  const ligar = (p, local, como) => {
    usados.add(local.id)
    pendentes.delete(p.id)
    itens.push({ bc: p, localId: local.id, como, local })
  }
  for (const p of [...pendentes.values()]) {
    const local = locais.find((l) => l.batcaverna_id === p.id)
    if (local) ligar(p, local, 'id')
  }
  for (const p of [...pendentes.values()]) {
    const siape = limpo(p.siape)
    if (!siape || siapesBc.get(siape)?.length > 1) continue
    const local = locais.find((l) => limpo(l.siape) === siape)
    if (livre(local)) ligar(p, local, 'siape')
  }
  for (const p of [...pendentes.values()]) {
    const candidatos = (porNome.get(normalizar(p.nome)) ?? []).filter(livre)
    const deLa = professoresBc.filter((o) => normalizar(o.nome) === normalizar(p.nome))
    if (candidatos.length === 1 && deLa.length === 1) ligar(p, candidatos[0], 'nome')
  }
  for (const p of pendentes.values()) itens.push({ bc: p, localId: null, como: 'novo' })

  // SIAPE que já é de outro professor do GradeIF: o de lá entra sem SIAPE.
  const siapesLocais = new Map(locais.filter((l) => l.siape).map((l) => [limpo(l.siape), l]))
  for (const item of itens) {
    const siape = limpo(item.bc.siape)
    const dono = siapesLocais.get(siape)
    const repetido = siapesBc.get(siape)?.length > 1
    item.siape = siape && !repetido && (!dono || dono.id === item.localId) ? siape : null
    if (siape && !repetido && dono && dono.id !== item.localId) {
      aviso(
        `O SIAPE ${siape} já é de ${dono.nome} no GradeIF; ${limpo(item.bc.nome)} entra sem SIAPE`
      )
      item.siape = item.localId ? (item.local.siape ?? null) : null
    }
    item.nome = limpo(item.bc.nome).slice(0, 120)
    item.email = limpo(item.bc.email).slice(0, 120) || null
    item.ativoLa = item.bc.status === STATUS_PROFESSOR.ATIVO
  }
  const inativosComDiario = itens.filter((i) => !i.ativoLa && comDiario.has(i.bc.id))
  if (inativosComDiario.length) {
    aviso(
      'Professores afastados ou inativos no Batcaverna que têm diário',
      inativosComDiario.map((i) => i.nome)
    )
  }
  // Docentes afastados ou inativos e sem diário não vêm.
  const naoCriados = professores.filter(
    (p) =>
      !professoresBc.includes(p) &&
      p.tipo !== TIPO_PROFESSOR.ADMINISTRADOR &&
      p.status !== STATUS_PROFESSOR.ATIVO
  )
  return { itens, professorPorBc: new Map(itens.map((i) => [i.bc.id, i])), naoCriados }
}

// Código da turma no GradeIF: o nome curto mostrado nas grades. Vem da descrição de lá
// (os códigos do Batcaverna se repetem) e o gestor pode mudar em Dados.
export function codigoDeTurma(t, usados) {
  const base = encurtar(limpo(t.descricao) || limpo(t.codigo) || 'Turma', 45)
  let codigo = base
  for (let n = 2; usados.has(chave(codigo)); n++) codigo = `${base} (${n})`
  usados.add(chave(codigo))
  return codigo
}

// Sigla nova, única entre as usadas na turma (conjunto de chaves normalizadas).
export function siglaNova(disciplina, usadas) {
  const base = siglaDe(disciplina)
  let sigla = base
  for (let n = 2; usadas.has(chave(sigla)); n++) sigla = `${base}${n}`
  usadas.add(chave(sigla))
  return sigla
}

// Plano da importação: o que será criado, ligado e avisado. Não grava nada.
export async function montarPlano(trx, { calendario, oferta, professores }) {
  const avisos = []
  const aviso = (mensagem, itens) => avisos.push(itens?.length ? { mensagem, itens } : { mensagem })

  const { dados: periodo, bloqueios } = lerCalendario(calendario)
  const jaImportado = await trx('periodo_letivo').where({ batcaverna_id: calendario.id }).first()
  if (jaImportado) {
    bloqueios.push(
      `Este calendário já foi importado como o período ${jaImportado.descricao}; use Sincronizar`
    )
  } else if (
    periodo.descricao &&
    (await trx('periodo_letivo').where({ descricao: periodo.descricao }).first())
  ) {
    bloqueios.push(
      `Já existe um período ${periodo.descricao} no GradeIF; exclua-o antes de importar`
    )
  }

  const { diariosAtivos, diariosPorTurma, turmasBc, vazias } = selecionarOferta(oferta)
  if (vazias.length) {
    aviso(
      `${vazias.length} turma(s) sem diário ativo ficam de fora`,
      vazias.map((t) => limpo(t.descricao) || limpo(t.codigo))
    )
  }

  const { cursos, cursoPorBc, semCurso } = await planejarCursos(trx, oferta.cursos, turmasBc)
  if (semCurso.length) {
    bloqueios.push(
      `${semCurso.length} turma(s) sem curso no Batcaverna: ${semCurso.map((t) => limpo(t.descricao)).join(', ')}`
    )
  }

  const prof = await planejarProfessores(trx, professores, diariosAtivos, aviso)
  const situacaoDiferente = prof.itens.filter((i) => i.localId && !!i.local.ativo !== i.ativoLa)
  if (situacaoDiferente.length) {
    aviso(
      'Professores com situação diferente nos dois sistemas (não muda na importação; decida em Sincronizar)',
      situacaoDiferente.map(
        (i) => `${i.nome}: ${i.ativoLa ? 'ativo' : 'afastado ou inativo'} no Batcaverna`
      )
    )
  }

  const codigos = new Set()
  const semTurno = []
  const turmas = turmasBc.map((t) => {
    const codigo = codigoDeTurma(t, codigos)
    const turnos = turnosDaTurma(t)
    if (!turnos) semTurno.push(codigo)
    return {
      bc: t,
      codigo,
      descricao: limpo(t.descricao) || null,
      curso: cursoPorBc.get(t.cursoId),
      turnos,
    }
  })
  if (semTurno.length) {
    aviso(
      `${semTurno.length} turma(s) sem turno no Batcaverna: entram com "turno a definir", e o turno é escolhido em Dados`,
      semTurno
    )
  }

  // Diários. Sem aulas por semana, fica de fora.
  const diarios = []
  const semAulas = []
  const semProfessor = []
  for (const turma of turmas) {
    const siglas = new Set()
    const daTurma = [...diariosPorTurma.get(turma.bc.id)].sort((a, b) =>
      limpo(a.descricao).localeCompare(limpo(b.descricao), 'pt-BR')
    )
    for (const d of daTurma) {
      const disciplina = limpo(d.descricao).slice(0, 150)
      if (!(d.aulasSemana > 0)) {
        semAulas.push(`${turma.codigo}: ${disciplina}`)
        continue
      }
      const sigla = siglaNova(disciplina, siglas)
      const professor = d.professor ? prof.professorPorBc.get(d.professor.id) : null
      if (!professor) semProfessor.push(`${turma.codigo}: ${disciplina}`)
      diarios.push({ bc: d, turma, disciplina, sigla, aulas: d.aulasSemana, professor })
    }
  }
  if (semAulas.length) {
    aviso(`${semAulas.length} diário(s) sem aulas por semana ficam de fora`, semAulas)
  }
  if (semProfessor.length) {
    aviso(
      `${semProfessor.length} diário(s) sem professor: entram, mas ficam fora da geração até receberem um`,
      semProfessor
    )
  }
  if (prof.naoCriados.length) {
    aviso(
      `${prof.naoCriados.length} professor(es) afastados ou inativos no Batcaverna, sem diário, não são trazidos`
    )
  }

  return {
    calendario: periodo,
    bloqueios,
    avisos,
    cursos,
    professores: prof.itens,
    turmas,
    diarios,
  }
}

// O que a tela mostra.
export function resumoDoPlano(plano) {
  const contar = (lista, f) => lista.filter(f).length
  return {
    calendario: plano.calendario,
    podeImportar: plano.bloqueios.length === 0,
    bloqueios: plano.bloqueios,
    avisos: plano.avisos,
    totais: {
      cursosNovos: contar(plano.cursos, (c) => !c.localId),
      cursosLigados: contar(plano.cursos, (c) => c.localId),
      professoresNovos: contar(plano.professores, (p) => !p.localId),
      professoresLigados: contar(plano.professores, (p) => p.localId),
      turmas: plano.turmas.length,
      turmasSemTurno: contar(plano.turmas, (t) => !t.turnos),
      diarios: plano.diarios.length,
      diariosSemProfessor: contar(plano.diarios, (d) => !d.professor),
    },
    turmas: plano.turmas.map((t) => ({
      codigo: t.codigo,
      curso: t.curso?.nome ?? null,
      turnos: t.turnos ?? [],
      diarios: contar(plano.diarios, (d) => d.turma === t),
      semProfessor: contar(plano.diarios, (d) => d.turma === t && !d.professor),
    })),
  }
}

async function gravarPlano(trx, plano) {
  const c = plano.calendario
  const [periodoId] = await trx('periodo_letivo').insert({
    batcaverna_id: c.id,
    descricao: c.descricao,
    ano: c.ano,
    semestre: c.semestre,
    inicio: c.inicio,
    fim: c.fim,
    sincronizado_em: trx.fn.now(),
  })

  await trx('restricao_config').insert(
    configuracaoInicial().map((r) => ({
      periodo_id: periodoId,
      codigo: r.codigo,
      ativa: r.ativa,
      peso: r.peso,
      parametros: r.parametros ? JSON.stringify(r.parametros) : null,
    }))
  )

  // Grade horária do campus.
  const turnoPorNome = new Map()
  for (const [i, turno] of TURNOS_CAMPUS.entries()) {
    const [turnoId] = await trx('turno').insert({
      periodo_id: periodoId,
      nome: turno.nome,
      ordem: i + 1,
    })
    turnoPorNome.set(turno.nome, turnoId)
    await trx('horario').insert(
      DIAS_CAMPUS.flatMap((dia) =>
        turno.tempos.map(([inicio, fim], t) => ({
          periodo_id: periodoId,
          turno_id: turnoId,
          dia_semana: dia,
          ordem: t + 1,
          hora_inicio: inicio,
          hora_fim: fim,
        }))
      )
    )
  }

  for (const curso of plano.cursos) {
    if (curso.localId) {
      await trx('curso')
        .where({ id: curso.localId })
        .update({ batcaverna_id: curso.bc.id, nome: curso.nome })
    } else {
      ;[curso.localId] = await trx('curso').insert({
        batcaverna_id: curso.bc.id,
        nome: curso.nome,
        nivel: curso.nivel,
      })
    }
  }

  // Cor e carga máxima ficam como estão; a situação (ativo) também.
  for (const p of plano.professores) {
    const dados = { batcaverna_id: p.bc.id, nome: p.nome, siape: p.siape, email: p.email }
    if (p.localId) await trx('professor').where({ id: p.localId }).update(dados)
    else {
      ;[p.localId] = await trx('professor').insert({
        ...dados,
        ativo: p.ativoLa,
      })
    }
  }

  const todosTurnos = [...turnoPorNome.values()]
  for (const t of plano.turmas) {
    ;[t.localId] = await trx('turma').insert({
      batcaverna_id: t.bc.id,
      periodo_id: periodoId,
      codigo: t.codigo,
      descricao: t.descricao,
      curso_id: t.curso.localId,
      turnos_permitidos: JSON.stringify(
        t.turnos ? t.turnos.map((n) => turnoPorNome.get(n)) : todosTurnos
      ),
      turnos_definidos: Boolean(t.turnos),
      numero_alunos: 0,
    })
  }

  for (const d of plano.diarios) {
    const [diarioId] = await trx('diario').insert({
      batcaverna_id: d.bc.id,
      periodo_id: periodoId,
      turma_id: d.turma.localId,
      disciplina: d.disciplina,
      sigla: d.sigla,
      tipo_ambiente: 'sala',
      aulas_semanais: d.aulas,
      tamanho_bloco: 1,
    })
    if (d.professor) {
      await trx('diario_professor').insert({
        diario_id: diarioId,
        professor_id: d.professor.localId,
      })
    }
  }
  return periodoId
}

// Prévia: o que a importação fará, sem gravar.
export async function previaImportacao(calendarioId) {
  const lido = await lerBatcaverna(calendarioId)
  const ativos = lido.ativos.map((c) => ({
    id: c.id,
    nome: limpo(c.descricao),
    inicio: dataIso(c.inicio),
    fim: dataIso(c.fim),
  }))
  if (!lido.calendario) return { escolherCalendario: true, calendariosAtivos: ativos }
  const plano = await montarPlano(db, lido)
  return { calendariosAtivos: ativos, ...resumoDoPlano(plano) }
}

// Importa o calendário numa transação só. Bloqueios impedem a gravação.
export async function importarPeriodo(calendarioId) {
  const lido = await lerBatcaverna(calendarioId)
  if (!lido.calendario) {
    throw new ErroConflito('Há mais de um calendário ativo no Batcaverna; escolha qual importar')
  }
  return db.transaction(async (trx) => {
    const plano = await montarPlano(trx, lido)
    if (plano.bloqueios.length) {
      throw new ErroConflito(
        'A importação não pode ser feita',
        plano.bloqueios.map((mensagem) => ({ mensagem }))
      )
    }
    const periodoId = await gravarPlano(trx, plano)
    return { periodoId, ...resumoDoPlano(plano) }
  })
}
