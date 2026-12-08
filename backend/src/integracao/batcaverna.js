// Sincronização com o Batcaverna: cada diário de lá vira uma atribuição aqui.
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

export const configurada = () => Boolean(env.BATCAVERNA_URL && env.BATCAVERNA_CHAVE)

const Resposta = z.object({
  calendario: z.object({ descricao: z.string().nullable().optional() }).passthrough(),
  diarios: z.array(
    z.object({
      id: z.string(),
      disciplina: z.string(),
      aulasSemana: z.number().nullable(),
      turma: z.object({ codigo: z.string(), descricao: z.string().nullable().optional() }),
      curso: z.object({ nome: z.string(), categoria: z.number().nullable() }).nullable(),
      professor: z.object({ siape: z.string(), nome: z.string() }).nullable(),
    })
  ),
})

const erroDoBatcaverna = (mensagem) => new ErroHttp(502, mensagem)

// GET /integracao/gradeif/diarios?periodo=2026.1 no Batcaverna.
export async function buscarDiarios(periodoNome) {
  if (!configurada()) {
    throw new ErroConflito(
      'A sincronização com o Batcaverna não está configurada: defina BATCAVERNA_URL e BATCAVERNA_CHAVE no servidor'
    )
  }
  const base = env.BATCAVERNA_URL.endsWith('/') ? env.BATCAVERNA_URL : `${env.BATCAVERNA_URL}/`
  const url = new URL('integracao/gradeif/diarios', base)
  url.searchParams.set('periodo', periodoNome)

  let resposta
  try {
    resposta = await fetch(url, {
      headers: { 'X-Chave-Integracao': env.BATCAVERNA_CHAVE, Accept: 'application/json' },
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
  if (resposta.status === 404) {
    throw new ErroNaoEncontrado(
      corpo?.message ?? `O Batcaverna não tem o calendário ${periodoNome}`
    )
  }
  if (resposta.status === 401 || resposta.status === 503) {
    throw erroDoBatcaverna(
      'O Batcaverna recusou a chave de integração; confira BATCAVERNA_CHAVE aqui e INTEGRACAO_CHAVE lá'
    )
  }
  if (!resposta.ok) {
    throw erroDoBatcaverna(
      `O Batcaverna respondeu com erro (${resposta.status})${corpo?.message ? `: ${corpo.message}` : ''}`
    )
  }
  const lido = Resposta.safeParse(corpo)
  if (!lido.success) throw erroDoBatcaverna('O Batcaverna respondeu num formato inesperado')
  return lido.data
}

// "20261.1.TDS.CNT.1191.1N" → { serie: 1, turno: 'N' } (último trecho do código do SUAP).
export function lerCodigoDaTurma(codigo) {
  const ultimo = String(codigo ?? '')
    .split('.')
    .pop()
    .trim()
  const m = ultimo.match(/^(\d{1,2})\s*([MVN])$/i)
  return m ? { serie: Number(m[1]), turno: m[2].toUpperCase() } : { serie: null, turno: null }
}

const NOME_DO_TURNO = { M: 'matutino', V: 'vespertino', N: 'noturno' }

// Série no formato que a oferta usa para deduzir o nível: curso anual (categoria 1
// no Batcaverna) é integrado; semestral, superior (subsequente o gestor ajusta).
function periodoDoCurso(categoria, serie) {
  if (!serie) return ''
  if (categoria === 1) return `${serie}º ano`
  if (categoria === 2) return `${serie}º período`
  return ''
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

// Converte a resposta do Batcaverna na leitura de uma planilha de oferta.
//   periodo: nome do período (vai na coluna Semestre, que a oferta confere)
//   turnos:  nomes dos turnos do período; turno que não existe aqui fica em branco
export function diariosParaOferta({ diarios }, { periodo, turnos = [] }) {
  const avisos = []
  const semProfessor = []
  const semAulas = []
  const turnosDoPeriodo = new Set(turnos.map(chave))
  const turnosAusentes = new Set()
  const porAtribuicao = new Map()

  for (const d of diarios) {
    const rotulo = `${d.turma.codigo} · ${d.disciplina}`
    if (!d.professor) {
      semProfessor.push(rotulo)
      continue
    }
    if (!d.aulasSemana || d.aulasSemana < 1) {
      semAulas.push(rotulo)
      continue
    }
    const k = `${chave(d.turma.codigo)}|${chave(d.disciplina)}`
    const existente = porAtribuicao.get(k)
    if (existente) {
      // Mesma disciplina duas vezes na turma (ex.: dividida entre professores):
      // uma atribuição só, com os professores das duas.
      if (!existente.professores.some((p) => p.siape === d.professor.siape))
        existente.professores.push(d.professor)
      existente.aulas = Math.max(existente.aulas, d.aulasSemana)
      existente.juntados++
      continue
    }
    const { serie, turno } = lerCodigoDaTurma(d.turma.codigo)
    let turnoDaLinha = ''
    if (turno) {
      if (turnosDoPeriodo.has(NOME_DO_TURNO[turno])) turnoDaLinha = NOME_DO_TURNO[turno]
      else turnosAusentes.add(NOME_DO_TURNO[turno])
    }
    porAtribuicao.set(k, {
      turma: d.turma.codigo,
      curso: d.curso?.nome ?? 'Sem curso',
      periodoCurso: periodoDoCurso(d.curso?.categoria, serie),
      disciplina: d.disciplina,
      aulas: d.aulasSemana,
      professores: [d.professor],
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
