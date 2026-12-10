// Batcaverna falso para os testes: dados de exemplo e um servidor HTTP que os serve
// no formato da API /integracao/v1.
import { createServer } from 'node:http'
import { env } from '../../src/config/env.js'

export function dadosIniciais() {
  const calendario = {
    id: 'cal-271',
    descricao: 'Calendário 2027.1',
    ano: 2027,
    semestre: 1,
    inicio: '2027-02-12',
    fim: '2027-07-23',
    status: 1,
  }
  const prof = (id, nome, siape, status = 1, tipo = 1) => ({
    id,
    nome,
    siape,
    email: `${id}@ifma.edu.br`,
    status,
    tipo,
  })
  const professores = [
    prof('p-ana', 'Ana Souza', '1111111'),
    prof('p-bia', ' Bia  Lima ', '2222222'),
    prof('p-caio', 'Caio Reis', '3333333', 3), // inativo, sem diário: não vem
    prof('p-dora', 'Dora Alves', '4444444', 1, 2), // administradora com diário: vem
    prof('p-eli', 'Eli Matos', '5555555', 1, 2), // administrador sem diário: não vem
  ]
  const diario = (id, turmaId, descricao, aulasSemana, professorId) => {
    const p = professores.find((x) => x.id === professorId)
    return {
      id,
      descricao,
      carga: 80,
      aulasSemana,
      status: 1,
      turmaId,
      professor: p ? { id: p.id, siape: p.siape, nome: p.nome } : null,
    }
  }
  return {
    calendarios: [calendario],
    professores,
    oferta: {
      geradoEm: '2026-12-10T00:00:00.000Z',
      calendario,
      cursos: [
        { id: 'c-inf', descricao: 'Técnico em Informática', categoria: 1, status: 1 },
        { id: 'c-ads', descricao: 'Tecnologia em ADS', categoria: 3, status: 1 },
      ],
      turmas: [
        { id: 't1', codigo: '2027.1', descricao: '1º ano matutino ', status: 1, cursoId: 'c-inf' },
        { id: 't2', codigo: '2027.1', descricao: 'Módulo I', status: 1, cursoId: 'c-ads' },
        { id: 't3', codigo: '2027.1', descricao: 'Módulo I', status: 1, cursoId: 'c-ads' },
        { id: 't4', codigo: 'X', descricao: 'Sem diários', status: 1, cursoId: 'c-inf' },
        { id: 't5', codigo: 'Y', descricao: 'Inativa', status: 0, cursoId: 'c-inf' },
      ],
      diarios: [
        diario('d1', 't1', ' Matemática I ', 3, 'p-ana'),
        diario('d2', 't1', 'Língua Portuguesa I', 4, 'p-bia'),
        diario('d3', 't1', 'Matemática Instrumental', 2, null),
        diario('d4', 't2', 'Algoritmos', 4, 'p-dora'),
        diario('d5', 't3', 'Algoritmos', 4, 'p-ana'),
        diario('d6', 't3', 'Projeto Integrador', 0, 'p-ana'), // sem aulas: fica de fora
        { ...diario('d7', 't1', 'Artes', 2, 'p-ana'), status: 0 }, // inativo: fica de fora
      ],
    },
  }
}

// Sobe o servidor e aponta o GradeIF para ele. dados(): os dados do momento.
export async function iniciarBatcavernaFalso(dados) {
  const servidor = createServer((req, res) => {
    const bc = dados()
    const caminho = req.url.replace('/integracao/v1/', '')
    let corpo
    if (caminho.startsWith('calendarios?status=1'))
      corpo = bc.calendarios.filter((c) => c.status === 1)
    else if (caminho.startsWith('calendarios/')) corpo = bc.oferta
    else if (caminho === 'professores') corpo = bc.professores
    res.writeHead(corpo ? 200 : 404, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(corpo ?? { message: 'não achei' }))
  })
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok))
  Object.assign(env, {
    BATCAVERNA_URL: `http://127.0.0.1:${servidor.address().port}`,
    BATCAVERNA_TOKEN: 'token-de-teste-123',
  })
  return () => {
    Object.assign(env, { BATCAVERNA_URL: undefined, BATCAVERNA_TOKEN: undefined })
    return new Promise((ok) => servidor.close(ok))
  }
}
