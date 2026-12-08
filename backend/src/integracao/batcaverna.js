// Sincronização com o Batcaverna: cada diário de lá vira uma atribuição aqui.
//
// Usa a API de leitura do Batcaverna (/integracao/v1, ver INTEGRACAO.md lá):
//   GET /integracao/v1/calendarios              → acha o calendário do período
//   GET /integracao/v1/calendarios/:id/oferta   → cursos, turmas e diários
//
// Os diários são convertidos em linhas da planilha de oferta e seguem o mesmo
// caminho dela (prévia, confirmação, histórico e importação num horário), então as
// regras de identificação são as da oferta:
//   professor  → SIAPE (ou o nome, para quem ainda não tem SIAPE no GradeIF)
//   disciplina → nome
//   turma      → código da turma no Batcaverna (o do SUAP) + curso + série
//   atribuição → turma + disciplina
import { z } from 'zod'
import { env } from '../config/env.js'
import { ErroConflito, ErroHttp, ErroNaoEncontrado } from '../erros.js'
import { PLANILHAS } from '../importacao/planilhas.js'
import { chave } from '../importacao/texto.js'

const TEMPO_LIMITE = 15_000
const ATIVO = 1

export const configurada = () => Boolean(env.BATCAVERNA_URL && env.BATCAVERNA_TOKEN)

const Calendarios = z.array(
  z
    .object({
      id: z.string(),
      ano: z.number().nullable(),
      semestre: z.number().nullable(),
      status: z.number().nullable(),
    })
    .passthrough()
)

const Oferta = z.object({
  cursos: z.array(
    z.object({ id: z.string(), descricao: z.string(), categoria: z.number().nullable() })
  ),
  turmas: z.array(
    z.object({
      id: z.string(),
      codigo: z.string(),
      status: z.number().nullable(),
      cursoId: z.string().nullable(),
    })
  ),
  diarios: z.array(
    z.object({
      id: z.string(),
      descricao: z.string(),
      aulasSemana: z.number().nullable(),
      status: z.number().nullable(),
      turmaId: z.string().nullable(),
      professor: z.object({ siape: z.string(), nome: z.string() }).nullable(),
    })
  ),
})

const erroDoBatcaverna = (mensagem) => new ErroHttp(502, mensagem)

// GET num caminho da API de integração; devolve o JSON validado pelo esquema.
async function obter(caminho, esquema, { aoNaoEncontrar } = {}) {
  const base = env.BATCAVERNA_URL.endsWith('/') ? env.BATCAVERNA_URL : `${env.BATCAVERNA_URL}/`
  let resposta
  try {
    resposta = await fetch(new URL(`integracao/v1/${caminho}`, base), {
      headers: { 'X-Integracao-Token': env.BATCAVERNA_TOKEN, Accept: 'application/json' },
      signal: AbortSignal.timeout(TEMPO_LIMITE),
    })
  } catch (erro) {
    throw erroDoBatcaverna(
      erro.name === 'TimeoutError'
        ? 'O Batcaverna não respondeu a tempo; tente de novo em instantes'
        : 'Não foi possível falar com o Batcaverna; confira BATCAVERNA_URL e se o sistema está no ar'
    )
  }
  const corpo = await resposta.json().catch(() => null)
  if (resposta.status === 404 && aoNaoEncontrar) throw new ErroNaoEncontrado(aoNaoEncontrar)
  if (resposta.status === 401 || resposta.status === 503) {
    throw erroDoBatcaverna(
      'O Batcaverna recusou o token de integração; confira BATCAVERNA_TOKEN aqui e INTEGRACAO_TOKEN lá'
    )
  }
  if (!resposta.ok) {
    throw erroDoBatcaverna(
      `O Batcaverna respondeu com erro (${resposta.status})${corpo?.message ? `: ${corpo.message}` : ''}`
    )
  }
  const lido = esquema.safeParse(corpo)
  if (!lido.success) throw erroDoBatcaverna('O Batcaverna respondeu num formato inesperado')
  return lido.data
}

// Oferta do calendário do Batcaverna com o mesmo nome do período ("2027.1" → ano
// 2027, semestre 1). Havendo mais de um, vale o ativo (a lista vem do mais recente).
export async function buscarOferta(periodoNome) {
  if (!configurada()) {
    throw new ErroConflito(
      'A sincronização com o Batcaverna não está configurada: defina BATCAVERNA_URL e BATCAVERNA_TOKEN no servidor'
    )
  }
  const partes = String(periodoNome).match(/^(\d{4})\.(\d)$/)
  if (!partes) {
    throw new ErroConflito(
      `O período ${periodoNome} não está no formato ano.semestre (ex.: 2027.1), que identifica o calendário no Batcaverna`
    )
  }
  const [ano, semestre] = [Number(partes[1]), Number(partes[2])]
  const calendarios = (await obter('calendarios', Calendarios)).filter(
    (c) => c.ano === ano && c.semestre === semestre
  )
  const calendario = calendarios.find((c) => c.status === ATIVO) ?? calendarios[0]
  const naoTem = `O Batcaverna não tem o calendário ${periodoNome}`
  if (!calendario) throw new ErroNaoEncontrado(naoTem)
  return obter(`calendarios/${encodeURIComponent(calendario.id)}/oferta`, Oferta, {
    aoNaoEncontrar: naoTem,
  })
}

// Os textos vêm como estão no banco do Batcaverna: tira espaços sobrando.
const limpo = (texto) =>
  String(texto ?? '')
    .replace(/\s+/g, ' ')
    .trim()

// "20261.1.TDS.CNT.1191.1N" → { serie: 1, turno: 'N' } (último trecho do código do SUAP).
export function lerCodigoDaTurma(codigo) {
  const ultimo = limpo(codigo).split('.').pop()
  const m = ultimo.match(/^(\d{1,2})\s*([MVN])$/i)
  return m ? { serie: Number(m[1]), turno: m[2].toUpperCase() } : { serie: null, turno: null }
}

const NOME_DO_TURNO = { M: 'matutino', V: 'vespertino', N: 'noturno' }

// Série no formato que a oferta usa para deduzir o nível. Categoria do curso no
// Batcaverna: 1 = 40 h/aula (anual, integrado), 2 = 20 h/aula (semestral,
// subsequente), 3 = superior.
const SERIE_POR_CATEGORIA = { 1: 'ano', 2: 'módulo', 3: 'período' }
function periodoDoCurso(categoria, serie) {
  const palavra = SERIE_POR_CATEGORIA[categoria]
  return serie && palavra ? `${serie}º ${palavra}` : ''
}

const COLUNAS = [
  'semestre',
  'turma',
  'curso',
  'periodoCurso',
  'disciplina',
  'aulasSemanais',
  'professores',
  'siapes',
  'turno',
]

// Converte a oferta do Batcaverna na leitura de uma planilha de oferta. Entram só
// os diários ativos de turmas ativas.
//   periodo: nome do período (vai na coluna Semestre, que a oferta confere)
//   turnos:  nomes dos turnos do período; turno que não existe aqui fica em branco
export function diariosParaOferta({ cursos, turmas, diarios }, { periodo, turnos = [] }) {
  const avisos = []
  const semProfessor = []
  const semAulas = []
  const turnosDoPeriodo = new Set(turnos.map(chave))
  const turnosAusentes = new Set()
  const porAtribuicao = new Map()
  const cursoPorId = new Map(cursos.map((c) => [c.id, c]))
  const turmaPorId = new Map(turmas.filter((t) => t.status === ATIVO).map((t) => [t.id, t]))

  for (const d of diarios) {
    const turma = turmaPorId.get(d.turmaId)
    if (d.status !== ATIVO || !turma) continue
    const codigo = limpo(turma.codigo)
    const disciplina = limpo(d.descricao)
    const rotulo = `${codigo} · ${disciplina}`
    if (!d.professor) {
      semProfessor.push(rotulo)
      continue
    }
    if (!d.aulasSemana || d.aulasSemana < 1) {
      semAulas.push(rotulo)
      continue
    }
    const professor = { siape: limpo(d.professor.siape), nome: limpo(d.professor.nome) }
    const k = `${chave(codigo)}|${chave(disciplina)}`
    const existente = porAtribuicao.get(k)
    if (existente) {
      // Mesma disciplina duas vezes na turma (ex.: dividida entre professores):
      // uma atribuição só, com os professores das duas.
      if (!existente.professores.some((p) => p.siape === professor.siape))
        existente.professores.push(professor)
      existente.aulas = Math.max(existente.aulas, d.aulasSemana)
      existente.juntados++
      continue
    }
    const curso = cursoPorId.get(turma.cursoId)
    const { serie, turno } = lerCodigoDaTurma(codigo)
    let turnoDaLinha = ''
    if (turno) {
      if (turnosDoPeriodo.has(NOME_DO_TURNO[turno])) turnoDaLinha = NOME_DO_TURNO[turno]
      else turnosAusentes.add(NOME_DO_TURNO[turno])
    }
    porAtribuicao.set(k, {
      turma: codigo,
      curso: limpo(curso?.descricao) || 'Sem curso',
      periodoCurso: periodoDoCurso(curso?.categoria, serie),
      disciplina,
      aulas: d.aulasSemana,
      professores: [professor],
      turno: turnoDaLinha,
      juntados: 0,
    })
  }

  const listar = (itens) => itens.slice(0, 8).join('; ') + (itens.length > 8 ? '…' : '')
  if (semProfessor.length) {
    avisos.push(
      `${semProfessor.length} diário(s) do Batcaverna ainda sem professor ficaram de fora: ${listar(semProfessor)}. Sincronize de novo depois que forem assumidos.`
    )
  }
  if (semAulas.length) {
    avisos.push(
      `${semAulas.length} diário(s) sem aulas por semana no Batcaverna ficaram de fora: ${listar(semAulas)}.`
    )
  }
  const juntados = [...porAtribuicao.values()].filter((a) => a.juntados)
  if (juntados.length) {
    avisos.push(
      `${juntados.length} disciplina(s) aparecem em mais de um diário da mesma turma e viraram uma atribuição só, com os professores de todos: ${listar(juntados.map((a) => `${a.turma} · ${a.disciplina}`))}.`
    )
  }
  if (turnosAusentes.size) {
    avisos.push(
      `O período não tem o(s) turno(s) ${[...turnosAusentes].join(', ')}; as turmas desses turnos ficam com todos os turnos até você ajustar em Dados.`
    )
  }

  const colunas = PLANILHAS.oferta.colunas
  const rotulo = (campo) => colunas.find((c) => c.campo === campo).rotulo
  const linhas = [...porAtribuicao.values()].map((a, i) => {
    const valores = {
      semestre: periodo,
      turma: a.turma,
      curso: a.curso,
      periodoCurso: a.periodoCurso,
      disciplina: a.disciplina,
      aulasSemanais: String(a.aulas),
      professores: a.professores.map((p) => p.nome).join(', '),
      siapes: a.professores.map((p) => p.siape).join(', '),
      turno: a.turno,
    }
    // numero: como numa planilha com cabeçalho na linha 1.
    return { numero: i + 2, valores: COLUNAS.map((c) => valores[c]) }
  })

  return {
    leitura: { formato: 'batcaverna', cabecalhos: COLUNAS.map(rotulo), linhas },
    avisos,
  }
}
