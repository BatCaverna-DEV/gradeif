// Cliente da API de leitura do Batcaverna (/integracao/v1, ver INTEGRACAO.md lá):
//   GET /calendarios?status=1        → calendários ativos
//   GET /calendarios/:id/oferta      → cursos, turmas e diários do calendário
//   GET /professores                 → todos os professores, de qualquer status
// A chamada parte do servidor; o token nunca vai ao navegador.
import { z } from 'zod'
import { env } from '../config/env.js'
import { ErroConflito, ErroHttp, ErroNaoEncontrado } from '../erros.js'

const TEMPO_LIMITE = 15_000

// Status no Batcaverna. Calendário, curso, turma e diário: 1 ativo, 0 inativo.
// Professor: 1 ativo, 2 afastado, 3 inativo. Tipo do professor: 1 docente, 2 administrador.
export const ATIVO = 1
export const STATUS_PROFESSOR = Object.freeze({ ATIVO: 1, AFASTADO: 2, INATIVO: 3 })
export const TIPO_PROFESSOR = Object.freeze({ DOCENTE: 1, ADMINISTRADOR: 2 })

export const configurada = () => Boolean(env.BATCAVERNA_URL && env.BATCAVERNA_TOKEN)

const data = z.string().nullable().optional()
const numero = z.number().nullable().optional()

const Calendario = z.object({
  id: z.string(),
  descricao: z.string().nullable(),
  ano: numero,
  semestre: numero,
  inicio: data,
  fim: data,
  status: numero,
  atualizadoEm: data,
})

const Oferta = z.object({
  calendario: Calendario,
  cursos: z.array(
    z.object({
      id: z.string(),
      descricao: z.string(),
      categoria: numero,
      status: numero,
    })
  ),
  turmas: z.array(
    z.object({
      id: z.string(),
      codigo: z.string().nullable(),
      descricao: z.string().nullable(),
      turno: z.string().nullable().optional(),
      status: numero,
      cursoId: z.string().nullable(),
    })
  ),
  diarios: z.array(
    z.object({
      id: z.string(),
      descricao: z.string(),
      carga: numero,
      aulasSemana: numero,
      status: numero,
      turmaId: z.string().nullable(),
      professor: z
        .object({ id: z.string(), siape: z.string().nullable(), nome: z.string() })
        .nullable(),
    })
  ),
})

const Professor = z.object({
  id: z.string(),
  nome: z.string(),
  siape: z.string().nullable(),
  email: z.string().nullable(),
  status: numero,
  tipo: numero,
})

const erroDoBatcaverna = (mensagem) => new ErroHttp(502, mensagem)

// GET num caminho da API; devolve o JSON validado pelo esquema.
async function obter(caminho, esquema, { aoNaoEncontrar } = {}) {
  if (!configurada()) {
    throw new ErroConflito(
      'A ligação com o Batcaverna não está configurada: defina BATCAVERNA_URL e BATCAVERNA_TOKEN no servidor'
    )
  }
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
  if (resposta.status === 401) {
    throw erroDoBatcaverna(
      'O Batcaverna recusou o token de integração; confira BATCAVERNA_TOKEN aqui e INTEGRACAO_TOKEN lá'
    )
  }
  if (resposta.status === 503) {
    throw erroDoBatcaverna(
      'A integração está desligada no Batcaverna; defina INTEGRACAO_TOKEN no servidor dele'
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

export const listarCalendariosAtivos = () =>
  obter(`calendarios?status=${ATIVO}`, z.array(Calendario))

export const buscarOferta = (calendarioId) =>
  obter(`calendarios/${encodeURIComponent(calendarioId)}/oferta`, Oferta, {
    aoNaoEncontrar: 'O calendário não existe mais no Batcaverna',
  })

export const listarProfessores = () => obter('professores', z.array(Professor))

// Os textos vêm como estão no banco do Batcaverna: tira espaços sobrando.
export const limpo = (texto) =>
  String(texto ?? '')
    .replace(/\s+/g, ' ')
    .trim()
