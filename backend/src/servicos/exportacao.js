// F5-02 a F5-04 — Exportações de uma versão.
//   PDF por turma, por professor e por sala: uma página por recurso, pronta para mural.
//   PDF consolidado do campus: capa com sumário e todas as turmas, professores e salas.
//   XLSX: todas as aulas em lista, uma por linha, para lançar no SUAP.

import path from 'node:path'
import ExcelJS from 'exceljs'
import pdfmake from 'pdfmake'
import fontesRoboto from 'pdfmake/fonts/Roboto.js'
import { db } from '../db/knex.js'
import { ErroNaoEncontrado, ErroValidacao } from '../erros.js'
import { obterGradeHoraria } from './periodos.js'
import { aulasDaVersao, resumoVersao } from './versoes.js'

// pdfmake no servidor: só as fontes Roboto do próprio pacote; nada de URL externa.
// path.resolve normaliza as barras (no Windows o pacote mistura "/" e "\").
const pastaFontes = path.resolve(path.dirname(fontesRoboto.Roboto.normal))
pdfmake.setFonts(fontesRoboto)
pdfmake.setUrlAccessPolicy(() => false)
pdfmake.setLocalAccessPolicy((caminho) => path.resolve(caminho).startsWith(pastaFontes))

const DIAS = ['', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo']
const INSTITUICAO = 'IFMA Campus Coelho Neto'

export const TIPOS_PDF = ['turma', 'professor', 'sala', 'campus']
const TITULOS = { turma: 'Turmas', professor: 'Professores', sala: 'Salas' }

const dataHora = (d = new Date()) =>
  d.toLocaleString('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'America/Fortaleza',
  })

// Nome de arquivo sem acento nem espaço.
export const nomeDeArquivo = (...partes) =>
  partes
    .filter(Boolean)
    .join('-')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^A-Za-z0-9.-]+/g, '-')
    .replace(/-+/g, '-')
    .toLowerCase()

// Tudo o que as exportações precisam de uma versão.
export async function carregarGrade(periodoId, versaoId) {
  const periodo = await db('periodo_letivo').where({ id: periodoId }).first()
  if (!periodo) throw new ErroNaoEncontrado('Período letivo não encontrado')
  const versao = await resumoVersao(periodoId, versaoId)
  const [gradeHoraria, aulas, turmas] = await Promise.all([
    obterGradeHoraria(periodoId),
    aulasDaVersao(periodoId, versaoId),
    db('turma').where({ periodo_id: periodoId }).orderBy('codigo'),
  ])
  const professores = new Map()
  const salas = new Map()
  for (const a of aulas) {
    for (const p of a.professores) professores.set(p.id, p.nome)
    if (a.salaId) salas.set(a.salaId, a.sala)
  }
  const ordenar = (mapa) =>
    [...mapa].map(([id, nome]) => ({ id, nome })).sort((x, y) => x.nome.localeCompare(y.nome))
  return {
    periodo: { id: periodo.id, descricao: periodo.descricao },
    versao,
    gradeHoraria,
    aulas,
    recursos: {
      turma: turmas.map((t) => ({
        id: t.id,
        nome: t.codigo,
        turnos:
          typeof t.turnos_permitidos === 'string'
            ? JSON.parse(t.turnos_permitidos)
            : t.turnos_permitidos,
        // Falso para turma vinda da oferta sem turno: "turnos" traz todos, por enquanto.
        turnosDefinidos: t.turnos_definidos == null ? true : !!t.turnos_definidos,
      })),
      professor: ordenar(professores),
      sala: ordenar(salas),
    },
  }
}

const daVisao = (tipo, id) => (a) => {
  if (tipo === 'turma') return a.turmaId === id
  if (tipo === 'professor') return a.professores.some((p) => p.id === id)
  return a.salaId === id
}

// ---------- PDF ----------
// Visual: cabeçalho com a marca do IF, nome do recurso em destaque, período, turno e
// a versão (publicada ou não) num selo; grade em "ladrilhos" separados por espaço
// branco. As aulas ficam sem cor: fundo cinza neutro e texto preto, para imprimir bem
// em impressora preto e branco; tempo vago fica num cinza mais claro.

const COR = {
  tinta: '#000000',
  suave: '#52606d',
  fraco: '#7b8794',
  filete: '#cbd2d9',
  vazio: '#f5f6f8',
  aula: '#eceef1',
  verde: '#1f5e22',
  aviso: '#a8410f',
  alerta: '#000000',
  alertaFundo: '#e4e7eb',
}
const VAO = 2.5 // espaço branco entre os ladrilhos
const ROTULO_INSTITUICAO = 'INSTITUTO FEDERAL DO MARANHÃO · CAMPUS COELHO NETO'

// Fundo e texto das aulas: o mesmo para todas as disciplinas, sem cor.
function coresDasDisciplinas(aulas) {
  return new Map(aulas.map((a) => [a.disciplina, [COR.aula, COR.tinta]]))
}

const situacaoDa = (versao) =>
  versao.publicada ? 'versão publicada' : 'versão de trabalho, não publicada'

// Selo da versão, à direita do cabeçalho: borda contínua se publicada, tracejada se não.
function seloDaVersao(versao) {
  const cor = versao.publicada ? COR.verde : COR.aviso
  return {
    width: 'auto',
    table: {
      body: [
        [
          {
            stack: [
              { text: versao.nome, bold: true, fontSize: 9, color: COR.tinta },
              {
                text: versao.publicada ? 'PUBLICADA' : 'NÃO PUBLICADA',
                fontSize: 6.5,
                bold: true,
                color: cor,
                characterSpacing: 0.6,
                margin: [0, 1, 0, 0],
              },
            ],
            alignment: 'center',
          },
        ],
      ],
    },
    layout: {
      hLineWidth: () => 0.9,
      vLineWidth: () => 0.9,
      hLineColor: () => cor,
      vLineColor: () => cor,
      hLineStyle: () => (versao.publicada ? null : { dash: { length: 2.5, space: 1.5 } }),
      vLineStyle: () => (versao.publicada ? null : { dash: { length: 2.5, space: 1.5 } }),
      paddingLeft: () => 8,
      paddingRight: () => 8,
      paddingTop: () => 4,
      paddingBottom: () => 4,
    },
  }
}

// Cabeçalho de página: marca, rótulo da instituição, nome do recurso e linha de contexto.
const ALTURA_CABECALHO_PAGINA = 58
function cabecalhoDaPagina(
  dados,
  { titulo, contexto, largura, tocItem = false, pageBreak, pageOrientation }
) {
  return {
    stack: [
      {
        columns: [
          logoIF(9, 1.8),
          {
            stack: [
              {
                text: ROTULO_INSTITUICAO,
                fontSize: 7,
                bold: true,
                color: COR.verde,
                characterSpacing: 0.8,
              },
              { text: titulo, fontSize: 21, bold: true, color: COR.tinta, tocItem },
              { text: contexto, fontSize: 9.5, color: COR.suave },
            ],
            margin: [10, 0, 0, 0],
          },
          seloDaVersao(dados.versao),
        ],
        columnGap: 0,
      },
      {
        canvas: [
          { type: 'line', x1: 0, y1: 0, x2: largura, y2: 0, lineWidth: 0.6, lineColor: COR.filete },
        ],
        margin: [0, 7, 0, 0],
      },
    ],
    margin: [0, 0, 0, 8],
    pageBreak,
    pageOrientation,
  }
}

// Cabeçalho dos dias, comum às grades.
const celulaDoDia = (d, tamanho) => ({
  text: DIAS[d].toUpperCase(),
  bold: true,
  fontSize: tamanho,
  color: COR.tinta,
  characterSpacing: 0.8,
  alignment: 'center',
})

const nomesProfessores = (a) => a.professores.map((p) => p.nome).join(', ') || 'sem professor'
const nomesCurtos = (a) => a.professores.map((p) => nomeCurto(p.nome)).join(', ') || 'sem professor'

// Texto do ladrilho conforme a visão: [destaque, complemento, linha de baixo].
function linhasDaAula(tipo, a) {
  if (tipo === 'turma') return [a.sigla, '', `${nomesProfessores(a)} · ${a.sala ?? 'sem sala'}`]
  if (tipo === 'professor') return [a.sigla, a.turma, a.sala ?? 'sem sala']
  return [a.sigla, a.turma, nomesCurtos(a)]
}

// Legenda das siglas (professor e sala): sigla colorida e nome da disciplina, em colunas.
function legendaDasDisciplinas(aulas, cores) {
  const itens = [...new Map(aulas.map((a) => [a.disciplina, a.sigla]))]
    .map(([disciplina, sigla]) => ({ disciplina, sigla }))
    .sort((x, y) => x.sigla.localeCompare(y.sigla))
  if (!itens.length) return { itens: 0, bloco: null }
  const POR_LINHA = 4
  const corpo = []
  for (let i = 0; i < itens.length; i += POR_LINHA) {
    const linha = []
    for (let k = 0; k < POR_LINHA; k++) {
      const item = itens[i + k]
      if (!item) {
        linha.push('', '')
        continue
      }
      const [fundo, texto] = cores.get(item.disciplina)
      linha.push(
        { text: item.sigla, bold: true, color: texto, fillColor: fundo, alignment: 'center' },
        { text: item.disciplina, color: COR.suave }
      )
    }
    corpo.push(linha)
  }
  return {
    itens: corpo.length,
    bloco: {
      table: {
        widths: Array.from({ length: POR_LINHA }, () => [34, '*']).flat(),
        body: corpo,
      },
      layout: {
        hLineWidth: () => 2,
        vLineWidth: (i) => (i % 2 === 0 ? 8 : 4),
        hLineColor: () => '#ffffff',
        vLineColor: () => '#ffffff',
        paddingTop: () => 1.5,
        paddingBottom: () => 1.5,
        paddingLeft: () => 3,
        paddingRight: () => 3,
      },
      fontSize: 7.5,
      margin: [0, 6, 0, 0],
    },
  }
}

// Grade de professor ou sala: tempo à esquerda, dias no alto, um ladrilho por aula.
function tabelaDaGrade(dados, tipo, recurso, { alturaUtil, legenda }) {
  const { gradeHoraria } = dados
  const aulas = dados.aulas.filter(daVisao(tipo, recurso.id))
  const cores = coresDasDisciplinas(aulas)
  const horario = new Map(gradeHoraria.horarios.map((h) => [h.id, h]))
  const porCelula = new Map()
  // Só os turnos em que há aula; sem aula, os permitidos da turma.
  const usados = new Set()
  for (const a of aulas) {
    const h = horario.get(a.horarioId)
    if (!h) continue
    usados.add(h.turnoId)
    const chave = `${h.turnoId}|${h.diaSemana}|${h.ordem}`
    if (!porCelula.has(chave)) porCelula.set(chave, [])
    porCelula.get(chave).push(a)
  }
  if (!usados.size) for (const t of recurso.turnos ?? []) usados.add(t)
  const turnos = gradeHoraria.turnos.filter((t) => usados.has(t.id))
  const lista = turnos.length ? turnos : gradeHoraria.turnos
  const dias = gradeHoraria.dias

  // Altura mínima dos tempos: a grade ocupa a página, sem passar dela. Com muitos tempos
  // (três turnos), cada aula vai numa linha só.
  const tempos = lista.reduce((s, t) => s + t.tempos.length, 0)
  // Alturas reais das linhas, com espaçamento interno e vão: dias 18 + 6,5 + 1,4;
  // turno 8,2 + 7 + vão.
  const ALTURA_DIAS = 18
  const ALTURA_TURNO = 18
  // Tempo com sobreposição cresce: cada aula a mais e o aviso ocupam altura própria.
  const excedente = (bloco) => {
    const porTempoDaGrade = new Map()
    for (const [chave, cel] of porCelula) {
      const [turno, , ordem] = chave.split('|')
      const extra = cel.length > 1 ? (cel.length - 1) * bloco + 8.5 : 0
      const k = `${turno}|${ordem}`
      porTempoDaGrade.set(k, Math.max(porTempoDaGrade.get(k) ?? 0, extra))
    }
    return [...porTempoDaGrade.values()].reduce((s, v) => s + v, 0)
  }
  const livre = alturaUtil - ALTURA_DIAS - 8 - lista.length * ALTURA_TURNO - legenda
  let porTempo = (livre - excedente(21)) / Math.max(tempos, 1)
  const compacto = porTempo < 30
  if (compacto) porTempo = (livre - excedente(10.5)) / Math.max(tempos, 1)
  const espacoInterno = (compacto ? 3.5 : 6.5) + VAO
  const minimo = Math.floor(Math.max(compacto ? 10 : 20, Math.min(56, porTempo - espacoInterno)))

  const corpo = [[{ text: '' }, ...dias.map((d) => celulaDoDia(d, 8))]]
  const tipos = ['dias']
  for (const turno of lista) {
    const faixa = turno.tempos.length
      ? ` · ${turno.tempos[0].horaInicio}–${turno.tempos.at(-1).horaFim}`
      : ''
    corpo.push([
      {
        text: [
          { text: turno.nome.toUpperCase(), bold: true, color: COR.verde, characterSpacing: 0.8 },
          { text: faixa, color: COR.fraco },
        ],
        fontSize: 7,
        colSpan: dias.length + 1,
      },
      ...dias.map(() => ''),
    ])
    tipos.push('turno')
    for (const tempo of turno.tempos) {
      corpo.push([
        compacto
          ? {
              text: [
                { text: `${tempo.ordem}º `, bold: true, fontSize: 8.5, color: COR.tinta },
                { text: tempo.horaInicio, fontSize: 6.5, color: COR.fraco },
              ],
            }
          : {
              stack: [
                { text: `${tempo.ordem}º`, bold: true, fontSize: 10, color: COR.tinta },
                { text: `${tempo.horaInicio}–${tempo.horaFim}`, fontSize: 6.5, color: COR.fraco },
              ],
            },
        ...dias.map((d) => {
          const cel = porCelula.get(`${turno.id}|${d}|${tempo.ordem}`) ?? []
          if (!cel.length) return { text: '', fillColor: COR.vazio }
          const sobreposicao = cel.length > 1
          const blocos = cel.map((a, k) => {
            const [destaque, complemento, baixo] = linhasDaAula(tipo, a)
            const [, corTexto] = cores.get(a.disciplina)
            if (compacto)
              return {
                text: [
                  { text: destaque, bold: true, color: corTexto },
                  complemento ? { text: `  ${complemento}`, bold: true, color: COR.tinta } : '',
                  { text: `  ·  ${baixo}`, color: COR.tinta, fontSize: 6.5 },
                ],
                fontSize: 7.5,
                margin: [0, k ? 1.5 : 0, 0, 0],
              }
            return {
              stack: [
                {
                  text: [
                    { text: destaque, bold: true, color: corTexto },
                    complemento ? { text: `  ${complemento}`, bold: true, color: COR.tinta } : '',
                  ],
                  fontSize: 8.5,
                },
                { text: baixo, fontSize: 7, color: COR.tinta },
              ],
              margin: [0, k ? 3 : 0, 0, 0],
            }
          })
          return {
            stack: sobreposicao
              ? [
                  {
                    text: `SOBREPOSIÇÃO · ${cel.length} AULAS`,
                    bold: true,
                    fontSize: 6,
                    color: COR.alerta,
                    characterSpacing: 0.4,
                    margin: [0, 0, 0, 1.5],
                  },
                  ...blocos,
                ]
              : blocos,
            fillColor: sobreposicao ? COR.alertaFundo : cores.get(cel[0].disciplina)[0],
          }
        }),
      ])
      tipos.push('tempo')
    }
  }

  return {
    tabela: {
      table: {
        headerRows: 1,
        dontBreakRows: true,
        widths: [46, ...dias.map(() => '*')],
        heights: (i) => (tipos[i] === 'tempo' ? minimo : tipos[i] === 'dias' ? ALTURA_DIAS : 0),
        body: corpo,
      },
      layout: {
        hLineWidth: (i) => {
          if (i === 0 || i === corpo.length) return 0
          if (i === 1) return 1.4
          return VAO
        },
        vLineWidth: (i, no) => (i === 0 || i === no.table.widths.length ? 0 : VAO),
        hLineColor: (i) => (i === 1 ? COR.verde : '#ffffff'),
        vLineColor: () => '#ffffff',
        paddingLeft: () => 4,
        paddingRight: () => 4,
        paddingTop: (i) => (tipos[i] === 'turno' ? 6 : compacto ? 2 : 3.5),
        paddingBottom: (i) => (tipos[i] === 'turno' ? 1 : compacto ? 1.5 : 3),
      },
    },
    aulas,
    cores,
  }
}

// ---------- Página da turma (modelo do campus, em versão moderna) ----------
// Mantém o modelo do campus: em cada tempo, a disciplina (maior, em negrito) no alto e o
// professor embaixo. Turma de um turno sai em paisagem; de dois ou mais, em retrato.

const A4 = { largura: 595.28, altura: 841.89 }
const IF_VERDE = '#2f9e41'
const IF_VERMELHO = '#c8191e'

// Marca do Instituto Federal: círculo vermelho e quadrados verdes (3, 2, 3, 2).
function logoIF(lado = 11, espaco = 2) {
  const linhas = [3, 2, 3, 2]
  const formas = []
  linhas.forEach((n, l) => {
    for (let c = 0; c < n; c++) {
      const x = c * (lado + espaco)
      const y = l * (lado + espaco)
      formas.push(
        l === 0 && c === 0
          ? {
              type: 'ellipse',
              x: x + lado / 2,
              y: y + lado / 2,
              r1: lado / 2,
              r2: lado / 2,
              color: IF_VERMELHO,
            }
          : { type: 'rect', x, y, w: lado, h: lado, color: IF_VERDE }
      )
    }
  })
  return { canvas: formas, width: 3 * lado + 2 * espaco }
}

// Estimativa de quebra de linha (Roboto: largura média do caractere em "em"), para
// escolher o maior tamanho de fonte que cabe na célula sem alargar a coluna nem
// esticar a linha da tabela (o que empurraria o quadro para outra página).
const EM = { normal: 0.56, negrito: 0.6 }
const ALTURA_DA_LINHA = 1.17

function linhasDoTexto(texto, tamanho, largura, negrito) {
  const em = (negrito ? EM.negrito : EM.normal) * tamanho
  let linhas = 1
  let atual = 0
  for (const palavra of texto.split(/\s+/).filter(Boolean)) {
    const w = palavra.length * em
    if (w > largura) return Infinity
    const comEspaco = atual ? atual + em * 0.5 + w : w
    if (comEspaco > largura) {
      linhas++
      atual = w
    } else atual = comEspaco
  }
  return linhas
}

export function tamanhoQueCabe(texto, { base, minimo, largura, altura, negrito = false }) {
  for (let t = base; t > minimo; t -= 0.5) {
    if (linhasDoTexto(texto, t, largura, negrito) * t * ALTURA_DA_LINHA <= altura) return t
  }
  return minimo
}

const horaCurta = (h) => h.replace(/^0(\d)/, '$1')
// "Maria Irisnete Barbosa Lima" → "Maria Lima", como no modelo.
function nomeCurto(nome) {
  const partes = nome.trim().split(/\s+/)
  return partes.length > 2 ? `${partes[0]} ${partes.at(-1)}` : nome.trim()
}

// Turnos da página, na ordem do período: os definidos para a turma (mesmo vazios,
// como no modelo) e os que têm aula. Turma com turno "a definir" fica só com os
// turnos em que tem aula.
function turnosDaTurma(dados, turma, aulas) {
  const horario = new Map(dados.gradeHoraria.horarios.map((h) => [h.id, h]))
  const usados = new Set(turma.turnosDefinidos === false ? [] : (turma.turnos ?? []))
  for (const a of aulas) {
    const h = horario.get(a.horarioId)
    if (h) usados.add(h.turnoId)
  }
  if (!usados.size) for (const t of turma.turnos ?? []) usados.add(t)
  const lista = dados.gradeHoraria.turnos.filter((t) => usados.has(t.id))
  return lista.length ? lista : dados.gradeHoraria.turnos
}

export const orientacaoDaTurma = (turnos) => (turnos.length <= 1 ? 'landscape' : 'portrait')

// Turmas agrupadas pelo turno principal, na ordem dos turnos do período (matutino,
// vespertino, noturno) e, dentro de cada grupo, por nome. O turno principal é o que tem
// mais aulas da turma (no empate, o que vem antes); sem aulas, o primeiro turno permitido.
// Turma sem nenhum turno fica num último grupo, "Sem turno definido".
export function agruparTurmasPorTurno(dados) {
  const { turnos } = dados.gradeHoraria
  const ordemDoTurno = new Map(turnos.map((t, i) => [t.id, t.ordem ?? i]))
  const horario = new Map(dados.gradeHoraria.horarios.map((h) => [h.id, h]))
  const contagem = new Map()
  for (const a of dados.aulas) {
    const h = horario.get(a.horarioId)
    if (!h) continue
    const porTurno = contagem.get(a.turmaId) ?? new Map()
    porTurno.set(h.turnoId, (porTurno.get(h.turnoId) ?? 0) + 1)
    contagem.set(a.turmaId, porTurno)
  }
  const ordemDaTurma = (turma) => {
    const porTurno = contagem.get(turma.id)
    let candidatos = porTurno ? [...porTurno.keys()] : []
    if (porTurno) {
      const maior = Math.max(...porTurno.values())
      candidatos = candidatos.filter((id) => porTurno.get(id) === maior)
    } else if (turma.turnosDefinidos !== false) candidatos = turma.turnos ?? []
    const ordens = candidatos.map((id) => ordemDoTurno.get(id)).filter((o) => o != null)
    return ordens.length ? Math.min(...ordens) : Infinity
  }
  const porNome = (x, y) => x.nome.localeCompare(y.nome, 'pt-BR', { numeric: true })
  const grupos = new Map()
  for (const turma of dados.recursos.turma) {
    const ordem = ordemDaTurma(turma)
    if (!grupos.has(ordem)) grupos.set(ordem, [])
    grupos.get(ordem).push(turma)
  }
  return [...grupos]
    .sort(([x], [y]) => x - y)
    .map(([ordem, turmas]) => {
      const turno = turnos.find((t, i) => (t.ordem ?? i) === ordem)
      return {
        turno: turno ?? null,
        nome: turno ? turno.nome : 'Sem turno definido',
        turmas: turmas.sort(porNome),
      }
    })
}

export const ordenarTurmasPorTurno = (dados) =>
  agruparTurmasPorTurno(dados).flatMap((g) => g.turmas)

// Faixa que abre cada grupo de turno: nome do turno, horário e quantas turmas.
const ALTURA_FAIXA = 24 // faixa de 19,5 + vão de 4
function faixaDoTurno(grupo, { largura, pageBreak, pageOrientation }) {
  const { turno, turmas } = grupo
  const faixa = turno?.tempos?.length
    ? `  ·  ${horaCurta(turno.tempos[0].horaInicio)} às ${horaCurta(turno.tempos.at(-1).horaFim)}`
    : ''
  const n = turmas.length
  return {
    table: {
      widths: [largura],
      body: [
        [
          {
            text: [
              { text: `TURNO ${grupo.nome.toUpperCase()}`, bold: true, characterSpacing: 1.2 },
              { text: faixa, color: '#d7efd9' },
              { text: `  ·  ${n} ${n === 1 ? 'turma' : 'turmas'}`, color: '#d7efd9' },
            ],
            color: '#ffffff',
            fillColor: COR.verde,
            fontSize: 9,
          },
        ],
      ],
    },
    layout: {
      hLineWidth: () => 0,
      vLineWidth: () => 0,
      paddingLeft: () => 8,
      paddingRight: () => 8,
      paddingTop: () => 4,
      paddingBottom: () => 4,
    },
    margin: [0, 0, 0, 4],
    pageBreak,
    pageOrientation,
  }
}

function paginaDaTurma(dados, turma, { quebra, sumario, margens, grupo = null }) {
  const { gradeHoraria, periodo } = dados
  const aulas = dados.aulas.filter(daVisao('turma', turma.id))
  const cores = coresDasDisciplinas(aulas)
  const horario = new Map(gradeHoraria.horarios.map((h) => [h.id, h]))
  const turnos = turnosDaTurma(dados, turma, aulas)
  const orientacao = orientacaoDaTurma(turnos)
  const retrato = orientacao === 'portrait'
  const dias = gradeHoraria.dias
  const variosTurnos = turnos.length > 1

  const porCelula = new Map()
  const aulasPorTurno = new Map()
  for (const a of aulas) {
    const h = horario.get(a.horarioId)
    if (!h) continue
    const chave = `${h.turnoId}|${h.diaSemana}|${h.ordem}`
    if (!porCelula.has(chave)) porCelula.set(chave, [])
    porCelula.get(chave).push(a)
    aulasPorTurno.set(h.turnoId, (aulasPorTurno.get(h.turnoId) ?? 0) + 1)
  }
  // Turno do título: o que concentra as aulas da turma (como no modelo).
  const principal = [...turnos].sort(
    (x, y) => (aulasPorTurno.get(y.id) ?? 0) - (aulasPorTurno.get(x.id) ?? 0)
  )[0]

  // Alturas: o quadro ocupa a página toda, como no modelo.
  const pagina = retrato ? A4 : { largura: A4.altura, altura: A4.largura }
  const [esquerda, topo, direita, base] = margens
  const alturaDias = retrato ? 24 : 22
  const ALTURA_TURNO = 18
  const totalTempos = turnos.reduce((s, t) => s + t.tempos.length, 0)
  const PAD = 2
  // Os vãos entre os ladrilhos também ocupam altura; a folga evita que o fim vá para
  // outra página.
  const vaos = 1.4 + totalTempos * VAO + (variosTurnos ? turnos.length * VAO : 0)
  const disponivel =
    pagina.altura -
    topo -
    base -
    ALTURA_CABECALHO_PAGINA -
    (grupo ? ALTURA_FAIXA : 0) -
    8 -
    alturaDias -
    2 * PAD -
    (variosTurnos ? turnos.length * ALTURA_TURNO : 0) -
    vaos -
    14
  const porTempo = Math.max(30, Math.min(90, Math.floor(disponivel / totalTempos)))
  // Com muitos tempos (três turnos em retrato), as linhas ficam baixas: fontes um pouco menores.
  const compacto = porTempo < 46
  const fonte = retrato
    ? compacto
      ? { disciplina: 9.5, professor: 8, tempo: 11, hora: 7 }
      : { disciplina: 11, professor: 9, tempo: 13, hora: 8 }
    : { disciplina: 12, professor: 10, tempo: 14, hora: 8.5 }
  const alturaProfessor = Math.ceil(fonte.professor * 1.25)
  const alturaDisciplina = porTempo - alturaProfessor - 2 * PAD
  const larguraTempo = retrato ? 52 : 60
  const PAD_LADO = 4
  const larguraCelula =
    (pagina.largura - esquerda - direita - larguraTempo) / dias.length - 2 * PAD_LADO - VAO
  const disciplinaDa = (texto) =>
    tamanhoQueCabe(texto, {
      base: fonte.disciplina,
      minimo: 6.5,
      largura: larguraCelula,
      altura: alturaDisciplina,
      negrito: true,
    })
  const professorDa = (texto) =>
    tamanhoQueCabe(texto, {
      base: fonte.professor,
      minimo: 6,
      largura: larguraCelula,
      altura: alturaProfessor,
    })

  const corpo = [[{ text: '' }, ...dias.map((d) => celulaDoDia(d, retrato ? 9.5 : 10))]]
  const tipos = ['dias']
  for (const turno of turnos) {
    if (variosTurnos) {
      const faixa = turno.tempos.length
        ? `  ${horaCurta(turno.tempos[0].horaInicio)} às ${horaCurta(turno.tempos.at(-1).horaFim)}`
        : ''
      corpo.push([
        {
          text: [
            { text: turno.nome.toUpperCase(), bold: true, color: COR.verde, characterSpacing: 0.8 },
            { text: faixa, color: COR.fraco },
          ],
          fontSize: 7.5,
          colSpan: dias.length + 1,
        },
        ...dias.map(() => ''),
      ])
      tipos.push('turno')
    }
    for (const tempo of turno.tempos) {
      const celulas = dias.map((d) => porCelula.get(`${turno.id}|${d}|${tempo.ordem}`) ?? [])
      const fundo = (lista) => (lista.length ? cores.get(lista[0].disciplina)[0] : COR.vazio)
      // Linha de cima: tempo e disciplina.
      corpo.push([
        {
          text: `${tempo.ordem}º`,
          bold: true,
          fontSize: fonte.tempo,
          color: COR.tinta,
          alignment: 'center',
          verticalAlignment: 'middle',
        },
        ...celulas.map((lista) => {
          const texto = [...new Set(lista.map((a) => a.disciplina))].join(' / ')
          return {
            text: texto,
            bold: true,
            color: lista.length ? cores.get(lista[0].disciplina)[1] : COR.tinta,
            fontSize: disciplinaDa(texto),
            alignment: 'center',
            verticalAlignment: 'middle',
            fillColor: fundo(lista),
          }
        }),
      ])
      tipos.push('disciplina')
      // Linha de baixo: horário e professor.
      corpo.push([
        {
          text: `${horaCurta(tempo.horaInicio)}–${horaCurta(tempo.horaFim)}`,
          fontSize: fonte.hora,
          color: COR.fraco,
          alignment: 'center',
        },
        ...celulas.map((lista) => {
          const texto = [
            ...new Set(lista.flatMap((a) => a.professores.map((p) => nomeCurto(p.nome)))),
          ].join(' / ')
          return {
            text: texto,
            fontSize: professorDa(texto),
            color: COR.tinta,
            alignment: 'center',
            fillColor: fundo(lista),
          }
        }),
      ])
      tipos.push('professor')
    }
  }

  const ultima = corpo.length
  const contexto = variosTurnos
    ? `Horário ${periodo.descricao} · ${turnos.map((t) => t.nome).join(' e ')} · ${aulas.length} aulas por semana`
    : `Horário ${periodo.descricao} · Turno ${principal.nome} · ${aulas.length} aulas por semana`

  return {
    orientacao,
    conteudo: [
      ...(grupo
        ? [
            faixaDoTurno(grupo, {
              largura: pagina.largura - esquerda - direita,
              pageBreak: quebra ? 'before' : undefined,
              pageOrientation: orientacao,
            }),
          ]
        : []),
      cabecalhoDaPagina(dados, {
        titulo: turma.nome,
        contexto,
        largura: pagina.largura - esquerda - direita,
        tocItem: sumario ? 'sumario-turma' : false,
        pageBreak: quebra && !grupo ? 'before' : undefined,
        pageOrientation: orientacao,
      }),
      {
        table: {
          headerRows: 1,
          dontBreakRows: true,
          widths: [larguraTempo, ...dias.map(() => '*')],
          heights: (linha) =>
            ({
              dias: alturaDias,
              turno: 0,
              disciplina: alturaDisciplina,
              professor: alturaProfessor,
            })[tipos[linha]],
          body: corpo,
        },
        layout: {
          hLineWidth: (i) => {
            if (i === 0 || i === ultima) return 0
            if (i === 1) return 1.4
            if (tipos[i] === 'professor') return 0 // entre a disciplina e o professor do mesmo tempo
            return VAO
          },
          vLineWidth: (i, no) => (i === 0 || i === no.table.widths.length ? 0 : VAO),
          hLineColor: (i) => (i === 1 ? COR.verde : '#ffffff'),
          vLineColor: () => '#ffffff',
          paddingLeft: () => PAD_LADO,
          paddingRight: () => PAD_LADO,
          paddingTop: (i) => (tipos[i] === 'professor' ? 0 : tipos[i] === 'turno' ? 6 : PAD),
          paddingBottom: (i) => (tipos[i] === 'disciplina' ? 0 : PAD),
        },
      },
    ],
  }
}

function paginaDoRecurso(dados, tipo, recurso, { quebra, sumario }) {
  const rotulo = { turma: 'Turma', professor: 'Professor(a)', sala: 'Sala' }[tipo]
  // "Sala 01" já diz que é sala; "Lab. Informática" ganha o prefixo.
  const jaTemRotulo = recurso.nome.toLowerCase().startsWith(rotulo.toLowerCase())
  // Paisagem: altura útil = A4 deitado menos margens, cabeçalho da página e rodapé.
  const alturaUtil = A4.largura - MARGENS[1] - MARGENS[3] - ALTURA_CABECALHO_PAGINA - 8 - 10
  // A legenda depende das aulas: primeiro conta as linhas, depois reserva a altura.
  const aulas = dados.aulas.filter(daVisao(tipo, recurso.id))
  const previa = legendaDasDisciplinas(aulas, coresDasDisciplinas(aulas))
  const { tabela, cores } = tabelaDaGrade(dados, tipo, recurso, {
    alturaUtil,
    legenda: previa.itens ? previa.itens * 13 + 8 : 0,
  })
  const { bloco: legenda } = legendaDasDisciplinas(aulas, cores)
  return [
    cabecalhoDaPagina(dados, {
      titulo: jaTemRotulo ? recurso.nome : `${rotulo} ${recurso.nome}`,
      contexto: `Horário ${dados.periodo.descricao} · ${aulas.length} ${aulas.length === 1 ? 'aula' : 'aulas'} por semana`,
      largura: A4.altura - MARGENS[0] - MARGENS[2],
      tocItem: sumario ? `sumario-${tipo}` : false,
      pageBreak: quebra ? 'before' : undefined,
      // No PDF do campus, volta à paisagem depois das páginas de turma em retrato.
      pageOrientation: quebra ? 'landscape' : undefined,
    }),
    tabela,
    ...(legenda ? [legenda] : []),
  ]
}

const MARGENS = [24, 22, 24, 32]

function documento(dados, conteudo, titulo, { orientacao = 'landscape' } = {}) {
  const { periodo, versao } = dados
  const gerado = dataHora()
  return {
    pageSize: 'A4',
    pageOrientation: orientacao,
    pageMargins: MARGENS,
    info: { title: titulo, author: INSTITUICAO, subject: `Horário ${periodo.descricao}` },
    footer: (pagina, total, tamanho) => ({
      stack: [
        {
          canvas: [
            {
              type: 'line',
              x1: 0,
              y1: 0,
              x2: tamanho.width - MARGENS[0] - MARGENS[2],
              y2: 0,
              lineWidth: 0.5,
              lineColor: COR.filete,
            },
          ],
        },
        {
          columns: [
            { text: `Horário ${periodo.descricao} · ${versao.nome} · ${situacaoDa(versao)}` },
            {
              text: `Gerado em ${gerado}  ·  Página ${pagina} de ${total}`,
              alignment: 'right',
              width: 'auto',
            },
          ],
          columnGap: 12,
          margin: [0, 4, 0, 0],
        },
      ],
      margin: [MARGENS[0], 8, MARGENS[2], 0],
      fontSize: 7,
      color: COR.fraco,
    }),
    content: conteudo,
    defaultStyle: { font: 'Roboto', fontSize: 9, color: COR.tinta },
  }
}

// Capa do PDF do campus: título, versão, números da versão e sumário.
function capaDoCampus(dados) {
  const { periodo, versao, recursos } = dados
  const numero = (valor, rotulo) => ({
    stack: [
      { text: String(valor), fontSize: 22, bold: true, color: COR.tinta },
      {
        text: rotulo.toUpperCase(),
        fontSize: 7,
        bold: true,
        color: COR.fraco,
        characterSpacing: 0.8,
      },
    ],
    fillColor: COR.vazio,
  })
  return [
    {
      columns: [
        logoIF(14, 2.5),
        {
          stack: [
            {
              text: ROTULO_INSTITUICAO,
              fontSize: 8,
              bold: true,
              color: COR.verde,
              characterSpacing: 0.8,
            },
            { text: `Horário ${periodo.descricao}`, fontSize: 34, bold: true, color: COR.tinta },
            { text: 'Turmas, professores e salas', fontSize: 12, color: COR.suave },
          ],
          margin: [16, 2, 0, 0],
        },
        seloDaVersao(versao),
      ],
      margin: [0, 40, 0, 24],
    },
    {
      table: {
        widths: ['*', '*', '*', '*'],
        body: [
          [
            numero(dados.aulas.length, 'aulas'),
            numero(recursos.turma.length, 'turmas'),
            numero(recursos.professor.length, 'professores'),
            numero(recursos.sala.length, 'salas'),
          ],
        ],
      },
      layout: {
        hLineWidth: () => 0,
        vLineWidth: (i) => (i === 0 || i === 4 ? 0 : 8),
        vLineColor: () => '#ffffff',
        paddingLeft: () => 12,
        paddingRight: () => 12,
        paddingTop: () => 10,
        paddingBottom: () => 10,
      },
      margin: [0, 0, 0, 24],
    },
    {
      columns: ['turma', 'professor', 'sala'].map((t) => ({
        toc: {
          id: `sumario-${t}`,
          title: {
            text: TITULOS[t].toUpperCase(),
            bold: true,
            fontSize: 8,
            color: COR.verde,
            characterSpacing: 0.8,
            margin: [0, 0, 0, 6],
          },
          textStyle: { fontSize: 8.5, color: COR.tinta },
          numberStyle: { fontSize: 8.5, color: COR.fraco },
        },
      })),
      columnGap: 24,
    },
  ]
}

// tipo: turma | professor | sala (recursoId opcional: só aquele) | campus.
export async function gerarPdf(dados, { tipo, recursoId = null }) {
  if (!TIPOS_PDF.includes(tipo)) throw new ErroValidacao([], `Tipo de PDF inválido: ${tipo}`)
  let conteudo
  let titulo
  let nomeArquivo
  let orientacao = 'landscape'
  if (tipo === 'campus') {
    const { periodo, recursos } = dados
    conteudo = capaDoCampus(dados)
    for (const g of agruparTurmasPorTurno(dados))
      g.turmas.forEach((r, k) =>
        conteudo.push(
          ...paginaDaTurma(dados, r, {
            quebra: true,
            sumario: true,
            margens: MARGENS,
            grupo: k === 0 ? g : null,
          }).conteudo
        )
      )
    for (const t of ['professor', 'sala']) {
      for (const r of recursos[t])
        conteudo.push(...paginaDoRecurso(dados, t, r, { quebra: true, sumario: true }))
    }
    titulo = `Horário ${periodo.descricao} — campus`
    nomeArquivo = nomeDeArquivo('horario', periodo.descricao, 'campus') + '.pdf'
  } else if (tipo === 'turma') {
    // Todas as turmas: agrupadas por turno, cada grupo aberto por uma faixa. Uma turma só: sem faixa.
    let lista = agruparTurmasPorTurno(dados).flatMap((g) =>
      g.turmas.map((turma, k) => ({ ...turma, grupo: k === 0 ? g : null }))
    )
    if (recursoId != null) {
      lista = lista.filter((r) => r.id === recursoId).map((r) => ({ ...r, grupo: null }))
      if (!lista.length) throw new ErroNaoEncontrado('Recurso sem aulas nesta versão')
    }
    if (!lista.length) throw new ErroValidacao([], 'Nenhum(a) turma com aulas nesta versão')
    const paginas = lista.map(({ grupo, ...r }, k) =>
      paginaDaTurma(dados, r, { quebra: k > 0, sumario: false, margens: MARGENS, grupo })
    )
    const escopo = recursoId != null ? lista[0].nome : TITULOS.turma
    titulo = `Horário ${dados.periodo.descricao} — ${escopo}`
    nomeArquivo = nomeDeArquivo('horario', dados.periodo.descricao, escopo) + '.pdf'
    conteudo = paginas.flatMap((p) => p.conteudo)
    orientacao = paginas[0].orientacao
  } else {
    let lista = dados.recursos[tipo]
    if (recursoId != null) {
      lista = lista.filter((r) => r.id === recursoId)
      if (!lista.length) throw new ErroNaoEncontrado('Recurso sem aulas nesta versão')
    }
    if (!lista.length) throw new ErroValidacao([], `Nenhum(a) ${tipo} com aulas nesta versão`)
    conteudo = lista.flatMap((r, k) => paginaDoRecurso(dados, tipo, r, { quebra: k > 0 }))
    const escopo = recursoId != null ? lista[0].nome : TITULOS[tipo]
    titulo = `Horário ${dados.periodo.descricao} — ${escopo}`
    nomeArquivo = nomeDeArquivo('horario', dados.periodo.descricao, escopo) + '.pdf'
  }
  const buffer = await pdfmake
    .createPdf(documento(dados, conteudo, titulo, { orientacao }))
    .getBuffer()
  return { buffer, nomeArquivo }
}

// ---------- XLSX para o SUAP ----------

export async function gerarXlsx(dados) {
  const { periodo, versao, gradeHoraria, aulas } = dados
  const horario = new Map(gradeHoraria.horarios.map((h) => [h.id, h]))
  const turno = new Map(gradeHoraria.turnos.map((t) => [t.id, t]))
  const ids = [...new Set(aulas.flatMap((a) => a.professores.map((p) => p.id)))]
  const siapes = new Map(
    (ids.length ? await db('professor').whereIn('id', ids).select('id', 'siape') : []).map((p) => [
      p.id,
      p.siape,
    ])
  )

  const linhas = aulas
    .map((a) => ({ a, h: horario.get(a.horarioId) }))
    .filter(({ h }) => h)
    .sort(
      (x, y) =>
        x.a.turma.localeCompare(y.a.turma) ||
        x.h.diaSemana - y.h.diaSemana ||
        turno.get(x.h.turnoId).ordem - turno.get(y.h.turnoId).ordem ||
        x.h.ordem - y.h.ordem
    )

  const livro = new ExcelJS.Workbook()
  livro.creator = INSTITUICAO
  livro.created = new Date()
  const planilha = livro.addWorksheet('Aulas', { views: [{ state: 'frozen', ySplit: 1 }] })
  planilha.columns = [
    { header: 'Turma', key: 'turma', width: 12 },
    { header: 'Sigla', key: 'sigla', width: 10 },
    { header: 'Disciplina', key: 'disciplina', width: 32 },
    { header: 'Professores', key: 'professores', width: 32 },
    { header: 'SIAPE', key: 'siape', width: 16 },
    { header: 'Dia', key: 'dia', width: 10 },
    { header: 'Dia (número)', key: 'diaNumero', width: 12 },
    { header: 'Turno', key: 'turno', width: 12 },
    { header: 'Tempo', key: 'tempo', width: 8 },
    { header: 'Início', key: 'inicio', width: 8 },
    { header: 'Fim', key: 'fim', width: 8 },
    { header: 'Sala', key: 'sala', width: 20 },
    { header: 'Fixada', key: 'fixada', width: 8 },
  ]
  for (const { a, h } of linhas) {
    planilha.addRow({
      turma: a.turma,
      sigla: a.sigla,
      disciplina: a.disciplina,
      professores: a.professores.map((p) => p.nome).join('; '),
      siape: a.professores.map((p) => siapes.get(p.id) ?? '').join('; '),
      dia: DIAS[h.diaSemana],
      diaNumero: h.diaSemana,
      turno: turno.get(h.turnoId).nome,
      tempo: h.ordem,
      inicio: h.horaInicio,
      fim: h.horaFim,
      sala: a.sala ?? '',
      fixada: a.fixada ? 'sim' : 'não',
    })
  }
  planilha.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }
  planilha.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F5E22' } }
  planilha.autoFilter = { from: 'A1', to: 'M1' }

  const sobre = livro.addWorksheet('Sobre')
  sobre.columns = [{ width: 22 }, { width: 60 }]
  sobre.addRows([
    ['Instituição', INSTITUICAO],
    ['Período', periodo.descricao],
    ['Versão', `${versao.nome}${versao.publicada ? ' (publicada)' : ' (não publicada)'}`],
    ['Aulas', linhas.length],
    ['Gerado em', dataHora()],
    ['Formato', 'Uma linha por aula. Dia (número): 1 = segunda ... 6 = sábado.'],
  ])
  sobre.getColumn(1).font = { bold: true }

  return {
    buffer: Buffer.from(await livro.xlsx.writeBuffer()),
    nomeArquivo: nomeDeArquivo('aulas', periodo.descricao, versao.nome) + '.xlsx',
  }
}

// Cabeçalhos de download com nome em UTF-8 (RFC 5987).
export function enviarArquivo(res, { buffer, nomeArquivo }, tipoConteudo) {
  res.set({
    'Content-Type': tipoConteudo,
    'Content-Disposition': `attachment; filename="${nomeArquivo}"; filename*=UTF-8''${encodeURIComponent(nomeArquivo)}`,
    'Content-Length': buffer.length,
  })
  res.send(buffer)
}

export const PDF = 'application/pdf'
export const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
