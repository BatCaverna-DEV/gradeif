// Diários (tabela diario) de um horário. Cada horário tem os seus, copiados
// da oferta do período (ou de outro horário) quando foi criado. Mudar aqui vale só
// para este horário: a oferta e os outros horários não mudam. O diário do horário
// corresponde ao da oferta pela turma e pela sigla.

import { db } from '../db/knex.js'
import { ErroConflito, ErroNaoEncontrado, ErroValidacao } from '../erros.js'
import { chave } from '../util/texto.js'
import { regrasDeDiario as regras } from './dados.js'
import { atualizarPontuacao } from './edicao.js'
import { copiarDiarios, copiarDisponibilidade } from './versoes.js'

async function exigirHorario(periodoId, versaoId, { paraEditar = false } = {}) {
  const versao = await db('versao_grade').where({ id: versaoId, periodo_id: periodoId }).first()
  if (!versao) throw new ErroNaoEncontrado('Horário não encontrado neste período')
  if (paraEditar && versao.publicada) {
    throw new ErroConflito(
      'O horário publicado não pode ser alterado; duplique-o para fazer ajustes'
    )
  }
  return versao
}

const chaveTD = (a) => `${a.turmaId}|${chave(a.sigla)}`
const mesmaLista = (x, y) => JSON.stringify(x) === JSON.stringify(y)

// Diários do horário, com as aulas já alocadas e a comparação com a oferta.
export async function listarDiarios(periodoId, versaoId) {
  await exigirHorario(periodoId, versaoId)
  const [doHorario, daOferta, aulas] = await Promise.all([
    regras.listar(periodoId, null, versaoId),
    regras.listar(periodoId, null, null),
    db('aula')
      .where({ versao_id: versaoId })
      .groupBy('diario_id')
      .select('diario_id', db.raw('COUNT(*) AS n')),
  ])
  const alocadas = new Map(aulas.map((a) => [a.diario_id, Number(a.n)]))
  const oferta = new Map(daOferta.map((a) => [chaveTD(a), a]))
  const presentes = new Set(doHorario.map(chaveTD))

  const diarios = doHorario.map((a) => {
    const base = oferta.get(chaveTD(a))
    const diferencas = []
    if (base) {
      if (base.disciplina !== a.disciplina) diferencas.push('disciplina')
      if (base.tipoAmbiente !== a.tipoAmbiente) diferencas.push('ambiente')
      if (base.aulasSemanais !== a.aulasSemanais) diferencas.push('aulas')
      if (base.tamanhoBloco !== a.tamanhoBloco) diferencas.push('bloco')
      if ((base.grupoParalelo ?? null) !== (a.grupoParalelo ?? null)) diferencas.push('grupo')
      if (!mesmaLista(base.professores, a.professores)) diferencas.push('professores')
    }
    return {
      ...a,
      aulasAlocadas: alocadas.get(a.id) ?? 0,
      naOferta: base
        ? {
            id: base.id,
            disciplina: base.disciplina,
            tipoAmbiente: base.tipoAmbiente,
            aulasSemanais: base.aulasSemanais,
            tamanhoBloco: base.tamanhoBloco,
            grupoParalelo: base.grupoParalelo,
            professoresDetalhe: base.professoresDetalhe,
          }
        : null,
      diferencas,
    }
  })
  // Da oferta, mas fora deste horário (tiradas ou criadas depois na oferta).
  const foraDoHorario = daOferta.filter((a) => !presentes.has(chaveTD(a)))
  return { diarios, foraDoHorario }
}

async function linha(periodoId, versaoId, id) {
  const [registro] = await regras.listar(periodoId, id, versaoId)
  return registro
}

export async function atualizarDiario(periodoId, versaoId, id, corpo) {
  await exigirHorario(periodoId, versaoId, { paraEditar: true })
  const dados = regras.esquema.parse(corpo)
  const resultado = await db.transaction((trx) =>
    regras.atualizar(trx, id, dados, periodoId, versaoId)
  )
  return { registro: await linha(periodoId, versaoId, id), ...resultado }
}

// Tira a disciplina deste horário, com as aulas dela.
export async function excluirDiario(periodoId, versaoId, id) {
  await exigirHorario(periodoId, versaoId, { paraEditar: true })
  return db.transaction((trx) => regras.excluir(trx, id, periodoId, versaoId))
}

// Tira várias disciplinas deste horário de uma vez, com as aulas delas. Tudo ou
// nada: se uma não for deste horário, nenhuma sai.
export async function excluirDiarios(periodoId, versaoId, ids) {
  await exigirHorario(periodoId, versaoId, { paraEditar: true })
  const unicos = [...new Set(ids)]
  return db.transaction(async (trx) => {
    let aulasRemovidas = 0
    for (const id of unicos) {
      aulasRemovidas += (await regras.excluir(trx, id, periodoId, versaoId)).aulasRemovidas
    }
    return { excluidas: unicos.length, aulasRemovidas }
  })
}

// Traz para o horário diários da oferta que não estão nele.
export async function adicionarDaOferta(periodoId, versaoId, ids) {
  await exigirHorario(periodoId, versaoId, { paraEditar: true })
  return db.transaction(async (trx) => {
    const base = await trx('diario')
      .where({ periodo_id: periodoId })
      .whereNull('versao_id')
      .whereIn('id', ids)
    if (base.length !== ids.length) {
      throw new ErroValidacao([], 'Há diário que não é da oferta deste período')
    }
    for (const a of base) {
      const existe = await trx('diario')
        .where({ versao_id: versaoId, turma_id: a.turma_id, sigla: a.sigla })
        .first('id')
      if (existe) throw new ErroConflito(`A turma já tem a sigla ${a.sigla} neste horário`)
    }
    const mapa = await copiarDiarios(trx, periodoId, versaoId, null, ids)
    return { adicionadas: [...mapa.values()] }
  })
}

// Volta o diário do horário a ser igual ao da oferta (disciplina, ambiente, aulas,
// bloco, grupo e professores).
export async function restaurarDaOferta(periodoId, versaoId, id) {
  await exigirHorario(periodoId, versaoId, { paraEditar: true })
  const atual = await db('diario').where({ id, versao_id: versaoId }).first()
  if (!atual) throw new ErroNaoEncontrado('Diário não encontrado neste horário')
  const base = await db('diario')
    .where({ periodo_id: periodoId, turma_id: atual.turma_id, sigla: atual.sigla })
    .whereNull('versao_id')
    .first()
  if (!base) throw new ErroConflito('Esta disciplina não está mais na oferta do período')
  const professores = await db('diario_professor')
    .where({ diario_id: base.id })
    .pluck('professor_id')
  return atualizarDiario(periodoId, versaoId, id, {
    disciplina: base.disciplina,
    sigla: base.sigla,
    tipoAmbiente: base.tipo_ambiente,
    professores,
    aulasSemanais: base.aulas_semanais,
    tamanhoBloco: base.tamanho_bloco,
    grupoParalelo: base.grupo_paralelo,
  })
}

// ---------- Sincronizar o horário com a oferta ----------
// O horário assume os diários e a disponibilidade da oferta do período, mesmo que
// isso mexa na grade: diário com diferença recebe os dados da oferta (as aulas
// ficam, marcadas para revisar, e as que passam das aulas por semana saem);
// diário só da oferta entra sem aulas; diário só do horário sai com as aulas; a
// disponibilidade do horário é trocada pela da oferta. O diário do horário
// corresponde ao da oferta pelo id do Batcaverna ou, sem ele, pela turma e sigla.

const CAMPOS_DIARIO = [
  ['disciplina', 'disciplina'],
  ['sigla', 'sigla'],
  ['tipoAmbiente', 'ambiente'],
  ['aulasSemanais', 'aulas'],
  ['tamanhoBloco', 'bloco'],
  ['grupoParalelo', 'grupo'],
]

const chaveDisp = (i) =>
  [i.tipo_recurso, i.recurso_id, i.horario_id, i.rigida ? 1 : 0, i.motivo ?? ''].join('|')

async function planejarSincronia(trx, periodoId, versaoId) {
  const [doHorario, daOferta, brutos, aulas, dispHorario, dispOferta] = await Promise.all([
    regras.listar(periodoId, null, versaoId),
    regras.listar(periodoId, null, null),
    trx('diario').where({ periodo_id: periodoId }).select('id', 'batcaverna_id'),
    trx('aula')
      .where({ versao_id: versaoId })
      .groupBy('diario_id')
      .select('diario_id', trx.raw('COUNT(*) AS n')),
    trx('indisponibilidade').where({ periodo_id: periodoId, versao_id: versaoId }),
    trx('indisponibilidade').where({ periodo_id: periodoId }).whereNull('versao_id'),
  ])
  const bc = new Map(brutos.map((d) => [d.id, d.batcaverna_id]))
  const alocadas = new Map(aulas.map((a) => [a.diario_id, Number(a.n)]))

  // Correspondência: primeiro pelo id do Batcaverna, depois pela turma e sigla.
  const livres = new Set(daOferta.map((o) => o.id))
  const porBc = new Map(daOferta.filter((o) => bc.get(o.id)).map((o) => [bc.get(o.id), o]))
  const porTD = new Map(daOferta.map((o) => [chaveTD(o), o]))
  const pares = []
  const sair = []
  const semPar = []
  for (const h of doHorario) {
    const o = bc.get(h.id) ? porBc.get(bc.get(h.id)) : null
    if (o && livres.has(o.id)) {
      livres.delete(o.id)
      pares.push([h, o])
    } else semPar.push(h)
  }
  for (const h of semPar) {
    const o = porTD.get(chaveTD(h))
    if (o && livres.has(o.id) && !(bc.get(h.id) && bc.get(o.id))) {
      livres.delete(o.id)
      pares.push([h, o])
    } else {
      sair.push({ id: h.id, turma: h.turma, sigla: h.sigla, aulas: alocadas.get(h.id) ?? 0 })
    }
  }

  const alterar = []
  for (const [h, o] of pares) {
    const diferencas = CAMPOS_DIARIO.filter(
      ([campo]) => (h[campo] ?? null) !== (o[campo] ?? null)
    ).map(([, nome]) => nome)
    if (!mesmaLista(h.professores, o.professores)) diferencas.push('professores')
    const novoBc = bc.get(o.id) ?? null
    if (!diferencas.length && (bc.get(h.id) ?? null) === novoBc) continue
    const naGrade = alocadas.get(h.id) ?? 0
    const saem = Math.max(0, naGrade - o.aulasSemanais)
    alterar.push({
      id: h.id,
      ofertaId: o.id,
      turma: h.turma,
      sigla: h.sigla,
      novaSigla: o.sigla,
      diferencas,
      aulasNaGrade: naGrade,
      aulasSaem: diferencas.length ? saem : 0,
      aulasRevisar: diferencas.length ? naGrade - saem : 0,
    })
  }
  const entrar = daOferta
    .filter((o) => livres.has(o.id))
    .map((o) => ({ ofertaId: o.id, turma: o.turma, sigla: o.sigla }))

  const chavesH = new Set(dispHorario.map(chaveDisp))
  const chavesO = new Set(dispOferta.map(chaveDisp))
  const disponibilidade = {
    entram: dispOferta.filter((i) => !chavesH.has(chaveDisp(i))).length,
    saem: dispHorario.filter((i) => !chavesO.has(chaveDisp(i))).length,
  }

  const porTurmaSigla = (a, b) =>
    String(a.turma).localeCompare(String(b.turma)) || String(a.sigla).localeCompare(String(b.sigla))
  return {
    diarios: {
      alterar: alterar.sort(porTurmaSigla),
      entrar: entrar.sort(porTurmaSigla),
      sair: sair.sort(porTurmaSigla),
    },
    disponibilidade,
    totais: {
      aulasSaem:
        alterar.reduce((t, a) => t + a.aulasSaem, 0) + sair.reduce((t, a) => t + a.aulas, 0),
      aulasRevisar: alterar.reduce((t, a) => t + a.aulasRevisar, 0),
    },
  }
}

export async function previaSincroniaComOferta(periodoId, versaoId) {
  await exigirHorario(periodoId, versaoId, { paraEditar: true })
  return planejarSincronia(db, periodoId, versaoId)
}

// partes: { diarios, disponibilidade } — o que sincronizar (os dois, por padrão).
export async function sincronizarComOferta(
  periodoId,
  versaoId,
  { diarios = true, disponibilidade = true } = {}
) {
  await exigirHorario(periodoId, versaoId, { paraEditar: true })
  if (!diarios && !disponibilidade) {
    throw new ErroValidacao([], 'Escolha o que sincronizar: diários, disponibilidade ou os dois')
  }
  const resultado = await db.transaction(async (trx) => {
    const plano = await planejarSincronia(trx, periodoId, versaoId)
    const feito = { diarios: null, disponibilidade: null }
    if (diarios) {
      const { alterar, entrar, sair } = plano.diarios
      let aulasRemovidas = 0
      let aulasMarcadas = 0
      // 1. Sai do horário o que não está na oferta (com as aulas).
      const idsSair = sair.map((d) => d.id)
      if (idsSair.length) {
        aulasRemovidas += await trx('aula').whereIn('diario_id', idsSair).delete()
        await trx('diario').whereIn('id', idsSair).delete()
      }
      // 2. Os que mudam recebem os dados da oferta. Sigla e id do Batcaverna são
      // limpos antes, para não colidir com outro diário do horário no meio da troca.
      if (alterar.length) {
        await trx('diario')
          .whereIn(
            'id',
            alterar.map((a) => a.id)
          )
          .update({ batcaverna_id: null, sigla: trx.raw("CONCAT('~', id)") })
      }
      for (const a of alterar) {
        const o = await trx('diario').where({ id: a.ofertaId }).first()
        await trx('diario').where({ id: a.id }).update({
          batcaverna_id: o.batcaverna_id,
          disciplina: o.disciplina,
          sigla: o.sigla,
          tipo_ambiente: o.tipo_ambiente,
          aulas_semanais: o.aulas_semanais,
          tamanho_bloco: o.tamanho_bloco,
          grupo_paralelo: o.grupo_paralelo,
        })
        if (a.diferencas.includes('professores')) {
          const professores = await trx('diario_professor')
            .where({ diario_id: o.id })
            .pluck('professor_id')
          await trx('diario_professor').where({ diario_id: a.id }).delete()
          if (professores.length) {
            await trx('diario_professor').insert(
              professores.map((p) => ({ diario_id: a.id, professor_id: p }))
            )
          }
        }
        if (a.aulasSaem) {
          // Saem primeiro as não fixadas, das mais recentes para as mais antigas.
          const ids = await trx('aula')
            .where({ versao_id: versaoId, diario_id: a.id })
            .orderBy([
              { column: 'fixada', order: 'asc' },
              { column: 'id', order: 'desc' },
            ])
            .limit(a.aulasSaem)
            .pluck('id')
          aulasRemovidas += await trx('aula').whereIn('id', ids).delete()
        }
        if (a.diferencas.length) {
          aulasMarcadas += await trx('aula')
            .where({ versao_id: versaoId, diario_id: a.id })
            .update({ revisar: true })
        }
      }
      // 3. Entra o que está só na oferta, ainda sem aulas.
      if (entrar.length) {
        await copiarDiarios(
          trx,
          periodoId,
          versaoId,
          null,
          entrar.map((e) => e.ofertaId)
        )
      }
      feito.diarios = {
        alterados: alterar.length,
        adicionados: entrar.length,
        removidos: sair.length,
        aulasRemovidas,
        aulasMarcadas,
      }
    }
    if (disponibilidade) {
      await trx('indisponibilidade').where({ periodo_id: periodoId, versao_id: versaoId }).delete()
      const copiadas = await copiarDisponibilidade(trx, periodoId, versaoId)
      feito.disponibilidade = { ...plano.disponibilidade, total: copiadas }
    }
    return feito
  })
  await atualizarPontuacao(periodoId, versaoId)
  return resultado
}
