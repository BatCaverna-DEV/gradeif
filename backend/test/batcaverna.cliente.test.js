import { createServer } from 'node:http'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { env } from '../src/config/env.js'
import {
  buscarOferta,
  configurada,
  limpo,
  listarCalendariosAtivos,
  listarProfessores,
} from '../src/integracao/batcaverna.js'

// Um Batcaverna falso: cada teste diz o que a rota responde.
const TOKEN = 'token-de-teste-123'
let responder = () => [200, []]
let ultimo = null
let servidor
let url

beforeAll(async () => {
  servidor = createServer((req, res) => {
    ultimo = { url: req.url, token: req.headers['x-integracao-token'] }
    const [status, corpo] = responder(req)
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(typeof corpo === 'string' ? corpo : JSON.stringify(corpo))
  })
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok))
  url = `http://127.0.0.1:${servidor.address().port}`
})

afterAll(() => new Promise((ok) => servidor.close(ok)))

const configurar = (valores) => Object.assign(env, valores)
// Os testes não dependem do .env local: cada um começa sem a configuração.
const original = { BATCAVERNA_URL: env.BATCAVERNA_URL, BATCAVERNA_TOKEN: env.BATCAVERNA_TOKEN }
beforeEach(() => configurar({ BATCAVERNA_URL: undefined, BATCAVERNA_TOKEN: undefined }))
afterAll(() => configurar(original))

const calendario = {
  id: 'cal-1',
  descricao: 'Calendário 2027.1',
  ano: 2027,
  semestre: 1,
  inicio: '2027-02-12',
  fim: '2027-07-23',
  status: 1,
  atualizadoEm: '2026-12-01T00:00:00.000Z',
}

describe('cliente do Batcaverna', () => {
  it('fica desligado sem URL e token', async () => {
    expect(configurada()).toBe(false)
    await expect(listarCalendariosAtivos()).rejects.toMatchObject({ status: 409 })
  })

  it('pede os calendários ativos com o token no cabeçalho', async () => {
    configurar({ BATCAVERNA_URL: url, BATCAVERNA_TOKEN: TOKEN })
    responder = () => [200, [calendario]]
    const lista = await listarCalendariosAtivos()
    expect(lista).toHaveLength(1)
    expect(lista[0].descricao).toBe('Calendário 2027.1')
    expect(ultimo).toEqual({ url: '/integracao/v1/calendarios?status=1', token: TOKEN })
  })

  it('lê a oferta e os professores', async () => {
    configurar({ BATCAVERNA_URL: `${url}/`, BATCAVERNA_TOKEN: TOKEN })
    responder = (req) =>
      req.url.startsWith('/integracao/v1/calendarios/')
        ? [
            200,
            {
              geradoEm: '2026-12-10T00:00:00.000Z',
              calendario,
              cursos: [{ id: 'c1', descricao: 'Técnico em Informática', categoria: 1, status: 1 }],
              turmas: [
                { id: 't1', codigo: '2027.1', descricao: '1º INF', status: 1, cursoId: 'c1' },
              ],
              diarios: [
                {
                  id: 'd1',
                  descricao: ' Matemática I ',
                  carga: 120,
                  aulasSemana: 3,
                  status: 1,
                  turmaId: 't1',
                  professor: null,
                },
              ],
            },
          ]
        : [200, [{ id: 'p1', nome: 'Ana', siape: '1234567', email: null, status: 1, tipo: 1 }]]
    const oferta = await buscarOferta('cal 1')
    expect(ultimo.url).toBe('/integracao/v1/calendarios/cal%201/oferta')
    expect(oferta.diarios[0].professor).toBeNull()
    expect(limpo(oferta.diarios[0].descricao)).toBe('Matemática I')
    expect(await listarProfessores()).toHaveLength(1)
  })

  it('traduz os erros do Batcaverna', async () => {
    configurar({ BATCAVERNA_URL: url, BATCAVERNA_TOKEN: TOKEN })
    responder = () => [401, { message: 'x' }]
    await expect(listarProfessores()).rejects.toMatchObject({
      status: 502,
      message: expect.stringContaining('token'),
    })
    responder = () => [503, { message: 'x' }]
    await expect(listarProfessores()).rejects.toThrow(/desligada no Batcaverna/)
    responder = () => [404, { message: 'x' }]
    await expect(buscarOferta('nada')).rejects.toMatchObject({ status: 404 })
    responder = () => [500, { message: 'falhou' }]
    await expect(listarProfessores()).rejects.toThrow(/\(500\): falhou/)
    responder = () => [200, { inesperado: true }]
    await expect(listarProfessores()).rejects.toThrow(/formato inesperado/)
  })

  it('avisa quando o Batcaverna está fora do ar', async () => {
    configurar({ BATCAVERNA_URL: 'http://127.0.0.1:1', BATCAVERNA_TOKEN: TOKEN })
    await expect(listarProfessores()).rejects.toThrow(/Não foi possível falar/)
  })
})
