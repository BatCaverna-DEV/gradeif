// Sincronização com o Batcaverna: vínculos (calendário e turmas), prévia e gravação.
// Ver docs/sincronia.md e src/integracao/sincronia.js.
import { db } from '../db/knex.js'
import { ErroConflito, ErroNaoEncontrado, ErroValidacao } from '../erros.js'
import {
  ATIVO,
  buscarOferta,
  configurada,
  limpo,
  listarCalendarios,
  listarProfessores,
} from '../integracao/batcaverna.js'
import {
  confirmarProfessores,
  gerarPreviaProfessores,
  semRegistros,
} from '../integracao/professores.js'
import { confirmarSincronia, gerarPreviaSincronia, sugerirTurmas } from '../integracao/sincronia.js'
import { semIds } from '../importacao/gravacao.js'
import { horarioDeDestino } from './importacoes.js'

async function exigirPeriodo(periodoId) {
  const periodo = await db('periodo_letivo').where({ id: periodoId }).first('id', 'nome')
  if (!periodo) throw new ErroNaoEncontrado('Período letivo não encontrado')
  return periodo
}

const vinculoDoCalendario = (periodoId) =>
  db('vinculo_batcaverna').where({ periodo_id: periodoId, tipo: 'calendario' }).first()

async function exigirCalendario(periodoId) {
  const vinculo = await vinculoDoCalendario(periodoId)
  if (!vinculo) {
    throw new ErroConflito('Escolha antes o calendário do Batcaverna que alimenta este período')
  }
  return vinculo
}

export async function situacao(periodoId) {
  await exigirPeriodo(periodoId)
  const calendario = await vinculoDoCalendario(periodoId)
  const contagem = await db('vinculo_batcaverna')
    .where({ periodo_id: periodoId, tipo: 'turma' })
    .select(db.raw('SUM(ignorado = 0) as vinculadas'), db.raw('SUM(ignorado = 1) as ignoradas'))
    .first()
  return {
    configurada: configurada(),
    calendario: calendario
      ? {
          externoId: calendario.externo_id,
          rotulo: calendario.rotulo,
          sincronizadoEm: calendario.sincronizado_em,
        }
      : null,
    turmas: {
      vinculadas: Number(contagem?.vinculadas ?? 0),
      ignoradas: Number(contagem?.ignoradas ?? 0),
    },
  }
}

// ---------- Calendário ----------

export async function calendarios(periodoId) {
  await exigirPeriodo(periodoId)
  const vinculo = await vinculoDoCalendario(periodoId)
  return (await listarCalendarios()).map((c) => ({
    id: c.id,
    descricao: limpo(c.descricao),
    ano: c.ano,
    semestre: c.semestre,
    inicio: c.inicio ?? null,
    fim: c.fim ?? null,
    ativo: c.status === ATIVO,
    vinculado: c.id === vinculo?.externo_id,
  }))
}

// Trocar o calendário desfaz os vínculos de turma (são turmas de outro calendário).
export async function vincularCalendario(periodoId, externoId) {
  await exigirPeriodo(periodoId)
  const calendario = (await listarCalendarios()).find((c) => c.id === externoId)
  if (!calendario) throw new ErroNaoEncontrado('Calendário não encontrado no Batcaverna')
  await db.transaction(async (trx) => {
    const atual = await trx('vinculo_batcaverna')
      .where({ periodo_id: periodoId, tipo: 'calendario' })
      .first()
    if (atual?.externo_id === externoId) return
    await trx('vinculo_batcaverna').where({ periodo_id: periodoId }).delete()
    await trx('vinculo_batcaverna').insert({
      periodo_id: periodoId,
      tipo: 'calendario',
      externo_id: externoId,
      rotulo: limpo(calendario.descricao).slice(0, 200) || null,
    })
  })
  return situacao(periodoId)
}

// ---------- Turmas ----------

async function turmasDoPeriodo(periodoId) {
  return db('turma as t')
    .join('curso as c', 'c.id', 't.curso_id')
    .where('t.periodo_id', periodoId)
    .orderBy('t.codigo')
    .select('t.id', 't.codigo', 'c.nome as curso')
}

// Turmas do calendário vinculado, com os diários, o vínculo e a sugestão.
export async function turmas(periodoId) {
  await exigirPeriodo(periodoId)
  const calendario = await exigirCalendario(periodoId)
  const [oferta, locais, vinculos] = await Promise.all([
    buscarOferta(calendario.externo_id),
    turmasDoPeriodo(periodoId),
    db('vinculo_batcaverna').where({ periodo_id: periodoId, tipo: 'turma' }),
  ])
  const vinculoDe = new Map(vinculos.map((v) => [v.externo_id, v]))
  const cursoDe = new Map(oferta.cursos.map((c) => [c.id, limpo(c.descricao)]))
  const diariosDe = new Map()
  for (const d of oferta.diarios) {
    if (d.status !== ATIVO) continue
    const n = diariosDe.get(d.turmaId) ?? { diarios: 0, comProfessor: 0 }
    n.diarios++
    if (d.professor) n.comProfessor++
    diariosDe.set(d.turmaId, n)
  }
  const externas = oferta.turmas.map((t) => ({
    id: t.id,
    codigo: limpo(t.codigo),
    descricao: limpo(t.descricao),
    curso: cursoDe.get(t.cursoId) ?? '',
    ativa: t.status === ATIVO,
  }))
  const usadas = new Set(vinculos.map((v) => v.turma_id).filter(Boolean))
  const sugestoes = sugerirTurmas(
    externas.filter((e) => e.ativa && !vinculoDe.has(e.id)),
    locais.filter((l) => !usadas.has(l.id))
  )
  const lista = externas.map((e) => {
    const v = vinculoDe.get(e.id)
    return {
      externoId: e.id,
      codigo: e.codigo,
      descricao: e.descricao,
      curso: e.curso,
      ativa: e.ativa,
      ...(diariosDe.get(e.id) ?? { diarios: 0, comProfessor: 0 }),
      vinculo: v ? { turmaId: v.turma_id, ignorado: !!v.ignorado } : null,
      sugestao: sugestoes.get(e.id) ?? null,
    }
  })
  // Ativas primeiro; depois pelo código.
  lista.sort((a, b) => Number(b.ativa) - Number(a.ativa) || a.codigo.localeCompare(b.codigo))
  return {
    calendario: { externoId: calendario.externo_id, rotulo: calendario.rotulo },
    turmas: lista,
    locais,
  }
}

// itens: [{ externoId, turmaId: número | null, ignorado }]. Sem turma e sem
// "ignorar", o vínculo é desfeito.
export async function salvarVinculosDeTurmas(periodoId, itens) {
  await exigirPeriodo(periodoId)
  const calendario = await exigirCalendario(periodoId)
  const oferta = await buscarOferta(calendario.externo_id)
  const externaDe = new Map(oferta.turmas.map((t) => [t.id, t]))
  const desconhecidas = itens.filter((i) => !externaDe.has(i.externoId))
  if (desconhecidas.length) {
    throw new ErroValidacao(
      desconhecidas.map((i) => i.externoId),
      'Há turma que não é do calendário vinculado no Batcaverna'
    )
  }
  const ids = [...new Set(itens.map((i) => i.turmaId).filter(Boolean))]
  const doPeriodo = new Set(
    ids.length
      ? await db('turma').where({ periodo_id: periodoId }).whereIn('id', ids).pluck('id')
      : []
  )
  if (ids.some((id) => !doPeriodo.has(id))) {
    throw new ErroValidacao([], 'Há turma do GradeIF que não pertence ao período')
  }
  await db.transaction(async (trx) => {
    for (const i of itens) {
      const onde = { periodo_id: periodoId, tipo: 'turma', externo_id: i.externoId }
      if (!i.turmaId && !i.ignorado) {
        await trx('vinculo_batcaverna').where(onde).delete()
        continue
      }
      await trx('vinculo_batcaverna')
        .insert({
          ...onde,
          rotulo: limpo(externaDe.get(i.externoId).codigo).slice(0, 200),
          turma_id: i.ignorado ? null : i.turmaId,
          ignorado: !!i.ignorado,
        })
        .onConflict(['tipo', 'externo_id', 'periodo_id'])
        .merge(['rotulo', 'turma_id', 'ignorado', 'updated_at'])
    }
  })
  return turmas(periodoId)
}

// ---------- Prévia e gravação ----------

const rotuloDe = (calendario) => `Batcaverna · ${calendario.rotulo ?? calendario.externo_id}`

export async function previa(periodoId, { versaoId = null } = {}) {
  await exigirPeriodo(periodoId)
  const calendario = await exigirCalendario(periodoId)
  const versao = await horarioDeDestino(periodoId, versaoId)
  const oferta = await buscarOferta(calendario.externo_id)
  const vinculos = await db('vinculo_batcaverna').where({ periodo_id: periodoId })
  return semIds(
    await gerarPreviaSincronia(db, periodoId, oferta, vinculos, {
      versao,
      rotulo: rotuloDe(calendario),
    })
  )
}

export async function confirmar(periodoId, usuarioId, { versaoId = null } = {}) {
  await exigirPeriodo(periodoId)
  const calendario = await exigirCalendario(periodoId)
  const versao = await horarioDeDestino(periodoId, versaoId)
  const oferta = await buscarOferta(calendario.externo_id)
  return confirmarSincronia({
    periodoId,
    oferta,
    versao,
    rotulo: rotuloDe(calendario),
    usuarioId,
  })
}

// ---------- Professores ----------
// Não dependem do calendário: o cadastro de professores é de todos os períodos. O
// período só entra no histórico e na contagem de atribuições do aviso.

export async function previaProfessores(periodoId) {
  await exigirPeriodo(periodoId)
  const externos = await listarProfessores()
  return semRegistros(await gerarPreviaProfessores(db, periodoId, externos))
}

export async function confirmarProfessoresDoBatcaverna(periodoId, usuarioId, escolhidas) {
  await exigirPeriodo(periodoId)
  const externos = await listarProfessores()
  return confirmarProfessores({ periodoId, externos, escolhidas, usuarioId })
}
