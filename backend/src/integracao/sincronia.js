// Sincronização Batcaverna → GradeIF pelos vínculos (ver docs/sincronia.md).
//
// Só entram diários de turmas do Batcaverna vinculadas a uma turma do GradeIF; a
// turma nunca é criada nem alterada aqui (turno, alunos e salas são do GradeIF).
// Cada disciplina de uma turma vinculada vira, ou atualiza, uma atribuição, e a
// gravação reaproveita a da planilha de oferta (prévia, horário de destino,
// histórico e marcação "rever").
//
// Regras de conflito combinadas:
//   professor do diário            → vale o do Batcaverna
//   diário sem professor           → mantém o do GradeIF, com aviso
//   atribuição com vários prof.    → não é sobrescrita; aparece como conflito
//   aulas por semana               → proposta do Batcaverna, mostrada na prévia
//   aulas geminadas                → as do GradeIF (só diminuem se passarem das aulas)
//   atribuição só no GradeIF       → nunca apagada; listada
//   diário ou turma inativos       → nada muda; listados
import { db } from '../db/knex.js'
import { ErroConflito, ErroValidacao } from '../erros.js'
import { carregarContexto } from '../importacao/contexto.js'
import { SITUACAO } from '../importacao/classificacao.js'
import { relatorioDoArquivo, semIds } from '../importacao/gravacao.js'
import {
  blocoPadrao,
  carregar,
  compararComHorario,
  gravarNoHorario,
  gravarOferta,
  impactoDaOferta,
  resolverDisciplina,
  resolverProfessores,
} from '../importacao/oferta.js'
import { resumir } from '../importacao/previa.js'
import { chave, normalizar } from '../importacao/texto.js'
import { ATIVO, lerCodigoDaTurma, limpo } from './batcaverna.js'

export const TITULO = 'Sincronização com o Batcaverna'

const ordenar = (ids) => [...ids].sort((a, b) => a - b)
const listar = (itens, n = 8) => itens.slice(0, n).join('; ') + (itens.length > n ? '…' : '')

// ---------- Sugestão de vínculo de turma ----------

const PALAVRAS_VAZIAS = new Set(['a', 'o', 'e', 'de', 'da', 'do', 'das', 'dos', 'em', 'curso'])

// Série no texto: "1º BAD" → 1, "Mod 3" → 3, "3º Período – Noturno" → 3.
export function serieDoTexto(texto) {
  const m = normalizar(texto).match(/(?:^|\s)(\d{1,2})(?:\s|o\b|$)/)
  return m ? Number(m[1]) : null
}

// Siglas em maiúsculas no código ("20261.1.TDS.CNT.1191.1N" → TDS; "1º BAD" → BAD).
const NAO_SIGLAS = new Set(['CNT', 'REG', 'SUP', 'TEC'])
function siglasDoTexto(texto) {
  return new Set((limpo(texto).match(/\b[A-Z]{2,6}\b/g) ?? []).filter((s) => !NAO_SIGLAS.has(s)))
}

// Nomes de curso parecidos, aceitando abreviações ("Téc. Desenv. Sistemas" ×
// "Técnico em Desenvolvimento de Sistemas").
export function cursosParecidos(a, b) {
  const palavras = (t) =>
    normalizar(t)
      .split(' ')
      .filter((p) => p.length >= 3 && !PALAVRAS_VAZIAS.has(p))
  const [pa, pb] = [palavras(a), palavras(b)]
  if (!pa.length || !pb.length) return false
  const casa = (x, y) => x.startsWith(y) || y.startsWith(x)
  // Todas as palavras do nome mais curto precisam casar: "Técnico em Desenvolvimento
  // de Sistemas" não casa com "Tecnologia em Análise e Desenvolvimento de Sistemas".
  const [menor, maior] = pa.length <= pb.length ? [pa, pb] : [pb, pa]
  return menor.every((p) => maior.some((q) => casa(p, q)))
}

// Sugere, para cada turma do Batcaverna sem vínculo, a turma do GradeIF:
//   1) com o mesmo nome (descrição do Batcaverna = código do GradeIF), ou
//   2) da mesma série e, nesta ordem, com sigla em comum, curso de mesmo nome ou
//      curso de nome parecido (vale o primeiro critério que achar alguma).
// Só sugere quando há uma única candidata e ela não serve a outra turma.
//   externas: [{ id, codigo, descricao, curso }]; locais: [{ id, codigo, curso }]
export function sugerirTurmas(externas, locais) {
  const propostas = new Map()
  for (const e of externas) {
    const porNome = locais.filter((l) => chave(l.codigo) === chave(limpo(e.descricao)))
    if (porNome.length === 1) {
      propostas.set(e.id, { turmaId: porNome[0].id, motivo: 'mesmo nome' })
      continue
    }
    const serie = lerCodigoDaTurma(e.codigo).serie ?? serieDoTexto(e.descricao)
    if (!serie) continue
    const siglas = new Set([...siglasDoTexto(e.codigo), ...siglasDoTexto(e.descricao)])
    const daSerie = locais.filter((l) => serieDoTexto(l.codigo) === serie)
    const criterios = [
      ['mesma série e sigla', (l) => [...siglasDoTexto(l.codigo)].some((s) => siglas.has(s))],
      ['mesma série e curso', (l) => chave(l.curso) === chave(e.curso)],
      ['mesma série e curso parecido', (l) => cursosParecidos(l.curso, e.curso)],
    ]
    for (const [motivo, serve] of criterios) {
      const candidatas = daSerie.filter(serve)
      if (!candidatas.length) continue
      if (candidatas.length === 1) propostas.set(e.id, { turmaId: candidatas[0].id, motivo })
      break
    }
  }
  // Turma do GradeIF proposta para mais de uma do Batcaverna: ambígua, não sugere.
  const usos = new Map()
  for (const p of propostas.values()) usos.set(p.turmaId, (usos.get(p.turmaId) ?? 0) + 1)
  for (const [id, p] of propostas) if (usos.get(p.turmaId) > 1) propostas.delete(id)
  return propostas
}

// ---------- Classificação ----------

// Agrupa os diários das turmas vinculadas por turma do GradeIF + disciplina.
function agruparDiarios(oferta, vinculoDe, turmasLocais) {
  const turmaExterna = new Map(oferta.turmas.map((t) => [t.id, t]))
  const grupos = new Map()
  const semVinculo = new Map() // UUID da turma → { rotulo, diarios } (códigos se repetem)
  const desativados = []
  const semAulas = []
  for (const d of oferta.diarios) {
    const te = turmaExterna.get(d.turmaId)
    if (!te) continue
    const v = vinculoDe.get(te.id)
    if (v?.ignorado) continue
    const ativo = d.status === ATIVO && te.status === ATIVO
    const disciplina = limpo(d.descricao)
    const turma = v && turmasLocais.get(v.turma_id)
    if (!turma) {
      if (ativo) {
        const rotulo = [limpo(te.codigo), limpo(te.descricao)].filter(Boolean).join(' – ')
        const n = semVinculo.get(te.id) ?? { rotulo, diarios: 0 }
        n.diarios++
        semVinculo.set(te.id, n)
      }
      continue
    }
    const rotulo = `${turma.codigo} · ${disciplina}`
    if (!ativo) {
      desativados.push(rotulo)
      continue
    }
    if (!d.aulasSemana || d.aulasSemana < 1) {
      semAulas.push(rotulo)
      continue
    }
    const k = `${turma.id}|${chave(disciplina)}`
    let g = grupos.get(k)
    if (!g) {
      g = { turma, disciplina, aulas: d.aulasSemana, professores: [], diarios: 0, semProfessor: 0 }
      grupos.set(k, g)
    }
    g.aulas = Math.max(g.aulas, d.aulasSemana)
    g.diarios++
    if (!d.professor) g.semProfessor++
    else {
      const p = { siape: limpo(d.professor.siape), nome: limpo(d.professor.nome) }
      if (!g.professores.some((x) => x.siape === p.siape)) g.professores.push(p)
    }
  }
  return { grupos: [...grupos.values()], semVinculo, desativados, semAulas }
}

// Linhas da prévia, no formato da importação de oferta (mesmo registro), para
// reaproveitar impacto, horário de destino e gravação.
export async function classificarSincronia(trx, periodoId, oferta, vinculos) {
  const ctx = await carregarContexto(trx, periodoId)
  const o = await carregar(trx, periodoId, ctx)
  const turmasLocais = new Map([...o.turmasPorCodigo.values()].map((t) => [t.id, t]))
  const vinculoDe = new Map(
    vinculos.filter((v) => v.tipo === 'turma').map((v) => [v.externo_id, v])
  )
  const { grupos, semVinculo, desativados, semAulas } = agruparDiarios(
    oferta,
    vinculoDe,
    turmasLocais
  )

  const linhas = []
  const semProfessor = []
  for (const g of grupos) {
    const erros = []
    const avisos = []
    const avisosProfessores = []
    const disciplina = resolverDisciplina(o, { disciplina: g.disciplina }, erros, avisos)
    const professores = g.professores.length
      ? resolverProfessores(
          o,
          g.professores.map((p) => p.nome),
          g.professores.map((p) => p.siape),
          erros,
          avisosProfessores
        )
      : []
    const chaveLinha = disciplina
      ? `${g.turma.codigo} · ${disciplina.sigla} (${disciplina.nome})`
      : `${g.turma.codigo} · ${g.disciplina}`
    const numero = linhas.length + 1
    if (erros.length) {
      linhas.push({
        linha: numero,
        situacao: SITUACAO.REJEITAR,
        chave: chaveLinha,
        erros,
        avisos: [...avisos, ...avisosProfessores],
        mudancas: [],
      })
      continue
    }

    const existente = disciplina.id ? o.atribuicoes.get(`${g.turma.id}|${disciplina.id}`) : null
    if (existente) existente.vista = true
    const doGradeif = () =>
      (existente?.professores ?? []).map((id) => ({ id, nome: o.nomeProfessor.get(id) }))

    let finais
    if (!professores.length) {
      // Só diários sem professor: sem atribuição, fica de fora; com ela, mantém.
      if (!existente) {
        semProfessor.push(`${g.turma.codigo} · ${g.disciplina}`)
        continue
      }
      finais = doGradeif()
      avisos.push('Diário sem professor no Batcaverna: mantido o professor do GradeIF')
    } else {
      const ids = professores.map((p) => p.id)
      const iguais =
        existente && ids.every(Boolean) && ordenar(ids).join() === existente.professores.join()
      if (existente && existente.professores.length > 1 && !iguais) {
        finais = doGradeif()
        avisos.push(
          `Conflito: no GradeIF a atribuição tem ${existente.professores.length} professores (${finais.map((p) => p.nome).join(', ')}); no Batcaverna, ${professores.map((p) => p.nome).join(', ')}. Os professores não foram alterados`
        )
      } else {
        finais = professores
        avisos.push(...avisosProfessores)
        if (g.semProfessor) {
          avisos.push(
            `${g.semProfessor} diário(s) desta disciplina ainda sem professor no Batcaverna`
          )
        }
      }
    }
    if (g.diarios > 1) avisos.push(`${g.diarios} diários do Batcaverna viraram esta atribuição`)

    const tamanhoBloco = existente
      ? Math.min(existente.tamanhoBloco, g.aulas)
      : blocoPadrao(g.aulas)
    const mudancas = []
    for (const p of finais) {
      if (p.definirSiape && p.linhaDoSiape === undefined) {
        p.linhaDoSiape = numero
        mudancas.push({ campo: `SIAPE de ${p.nome}`, chaveCampo: 'siape', de: '', para: p.siape })
      }
    }
    if (existente) {
      if (existente.aulasSemanais !== g.aulas)
        mudancas.push({
          campo: 'Aulas semanais',
          chaveCampo: 'aulasSemanais',
          de: existente.aulasSemanais,
          para: g.aulas,
        })
      if (existente.tamanhoBloco !== tamanhoBloco)
        mudancas.push({
          campo: 'Tamanho do bloco',
          chaveCampo: 'tamanhoBloco',
          de: existente.tamanhoBloco,
          para: tamanhoBloco,
        })
      const depois = finais.every((p) => p.id) ? ordenar(finais.map((p) => p.id)).join() : null
      if (depois !== existente.professores.join())
        mudancas.push({
          campo: 'Professores',
          chaveCampo: 'professores',
          de: doGradeif()
            .map((p) => p.nome)
            .join(', '),
          para: finais.map((p) => p.nome).join(', '),
        })
    }
    linhas.push({
      linha: numero,
      situacao: !existente
        ? SITUACAO.CRIAR
        : mudancas.length
          ? SITUACAO.ATUALIZAR
          : SITUACAO.INALTERADA,
      chave: chaveLinha,
      erros: [],
      avisos,
      mudancas,
      registro: {
        turma: g.turma,
        disciplina,
        professores: finais,
        atribuicao: {
          id: existente?.id ?? null,
          aulasSemanais: g.aulas,
          tamanhoBloco,
          blocoInformado: false,
        },
      },
    })
  }

  const avisos = []
  if (semVinculo.size) {
    const turmas = [...semVinculo.values()].map((t) => `${t.rotulo} (${t.diarios})`)
    avisos.push(
      `${semVinculo.size} turma(s) do Batcaverna com diários ativos ainda sem vínculo ficaram de fora: ${listar(turmas)}. Vincule ou ignore cada uma para trazer os diários.`
    )
  }
  if (semProfessor.length) {
    avisos.push(
      `${semProfessor.length} disciplina(s) só com diários sem professor no Batcaverna ficaram de fora: ${listar(semProfessor)}.`
    )
  }
  if (semAulas.length) {
    avisos.push(
      `${semAulas.length} diário(s) sem aulas por semana no Batcaverna ficaram de fora: ${listar(semAulas)}.`
    )
  }
  if (desativados.length) {
    avisos.push(
      `${desativados.length} diário(s) desativado(s) no Batcaverna; nada muda no GradeIF: ${listar(desativados)}.`
    )
  }
  const vinculadas = new Set([...vinculoDe.values()].map((v) => v.turma_id).filter(Boolean))
  const fora = [...o.atribuicoes]
    .filter(([k, a]) => vinculadas.has(Number(k.split('|')[0])) && !a.vista)
    .map(([, a]) => `${a.turma} · ${a.disciplina}`)
  if (fora.length) {
    avisos.push(
      `${fora.length} atribuição(ões) das turmas vinculadas não têm diário no Batcaverna e continuam cadastradas: ${listar(fora)}.`
    )
  }

  return { linhas, avisos }
}

// ---------- Prévia e confirmação ----------

// versao: horário de destino ({ id, nome }) ou null para só a oferta do período.
export async function gerarPreviaSincronia(trx, periodoId, oferta, vinculos, opcoes) {
  const { versao = null, rotulo } = opcoes
  const { linhas, avisos } = await classificarSincronia(trx, periodoId, oferta, vinculos)
  const arquivo = {
    arquivo: rotulo,
    tipo: 'batcaverna',
    titulo: TITULO,
    colunasIgnoradas: [],
    avisos,
    linhas,
    resumo: resumir(linhas),
  }
  const aulas = await impactoDaOferta(trx, periodoId, arquivo)
  let horario = null
  const aulasDoHorario = []
  if (versao) {
    const r = await compararComHorario(trx, versao, arquivo)
    horario = r.resumo
    arquivo.horario = r.resumo
    aulasDoHorario.push(...r.aulas)
  }
  const alteracoes =
    arquivo.resumo.criar +
    arquivo.resumo.atualizar +
    (horario ? horario.adicionar + horario.atualizar : 0)
  return {
    arquivos: [arquivo],
    impacto: { aulas: aulas.length, versoes: new Set(aulas.map((a) => a.versao_id)).size },
    horario,
    aulasParaRevisar: [...new Set([...aulas.map((a) => a.id), ...aulasDoHorario])],
    alteracoes,
    podeConfirmar: arquivo.resumo.rejeitar === 0 && alteracoes > 0,
  }
}

// Grava numa transação, refazendo a prévia dentro dela.
export async function confirmarSincronia({ periodoId, oferta, versao, rotulo, usuarioId }) {
  return db.transaction(async (trx) => {
    const vinculos = await trx('vinculo_batcaverna').where({ periodo_id: periodoId })
    const previa = await gerarPreviaSincronia(trx, periodoId, oferta, vinculos, {
      versao,
      rotulo,
    })
    if (!previa.podeConfirmar) {
      if (previa.arquivos[0].resumo.rejeitar) {
        throw new ErroConflito(
          'Há linhas rejeitadas; corrija em Dados ou no Batcaverna e sincronize de novo. Nada foi gravado.',
          semIds(previa)
        )
      }
      throw new ErroValidacao(
        semIds(previa),
        'Não há nada a gravar: as atribuições já estão iguais ao Batcaverna.'
      )
    }
    const [arquivo] = previa.arquivos
    await gravarOferta(trx, periodoId, arquivo)
    if (versao && arquivo.horario) await gravarNoHorario(trx, periodoId, versao.id, arquivo)
    if (previa.aulasParaRevisar.length) {
      await trx('aula').whereIn('id', previa.aulasParaRevisar).update({ revisar: true })
    }
    const [id] = await trx('importacao').insert({
      periodo_id: periodoId,
      tipo: 'batcaverna',
      arquivo: rotulo.slice(0, 255),
      usuario_id: usuarioId ?? null,
      criadas: arquivo.resumo.criar,
      atualizadas: arquivo.resumo.atualizar,
      rejeitadas: arquivo.resumo.rejeitar,
      relatorio: JSON.stringify(relatorioDoArquivo(arquivo)),
    })
    await trx('vinculo_batcaverna')
      .where({ periodo_id: periodoId, tipo: 'calendario' })
      .update({ sincronizado_em: trx.fn.now() })
    return { ...semIds(previa), importacoes: [id] }
  })
}
