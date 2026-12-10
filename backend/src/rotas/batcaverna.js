// Sincronização com o Batcaverna (ver docs/sincronia.md), por período:
//   GET  .../batcaverna                situação: configurada, calendário, nº de vínculos
//   GET  .../batcaverna/calendarios    calendários do Batcaverna
//   PUT  .../batcaverna/calendario     { externoId } vincula o calendário ao período
//   GET  .../batcaverna/turmas         turmas do calendário, vínculos e sugestões
//   PUT  .../batcaverna/turmas         { itens: [{ externoId, turmaId, ignorado }] }
//   POST .../batcaverna/previa         prévia das atribuições (?versao=ID)
//   POST .../batcaverna/sincronizar    grava (busca os diários de novo)
//   POST .../batcaverna/professores/previa   prévia dos professores
//   POST .../batcaverna/professores          { escolhidas: [UUID] } grava as linhas marcadas
import { Router } from 'express'
import { z } from 'zod'
import { validar } from '../middlewares/validar.js'
import { exigirEditorDoHorario, exigirPerfil, PERFIS } from '../middlewares/autenticacao.js'
import * as servico from '../servicos/batcaverna.js'

const PeriodoParams = z.object({ periodoId: z.coerce.number().int().positive() })
const DestinoQuery = z.object({ versao: z.coerce.number().int().positive().optional() })
const Uuid = z.string().trim().min(1).max(36)

const rotas = Router({ mergeParams: true })
rotas.use(exigirPerfil(PERFIS.GESTOR))

rotas.get('/', validar({ params: PeriodoParams }), async (req, res) => {
  res.json(await servico.situacao(req.params.periodoId))
})

rotas.get('/calendarios', validar({ params: PeriodoParams }), async (req, res) => {
  res.json(await servico.calendarios(req.params.periodoId))
})

rotas.put(
  '/calendario',
  validar({ params: PeriodoParams, body: z.object({ externoId: Uuid }) }),
  async (req, res) => {
    res.json(await servico.vincularCalendario(req.params.periodoId, req.body.externoId))
  }
)

rotas.get('/turmas', validar({ params: PeriodoParams }), async (req, res) => {
  res.json(await servico.turmas(req.params.periodoId))
})

rotas.put(
  '/turmas',
  validar({
    params: PeriodoParams,
    body: z.object({
      itens: z
        .array(
          z.object({
            externoId: Uuid,
            turmaId: z.number().int().positive().nullable().default(null),
            ignorado: z.boolean().default(false),
          })
        )
        .max(1000),
    }),
  }),
  async (req, res) => {
    res.json(await servico.salvarVinculosDeTurmas(req.params.periodoId, req.body.itens))
  }
)

rotas.post('/previa', validar({ params: PeriodoParams, query: DestinoQuery }), async (req, res) => {
  res.json(
    await servico.previa(req.params.periodoId, { versaoId: req.validatedQuery.versao ?? null })
  )
})

rotas.post(
  '/sincronizar',
  validar({ params: PeriodoParams, query: DestinoQuery }),
  // Gravar num horário (?versao) altera as atribuições dele: só o editor.
  exigirEditorDoHorario((req) => req.validatedQuery.versao ?? null),
  async (req, res) => {
    const resultado = await servico.confirmar(req.params.periodoId, req.session.usuario.id, {
      versaoId: req.validatedQuery.versao ?? null,
    })
    res.status(201).json(resultado)
  }
)

rotas.post('/professores/previa', validar({ params: PeriodoParams }), async (req, res) => {
  res.json(await servico.previaProfessores(req.params.periodoId))
})

rotas.post(
  '/professores',
  validar({
    params: PeriodoParams,
    body: z.object({ escolhidas: z.array(Uuid).max(5000) }),
  }),
  async (req, res) => {
    const resultado = await servico.confirmarProfessoresDoBatcaverna(
      req.params.periodoId,
      req.session.usuario.id,
      req.body.escolhidas
    )
    res.status(201).json(resultado)
  }
)

export default rotas
