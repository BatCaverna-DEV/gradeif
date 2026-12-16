// PDF do horário sem banco: gera cada tipo a partir de dados montados aqui e confere
// que sai um PDF com uma página por recurso (o quadro não transborda para outra página).
import { describe, expect, it } from 'vitest'
import {
  agruparTurmasPorTurno,
  gerarPdf,
  ordenarTurmasPorTurno,
} from '../src/servicos/exportacao.js'

const mais50 = (h) => {
  const [a, b] = h.split(':').map(Number)
  const t = a * 60 + b + 50
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}

function montarDados({ publicada = true } = {}) {
  const turnos = [
    { id: 1, nome: 'Matutino', ini: ['07:15', '08:05', '08:55', '10:05', '10:55', '11:45'] },
    { id: 2, nome: 'Vespertino', ini: ['13:15', '14:05', '14:55', '16:05', '16:55'] },
    { id: 3, nome: 'Noturno', ini: ['18:30', '19:20', '20:20', '21:10'] },
  ]
  const dias = [1, 2, 3, 4, 5]
  const horarios = []
  for (const d of dias)
    for (const t of turnos)
      t.ini.forEach((ini, k) =>
        horarios.push({
          id: horarios.length + 1,
          turnoId: t.id,
          diaSemana: d,
          ordem: k + 1,
          horaInicio: ini,
          horaFim: mais50(ini),
        })
      )
  const hId = (d, t, o) =>
    horarios.find((h) => h.diaSemana === d && h.turnoId === t && h.ordem === o).id
  const disciplinas = [
    ['MAT', 'Matemática I'],
    ['POR', 'Língua Portuguesa e Literatura I'],
    ['ALG', 'Algoritmos e Lógica de Programação'],
    ['FIS', 'Física I'],
    ['HIS', 'História'],
  ]
  const turmas = [
    { id: 1, nome: 'INF1M', turnos: [1], turnosDefinidos: true },
    { id: 2, nome: 'INF3I', turnos: [1, 2], turnosDefinidos: true },
  ]
  const professor = { id: 1, nome: 'Maria Irisnete Barbosa Lima' }
  const outro = { id: 2, nome: 'Carlos Eduardo Lima' }
  const sala = { id: 1, nome: 'Sala 01' }
  const aulas = []
  const aula = (turma, d, t, o, k, prof) =>
    aulas.push({
      id: aulas.length + 1,
      diarioId: aulas.length + 1,
      horarioId: hId(d, t, o),
      salaId: sala.id,
      sala: sala.nome,
      fixada: false,
      revisar: false,
      turmaId: turma.id,
      turma: turma.nome,
      grupoParalelo: null,
      sigla: disciplinas[k][0],
      disciplina: disciplinas[k][1],
      professores: [{ ...prof, cor: '#888888' }],
    })
  for (const d of dias)
    for (let o = 1; o <= 6; o++) aula(turmas[0], d, 1, o, (d + o) % 5, o % 2 ? professor : outro)
  for (const d of dias)
    for (let o = 1; o <= 5; o++) aula(turmas[1], d, 2, o, (d + o + 1) % 5, outro)
  // O professor também à noite (três turnos na página) e uma sobreposição.
  for (const d of dias) for (let o = 1; o <= 4; o++) aula(turmas[1], d, 3, o, 2, professor)
  aula(turmas[1], 1, 1, 1, 4, professor)
  return {
    periodo: { id: 1, descricao: '2027.1' },
    versao: { id: 1, nome: 'Horário v3', publicada },
    gradeHoraria: {
      dias,
      turnos: turnos.map((t, i) => ({
        id: t.id,
        nome: t.nome,
        ordem: i + 1,
        tempos: t.ini.map((ini, k) => ({ ordem: k + 1, horaInicio: ini, horaFim: mais50(ini) })),
      })),
      horarios,
    },
    aulas,
    recursos: {
      turma: turmas,
      professor: [outro, professor],
      sala: [sala],
    },
  }
}

const paginas = (buffer) => buffer.toString('latin1').match(/\/Type \/Page\s*\n/g)?.length ?? 0

describe('PDF do horário', () => {
  it.each([
    ['turma', 2],
    ['professor', 2],
    ['sala', 1],
  ])('gera o PDF por %s com uma página por recurso', async (tipo, esperado) => {
    const { buffer, nomeArquivo } = await gerarPdf(montarDados(), { tipo })
    expect(buffer.subarray(0, 5).toString()).toBe('%PDF-')
    expect(nomeArquivo).toMatch(/\.pdf$/)
    expect(paginas(buffer)).toBe(esperado)
  })

  it('gera o PDF do campus com capa e uma página por recurso', async () => {
    const { buffer } = await gerarPdf(montarDados({ publicada: false }), { tipo: 'campus' })
    expect(paginas(buffer)).toBe(1 + 2 + 2 + 1)
  })

  it('agrupa as turmas por turno: matutino, vespertino e noturno', async () => {
    const dados = montarDados()
    // Turma noturna e outra matutina, cadastradas fora da ordem dos turnos (e do nome).
    const noturna = { id: 3, nome: 'ADS1N', turnos: [3], turnosDefinidos: true }
    const matutina = { id: 4, nome: 'INF2M', turnos: [1], turnosDefinidos: true }
    const vazia = { id: 5, nome: 'INF0V', turnos: [2], turnosDefinidos: true } // sem aulas
    dados.recursos.turma = [
      noturna,
      dados.recursos.turma[1],
      vazia,
      matutina,
      dados.recursos.turma[0],
    ]
    const horarioNoturno = dados.gradeHoraria.horarios.find((h) => h.turnoId === 3).id
    dados.aulas.push({
      ...dados.aulas[0],
      id: 900,
      turmaId: 3,
      turma: 'ADS1N',
      horarioId: horarioNoturno,
    })
    // INF3I tem aulas nos três turnos; o principal é o vespertino (25 aulas, contra 20 à noite).
    // INF0V não tem aulas: vale o turno permitido.
    expect(ordenarTurmasPorTurno(dados).map((t) => t.nome)).toEqual([
      'INF1M',
      'INF2M', // matutino
      'INF0V',
      'INF3I', // vespertino
      'ADS1N', // noturno
    ])
    // Uma faixa por grupo, com o nome do turno e as turmas dele.
    expect(agruparTurmasPorTurno(dados).map((g) => [g.nome, g.turmas.length])).toEqual([
      ['Matutino', 2],
      ['Vespertino', 2],
      ['Noturno', 1],
    ])
    // A faixa divide a página com o quadro: continua uma página por turma.
    expect(paginas((await gerarPdf(dados, { tipo: 'turma' })).buffer)).toBe(5)
    expect(paginas((await gerarPdf(dados, { tipo: 'turma', recursoId: 3 })).buffer)).toBe(1)
    expect(paginas((await gerarPdf(dados, { tipo: 'campus' })).buffer)).toBe(1 + 5 + 2 + 1)
  })

  it('gera o PDF de um recurso só', async () => {
    const { buffer } = await gerarPdf(montarDados(), { tipo: 'professor', recursoId: 1 })
    expect(paginas(buffer)).toBe(1)
  })
})
