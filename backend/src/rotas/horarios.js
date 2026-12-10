// Diários de um horário (cada horário tem as suas).
//   GET    /api/periodos/:periodoId/versoes/:versaoId/diarios            do horário + fora dele
//   PUT    /api/periodos/:periodoId/versoes/:versaoId/diarios/:id        { professores, aulasSemanais, tamanhoBloco, grupoParalelo }
//   DELETE /api/periodos/:periodoId/versoes/:versaoId/diarios/:id        tira do horário (com as aulas)
//   POST   /api/periodos/:periodoId/versoes/:versaoId/diarios/adicionar  { ids: [diários da oferta] }
//   POST   /api/periodos/:periodoId/versoes/:versaoId/diarios/excluir    { ids } tira vários do horário (com as aulas)
//   POST   /api/periodos/:periodoId/versoes/:versaoId/diarios/:id/restaurar   volta ao que está na oferta
//   POST   /api/periodos/:periodoId/versoes/:versaoId/diarios/sincronizacao/previa   o que muda ao assumir a oferta
//   POST   /api/periodos/:periodoId/versoes/:versaoId/diarios/sincronizacao          { diarios, disponibilidade }
import { Router } from 'express'
import { z } from 'zod'
import { validar } from '../middlewares/validar.js'
import { exigirEditorDoHorario, exigirPerfil, PERFIS } from '../middlewares/autenticacao.js'
import * as servico from '../servicos/horarios.js'

const rotas = Router({ mergeParams: true })
rotas.use(exigirPerfil(PERFIS.GESTOR))
// Consultar: qualquer gestor. Alterar: só o editor do horário.
rotas.use(exigirEditorDoHorario((req) => (req.method === 'GET' ? null : req.params.versaoId)))

const id = z.coerce.number().int().positive()
const Horario = z.object({ periodoId: id, versaoId: id })
const Diario = Horario.extend({ id })

rotas.get('/', validar({ params: Horario }), async (req, res) => {
  res.json(await servico.listarDiarios(req.params.periodoId, req.params.versaoId))
})

rotas.post(
  '/adicionar',
  validar({
    params: Horario,
    body: z.object({ ids: z.array(z.number().int().positive()).min(1) }),
  }),
  async (req, res) => {
    const { periodoId, versaoId } = req.params
    res.status(201).json(await servico.adicionarDaOferta(periodoId, versaoId, req.body.ids))
  }
)

// Tira várias do horário de uma vez (com as aulas delas).
rotas.post(
  '/excluir',
  validar({
    params: Horario,
    body: z.object({ ids: z.array(z.number().int().positive()).min(1).max(1000) }),
  }),
  async (req, res) => {
    const { periodoId, versaoId } = req.params
    res.json(await servico.excluirDiarios(periodoId, versaoId, req.body.ids))
  }
)

// O horário assume os diários e/ou a disponibilidade da oferta do período.
rotas.post('/sincronizacao/previa', validar({ params: Horario }), async (req, res) => {
  const { periodoId, versaoId } = req.params
  res.json(await servico.previaSincroniaComOferta(periodoId, versaoId))
})

rotas.post(
  '/sincronizacao',
  validar({
    params: Horario,
    body: z.object({
      diarios: z.boolean().default(true),
      disponibilidade: z.boolean().default(true),
    }),
  }),
  async (req, res) => {
    const { periodoId, versaoId } = req.params
    res.json(await servico.sincronizarComOferta(periodoId, versaoId, req.body))
  }
)

rotas.put('/:id', validar({ params: Diario }), async (req, res) => {
  const { periodoId, versaoId, id: diarioId } = req.params
  res.json(await servico.atualizarDiario(periodoId, versaoId, diarioId, req.body ?? {}))
})

rotas.post('/:id/restaurar', validar({ params: Diario }), async (req, res) => {
  const { periodoId, versaoId, id: diarioId } = req.params
  res.json(await servico.restaurarDaOferta(periodoId, versaoId, diarioId))
})

rotas.delete('/:id', validar({ params: Diario }), async (req, res) => {
  const { periodoId, versaoId, id: diarioId } = req.params
  res.json(await servico.excluirDiario(periodoId, versaoId, diarioId))
})

export default rotas
