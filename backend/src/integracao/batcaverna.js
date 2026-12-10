// Cliente da API de leitura do Batcaverna (/integracao/v1, ver INTEGRACAO.md lá).
//   GET /integracao/v1/calendarios              → calendários
//   GET /integracao/v1/calendarios/:id/oferta   → cursos, turmas e diários do calendário
// A chamada parte do servidor; o token nunca vai ao navegador.
import { z } from 'zod'
import { env } from '../config/env.js'
import { ErroConflito, ErroHttp, ErroNaoEncontrado } from '../erros.js'

const TEMPO_LIMITE = 15_000
export const ATIVO = 1

export const configurada = () => Boolean(env.BATCAVERNA_URL && env.BATCAVERNA_TOKEN)

const Calendario = z
  .object({
    id: z.string(),
    descricao: z.string().nullable(),
    ano: z.number().nullable(),
    semestre: z.number().nullable(),
    inicio: z.string().nullable().optional(),
    fim: z.string().nullable().optional(),
    status: z.number().nullable(),
  })
  .passthrough()

const Oferta = z.object({
  calendario: Calendario,
  cursos: z.array(
    z.object({ id: z.string(), descricao: z.string(), categoria: z.number().nullable() })
  ),
  turmas: z.array(
    z.object({
      id: z.string(),
      codigo: z.string(),
      descricao: z.string().nullable(),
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
  if (!configurada()) {
    throw new ErroConflito(
      'A sincronização com o Batcaverna não está configurada: defina BATCAVERNA_URL e BATCAVERNA_TOKEN no servidor'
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

export const listarCalendarios = () => obter('calendarios', z.array(Calendario))

// Status do professor no Batcaverna: 1 ativo, 2 afastado, 3 inativo.
export const STATUS_PROFESSOR = Object.freeze({ ATIVO: 1, AFASTADO: 2, INATIVO: 3 })

const Professor = z
  .object({
    id: z.string(),
    nome: z.string(),
    siape: z.string().nullable(),
    email: z.string().nullable(),
    status: z.number().nullable(),
    tipo: z.number().nullable().optional(),
  })
  .passthrough()

export const listarProfessores = () => obter('professores', z.array(Professor))

export const buscarOferta = (calendarioId) =>
  obter(`calendarios/${encodeURIComponent(calendarioId)}/oferta`, Oferta, {
    aoNaoEncontrar:
      'O calendário vinculado não existe mais no Batcaverna; escolha o calendário de novo',
  })

// Os textos vêm como estão no banco do Batcaverna: tira espaços sobrando.
export const limpo = (texto) =>
  String(texto ?? '')
    .replace(/\s+/g, ' ')
    .trim()

// "20261.1.TDS.CNT.1191.1N" → { serie: 1, turno: 'N' } (último trecho do código do
// SUAP). Outros formatos ("ADS.REG.2026.1", "2026.2-BAD") não dizem série nem turno.
export function lerCodigoDaTurma(codigo) {
  const ultimo = limpo(codigo).split('.').pop()
  const m = ultimo.match(/^(\d{1,2})\s*([MVN])$/i)
  return m ? { serie: Number(m[1]), turno: m[2].toUpperCase() } : { serie: null, turno: null }
}
