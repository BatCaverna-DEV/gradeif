// Sincronização de professores Batcaverna → GradeIF (ver docs/sincronia.md).
//
// Cada professor do Batcaverna é achado no GradeIF pelo SIAPE ou, sem SIAPE igual,
// pelo nome normalizado (e aí o SIAPE do GradeIF, ausente ou provisório, é corrigido).
// O Batcaverna é a referência de nome, SIAPE e e-mail; carga máxima, cor e contas de
// acesso continuam do GradeIF.
//
// Regras:
//   sem par no GradeIF, ativo lá      → criar
//   sem par, afastado ou inativo lá   → não cria; listado
//   com par, dados diferentes         → atualizar
//   afastado/inativo lá e ativo aqui  → propõe desativar (o gestor marca)
//   ativo lá e inativo aqui           → propõe reativar (o gestor marca)
//   SIAPE de outro professor, nomes repetidos → rejeitar a linha
//   professor só no GradeIF           → nunca apagado; listado
import { db } from '../db/knex.js'
import { ErroValidacao } from '../erros.js'
import { SITUACAO } from '../importacao/classificacao.js'
import { relatorioDoArquivo } from '../importacao/gravacao.js'
import { resumir } from '../importacao/previa.js'
import { chave } from '../importacao/texto.js'
import { limpo, STATUS_PROFESSOR } from './batcaverna.js'

export const TITULO = 'Professores do Batcaverna'
const CARGA_PADRAO = 20
const ROTULO_STATUS = { 1: 'ativo', 2: 'afastado', 3: 'inativo' }
const listar = (itens, n = 8) => itens.slice(0, n).join('; ') + (itens.length > n ? '…' : '')

const siapeLimpo = (s) => limpo(s).replace(/\s/g, '')
const emailLimpo = (e) => limpo(e).toLowerCase()

// locais: professores do GradeIF { id, nome, siape, email, ativo, atribuicoes }
// externos: GET /integracao/v1/professores
export function classificarProfessores(externos, locais) {
  const porSiape = new Map(locais.filter((p) => p.siape).map((p) => [siapeLimpo(p.siape), p]))
  const porNome = new Map()
  for (const p of locais) {
    const k = chave(p.nome)
    porNome.set(k, [...(porNome.get(k) ?? []), p])
  }
  const usados = new Map() // id do GradeIF → linha que já o usou
  // Quem casa pelo SIAPE com algum professor de lá não entra na busca pelo nome,
  // para o resultado não depender da ordem.
  const reservados = new Set(
    externos.map((e) => porSiape.get(siapeLimpo(e.siape))?.id).filter(Boolean)
  )
  const vistos = new Map() // SIAPE do Batcaverna → linha
  const linhas = []
  const foraDoGradeif = []

  const ordenados = [...externos].sort((a, b) => limpo(a.nome).localeCompare(limpo(b.nome)))
  for (const e of ordenados) {
    const nome = limpo(e.nome)
    const siape = siapeLimpo(e.siape)
    const email = emailLimpo(e.email)
    const status = e.status ?? STATUS_PROFESSOR.ATIVO
    const ativoLa = status === STATUS_PROFESSOR.ATIVO
    const numero = linhas.length + 1
    const base = { linha: numero, externoId: e.id, chave: siape ? `${nome} (${siape})` : nome }
    const rejeitar = (mensagem, coluna = 'Professor') =>
      linhas.push({
        ...base,
        situacao: SITUACAO.REJEITAR,
        erros: [{ coluna, mensagem }],
        avisos: [],
        mudancas: [],
      })

    if (!nome) {
      rejeitar('Professor sem nome no Batcaverna')
      continue
    }
    if (siape && vistos.has(siape)) {
      rejeitar(`SIAPE ${siape} repetido no Batcaverna (linha ${vistos.get(siape)})`, 'SIAPE')
      continue
    }
    if (siape) vistos.set(siape, numero)

    let local = siape ? porSiape.get(siape) : null
    let achadoPeloNome = false
    let mesmoNomeOcupado = false
    if (!local) {
      const todos = porNome.get(chave(nome)) ?? []
      const homonimos = todos.filter((p) => !usados.has(p.id) && !reservados.has(p.id))
      mesmoNomeOcupado = todos.length > 0 && homonimos.length === 0
      if (homonimos.length > 1) {
        rejeitar(
          `Há ${homonimos.length} professores chamados "${nome}" no GradeIF; corrija em Dados (informe o SIAPE de cada um)`
        )
        continue
      }
      local = homonimos[0] ?? null
      achadoPeloNome = Boolean(local)
    }
    if (local && usados.has(local.id)) {
      rejeitar(`${local.nome} já corresponde à linha ${usados.get(local.id)}`)
      continue
    }

    if (!local) {
      if (!ativoLa) {
        foraDoGradeif.push(`${nome} (${ROTULO_STATUS[status] ?? `status ${status}`})`)
        continue
      }
      linhas.push({
        ...base,
        situacao: SITUACAO.CRIAR,
        erros: [],
        avisos: [
          ...(siape ? [] : ['Sem SIAPE no Batcaverna']),
          ...(mesmoNomeOcupado
            ? [
                `Já há "${nome}" no GradeIF, mas com o SIAPE de outro professor do Batcaverna; confira antes de gravar`,
              ]
            : []),
        ],
        mudancas: [],
        registro: { id: null, nome, siape: siape || null, email: email || null, ativo: true },
      })
      continue
    }
    usados.set(local.id, numero)

    const mudancas = []
    const avisos = []
    const registro = { id: local.id }
    if (siape && siapeLimpo(local.siape) !== siape) {
      const dono = porSiape.get(siape)
      if (dono && dono.id !== local.id) {
        rejeitar(
          `O SIAPE ${siape} já é de ${dono.nome} no GradeIF; corrija em Dados ou no Batcaverna`,
          'SIAPE'
        )
        continue
      }
      mudancas.push({ campo: 'SIAPE', chaveCampo: 'siape', de: local.siape ?? '', para: siape })
      registro.siape = siape
      if (achadoPeloNome) avisos.push('Achado pelo nome; o SIAPE do GradeIF será corrigido')
    }
    if (chave(local.nome) !== chave(nome)) {
      mudancas.push({ campo: 'Nome', chaveCampo: 'nome', de: local.nome, para: nome })
      registro.nome = nome
    }
    if (email && emailLimpo(local.email) !== email) {
      mudancas.push({ campo: 'E-mail', chaveCampo: 'email', de: local.email ?? '', para: email })
      registro.email = email
    }
    // Mudança de situação: só com a marcação do gestor (padrao: false).
    let situacaoProposta = false
    if (!ativoLa && local.ativo) {
      mudancas.push({
        campo: 'Situação',
        chaveCampo: 'ativo',
        de: 'ativo',
        para: `inativo (${ROTULO_STATUS[status] ?? status} no Batcaverna)`,
      })
      registro.ativo = false
      situacaoProposta = true
      if (local.atribuicoes) {
        avisos.push(
          `Tem ${local.atribuicoes} atribuição(ões) no período; elas não mudam ao desativar`
        )
      }
    } else if (ativoLa && !local.ativo) {
      mudancas.push({ campo: 'Situação', chaveCampo: 'ativo', de: 'inativo', para: 'ativo' })
      registro.ativo = true
      situacaoProposta = true
    }
    linhas.push({
      ...base,
      situacao: mudancas.length ? SITUACAO.ATUALIZAR : SITUACAO.INALTERADA,
      erros: [],
      avisos,
      mudancas,
      // Linhas que só mudam a situação vêm desmarcadas: o gestor decide.
      sugerida: !situacaoProposta,
      registro,
    })
  }

  const avisos = []
  if (foraDoGradeif.length) {
    avisos.push(
      `${foraDoGradeif.length} professor(es) afastado(s) ou inativo(s) no Batcaverna e sem cadastro no GradeIF não serão criados: ${listar(foraDoGradeif)}.`
    )
  }
  const comPar = new Set(usados.keys())
  const soAqui = locais.filter((p) => p.ativo && !comPar.has(p.id)).map((p) => p.nome)
  if (soAqui.length) {
    avisos.push(
      `${soAqui.length} professor(es) ativo(s) do GradeIF não estão no Batcaverna e continuam como estão: ${listar(soAqui)}.`
    )
  }
  return { linhas, avisos }
}

// Professores do GradeIF, com o número de atribuições no período (para o aviso).
async function professoresLocais(trx, periodoId) {
  return trx('professor as p')
    .leftJoin('atribuicao_professor as ap', 'ap.professor_id', 'p.id')
    .leftJoin('atribuicao as a', function () {
      this.on('a.id', 'ap.atribuicao_id')
        .andOn('a.periodo_id', trx.raw('?', [periodoId]))
        .andOnNull('a.versao_id')
    })
    .groupBy('p.id', 'p.nome', 'p.siape', 'p.email', 'p.ativo')
    .select(
      'p.id',
      'p.nome',
      'p.siape',
      'p.email',
      'p.ativo',
      trx.raw('COUNT(a.id) as atribuicoes')
    )
    .then((ps) => ps.map((p) => ({ ...p, ativo: !!p.ativo, atribuicoes: Number(p.atribuicoes) })))
}

export async function gerarPreviaProfessores(trx, periodoId, externos) {
  const { linhas, avisos } = classificarProfessores(
    externos,
    await professoresLocais(trx, periodoId)
  )
  const arquivo = {
    arquivo: 'Batcaverna · professores',
    tipo: 'professores',
    titulo: TITULO,
    colunasIgnoradas: [],
    avisos,
    linhas,
    resumo: resumir(linhas),
  }
  const alteraveis = linhas.filter(
    (l) => l.situacao === SITUACAO.CRIAR || l.situacao === SITUACAO.ATUALIZAR
  )
  return {
    arquivos: [arquivo],
    alteracoes: alteraveis.length,
    podeConfirmar: alteraveis.length > 0,
  }
}

// Grava só as linhas escolhidas (externoIds), refazendo a prévia na transação.
export async function confirmarProfessores({ periodoId, externos, escolhidas, usuarioId }) {
  return db.transaction(async (trx) => {
    const previa = await gerarPreviaProfessores(trx, periodoId, externos)
    const [arquivo] = previa.arquivos
    const marcadas = new Set(escolhidas)
    const aplicar = arquivo.linhas.filter(
      (l) =>
        marcadas.has(l.externoId) &&
        (l.situacao === SITUACAO.CRIAR || l.situacao === SITUACAO.ATUALIZAR)
    )
    if (!aplicar.length) {
      throw new ErroValidacao(
        semRegistros(previa),
        'Nenhuma linha marcada para gravar (ou o Batcaverna mudou desde a prévia).'
      )
    }
    for (const l of aplicar) {
      const { id, ...campos } = l.registro
      if (id) {
        await trx('professor').where({ id }).update(campos)
      } else {
        await trx('professor').insert({ ...campos, carga_maxima_semanal: CARGA_PADRAO })
      }
    }
    // O histórico guarda só o que foi gravado; as demais linhas viram "inalteradas".
    const gravadas = new Set(aplicar.map((l) => l.externoId))
    arquivo.linhas = arquivo.linhas.map((l) =>
      gravadas.has(l.externoId) || l.situacao === SITUACAO.REJEITAR
        ? l
        : { ...l, situacao: SITUACAO.INALTERADA, mudancas: [] }
    )
    arquivo.resumo = resumir(arquivo.linhas)
    const [importacaoId] = await trx('importacao').insert({
      periodo_id: periodoId,
      tipo: 'professores',
      arquivo: arquivo.arquivo,
      usuario_id: usuarioId ?? null,
      criadas: arquivo.resumo.criar,
      atualizadas: arquivo.resumo.atualizar,
      rejeitadas: arquivo.resumo.rejeitar,
      relatorio: JSON.stringify(relatorioDoArquivo(arquivo)),
    })
    return { ...semRegistros(previa), importacoes: [importacaoId] }
  })
}

// Resposta da API: sem os registros internos.
export function semRegistros(previa) {
  return {
    ...previa,
    arquivos: previa.arquivos.map((a) => ({
      ...a,
      linhas: a.linhas.map(({ registro: _r, ...linha }) => linha),
    })),
  }
}
