// F1-21 — Consulta e correção pontual dos cadastros.
// Cadastros do período. Aqui há listagem, correção de um registro e exclusão
// quando nada depende dele. Não há cadastro manual: professores, turmas, diários e
// salas virão da sincronização com o Batcaverna. A disciplina não é cadastro: cada
// diário guarda o nome, a sigla e o tipo de ambiente dela.
// Correções que afetam aulas já alocadas marcam essas aulas para revisão (como na F1-19).
import { z } from 'zod'
import { db } from '../db/knex.js'
import { ErroConflito, ErroNaoEncontrado, ErroValidacao } from '../erros.js'
import { chave, siglaDe, tipoAmbiente } from '../util/texto.js'
import {
  aulasAfetadasPelaTurma,
  marcarAulas,
  marcarParaRevisao,
  mudancaAfetaGrade,
} from './impacto.js'
import { corDoProfessor, FORMATO_COR } from '../core/cores.js'

// ---------- Utilitários ----------

const json = (v) => (typeof v === 'string' ? JSON.parse(v) : (v ?? null))

const texto = (max) =>
  z
    .string({ error: 'Campo obrigatório' })
    .trim()
    .min(1, 'Campo obrigatório')
    .max(max, `Use no máximo ${max} caracteres`)

const textoOpcional = (max) =>
  z
    .string()
    .trim()
    .max(max, `Use no máximo ${max} caracteres`)
    .nullish()
    .transform((v) => v || null)

const inteiro = (min, max, mensagem) =>
  z
    .number({ error: 'Informe um número inteiro' })
    .int('Informe um número inteiro')
    .min(min, mensagem ?? `O valor mínimo é ${min}`)
    .max(max, `O valor máximo é ${max}`)

async function exigir(trx, tabela, where, mensagem) {
  const linha = await trx(tabela).where(where).first()
  if (!linha) throw new ErroNaoEncontrado(mensagem)
  return linha
}

// Mesma chave em outro registro: 409 com mensagem clara em vez do erro genérico do banco.
async function garantirUnico(trx, tabela, where, idAtual, mensagem) {
  const outro = await trx(tabela).where(where).whereNot({ id: idAtual }).first('id')
  if (outro) throw new ErroConflito(mensagem)
}

function alterados(antes, depois) {
  return Object.keys(depois).filter((k) => JSON.stringify(antes[k]) !== JSON.stringify(depois[k]))
}

// Registros vindos do Batcaverna (batcaverna_id): os campos de lá não mudam aqui e o
// registro não é excluído aqui. Ver docs/decisoes.md (10/12/2026).
const MSG_BATCAVERNA = 'veio do Batcaverna e não pode ser excluído aqui'

async function contar(consulta) {
  const r = await consulta.count({ n: '*' }).first()
  return Number(r?.n ?? 0)
}

// ---------- Professores ----------

const professores = {
  esquema: z.object({
    nome: texto(120),
    // Opcional: há professor sem SIAPE.
    siape: z
      .union([
        z.literal(''),
        z
          .string()
          .trim()
          .regex(/^\d{4,12}$/, 'O SIAPE deve conter só dígitos (4 a 12)'),
      ])
      .nullish()
      .transform((v) => v || null),
    email: z
      .union([z.literal(''), z.email('E-mail inválido').max(120)])
      .nullish()
      .transform((v) => (v ? v.toLowerCase() : null)),
    // Cor nas grades; vazia = automática.
    cor: z
      .union([z.literal(''), z.string().regex(FORMATO_COR, 'Use uma cor no formato #rrggbb')])
      .nullish()
      .transform((v) => (v ? v.toLowerCase() : null)),
    cargaMaxima: inteiro(1, 60, 'A carga máxima não pode ser zero'),
    ativo: z.boolean(),
  }),

  async listar(periodoId, id) {
    const consulta = db('professor as p')
      .leftJoin('diario_professor as ap', 'ap.professor_id', 'p.id')
      .leftJoin('diario as a', function () {
        this.on('a.id', 'ap.diario_id')
          .andOn('a.periodo_id', db.raw('?', [periodoId]))
          .andOnNull('a.versao_id')
      })
      .groupBy(
        'p.id',
        'p.batcaverna_id',
        'p.nome',
        'p.siape',
        'p.email',
        'p.cor',
        'p.carga_maxima_semanal',
        'p.ativo'
      )
      .orderBy('p.nome')
      .select(
        'p.id',
        'p.batcaverna_id',
        'p.nome',
        'p.siape',
        'p.email',
        'p.cor',
        'p.carga_maxima_semanal',
        'p.ativo',
        db.raw('COALESCE(SUM(a.aulas_semanais), 0) AS carga_atribuida'),
        db.raw('COUNT(a.id) AS diarios')
      )
    if (id) consulta.where('p.id', id)
    return (await consulta).map((p) => ({
      id: p.id,
      doBatcaverna: Boolean(p.batcaverna_id),
      nome: p.nome,
      siape: p.siape,
      email: p.email,
      // cor: a que aparece nas grades; corEscolhida: só quando definida no cadastro.
      cor: corDoProfessor(p.id, p.cor),
      corEscolhida: p.cor ?? null,
      cargaMaxima: p.carga_maxima_semanal,
      ativo: !!p.ativo,
      cargaAtribuida: Number(p.carga_atribuida),
      diarios: Number(p.diarios),
    }))
  },

  async atualizar(trx, id, d) {
    const antes = await exigir(trx, 'professor', { id }, 'Professor não encontrado')
    // Nome, SIAPE e e-mail vêm do Batcaverna.
    if (antes.batcaverna_id)
      Object.assign(d, { nome: antes.nome, siape: antes.siape, email: antes.email })
    await professorUnico(trx, d, id)
    const campos = {
      nome: d.nome,
      siape: d.siape,
      email: d.email,
      cor: d.cor,
      carga_maxima_semanal: d.cargaMaxima,
      ativo: d.ativo,
    }
    await trx('professor').where({ id }).update(campos)
    // Carga máxima e situação não invalidam aulas já alocadas (F9 é flexível).
    return { alterados: alterados({ ...antes, ativo: !!antes.ativo }, campos), aulasMarcadas: 0 }
  },

  async excluir(trx, id) {
    const professor = await exigir(trx, 'professor', { id }, 'Professor não encontrado')
    if (professor.batcaverna_id) {
      throw new ErroConflito(`O professor ${MSG_BATCAVERNA}; marque-o como inativo`)
    }
    const vinculos = await contar(trx('diario_professor').where({ professor_id: id }))
    if (vinculos) {
      throw new ErroConflito(
        `O professor está em ${vinculos} diário(s); retire-o deles antes de excluir, ou marque-o como inativo`
      )
    }
    await trx('indisponibilidade').where({ tipo_recurso: 'professor', recurso_id: id }).delete()
    await trx('professor').where({ id }).delete()
  },
}

// ---------- Salas ----------

const esquemaSala = z.object({
  nome: texto(60),
  tipo: z
    .string()
    .max(40)
    .nullish()
    .transform((v) => tipoAmbiente(v)),
  capacidade: inteiro(1, 1000, 'A capacidade deve ser maior que zero'),
  ativa: z.boolean(),
})

const salas = {
  esquema: esquemaSala,

  async listar(_periodoId, id) {
    const consulta = db('sala').orderBy('nome').select('id', 'nome', 'tipo', 'capacidade', 'ativa')
    if (id) consulta.where({ id })
    return (await consulta).map((s) => ({ ...s, ativa: !!s.ativa }))
  },

  async atualizar(trx, id, d) {
    const antes = await exigir(trx, 'sala', { id }, 'Sala não encontrada')
    await salaUnica(trx, d, id)
    await trx('sala').where({ id }).update(d)
    const mudou = alterados({ ...antes, ativa: !!antes.ativa }, d)
    const aulasMarcadas = mudancaAfetaGrade('salas', mudou)
      ? await marcarParaRevisao(trx, { salas: [id] })
      : 0
    return { alterados: mudou, aulasMarcadas }
  },

  async excluir(trx, id) {
    await exigir(trx, 'sala', { id }, 'Sala não encontrada')
    const usos = await contar(trx('aula').where({ sala_id: id }))
    if (usos) {
      throw new ErroConflito(
        `A sala está em ${usos} aula(s) de alguma grade; marque-a como inativa em vez de excluir`
      )
    }
    await trx('indisponibilidade').where({ tipo_recurso: 'sala', recurso_id: id }).delete()
    await trx('sala').where({ id }).delete()
  },
}

// ---------- Turmas ----------

const turmas = {
  esquema: z.object({
    codigo: texto(50),
    curso: texto(120),
    nivel: z.enum(['integrado', 'subsequente', 'superior'], {
      error: 'Nível inválido: use integrado, subsequente ou superior',
    }),
    turnos: z
      .array(z.number().int().positive())
      .min(1, 'Escolha ao menos um turno')
      .transform((t) => [...new Set(t)].sort((a, b) => a - b)),
    numeroAlunos: inteiro(0, 1000),
  }),

  async listar(periodoId, id) {
    const aulasPorTurma = db('diario')
      .where({ periodo_id: periodoId })
      .whereNull('versao_id')
      .groupBy('turma_id')
      .select('turma_id', db.raw('SUM(aulas_semanais) AS aulas'))
      .as('s')
    const consulta = db('turma as t')
      .join('curso as c', 'c.id', 't.curso_id')
      .leftJoin(aulasPorTurma, 's.turma_id', 't.id')
      .where('t.periodo_id', periodoId)
      .orderBy('t.codigo')
      .select(
        't.id',
        't.batcaverna_id',
        't.codigo',
        't.descricao',
        't.turnos_permitidos',
        't.turnos_definidos',
        't.numero_alunos',
        'c.nome as curso',
        'c.nivel',
        's.aulas'
      )
    if (id) consulta.where('t.id', id)

    // Tempos de aula por semana em cada turno, para comparar com a carga da turma.
    const temposPorTurno = new Map(
      (
        await db('horario')
          .where({ periodo_id: periodoId })
          .groupBy('turno_id')
          .select('turno_id', db.raw('COUNT(*) AS n'))
      ).map((r) => [r.turno_id, Number(r.n)])
    )

    return (await consulta).map((t) => {
      const ids = json(t.turnos_permitidos) ?? []
      return {
        id: t.id,
        doBatcaverna: Boolean(t.batcaverna_id),
        codigo: t.codigo,
        descricao: t.descricao ?? null,
        curso: t.curso,
        nivel: t.nivel,
        turnos: ids,
        turnosDefinidos: !!t.turnos_definidos,
        numeroAlunos: t.numero_alunos,
        aulasSemanais: Number(t.aulas ?? 0),
        temposDisponiveis: ids.reduce((s, tid) => s + (temposPorTurno.get(tid) ?? 0), 0),
      }
    })
  },

  async atualizar(trx, id, d, periodoId) {
    const antes = await exigir(
      trx,
      'turma',
      { id, periodo_id: periodoId },
      'Turma não encontrada neste período'
    )
    // O curso vem do Batcaverna: a turma ligada fica no curso dela.
    if (antes.batcaverna_id) {
      const curso = await trx('curso').where({ id: antes.curso_id }).first()
      Object.assign(d, { curso: curso.nome, nivel: curso.nivel })
    }
    await validarTurma(trx, d, periodoId, id)
    const curso = { id: await idDoCurso(trx, d) }

    await trx('turma')
      .where({ id })
      .update({
        codigo: d.codigo,
        curso_id: curso.id,
        turnos_permitidos: JSON.stringify(d.turnos),
        // Salvar a turma em Dados confirma o turno (pendência das turmas sem turno).
        turnos_definidos: true,
        numero_alunos: d.numeroAlunos,
      })

    const cursoAntes = await trx('curso').where({ id: antes.curso_id }).first()
    const turnosAntes = [...(json(antes.turnos_permitidos) ?? [])].sort((a, b) => a - b)
    const mudou = alterados(
      {
        codigo: antes.codigo,
        curso: cursoAntes?.nome,
        nivel: cursoAntes?.nivel,
        turnos: turnosAntes,
        numeroAlunos: antes.numero_alunos,
      },
      d
    )
    // Só as aulas que a mudança deixa fora do lugar: num turno retirado ou numa sala
    // que deixou de comportar a turma. Acrescentar turno não marca nada.
    const afetadas = mudancaAfetaGrade('turmas', mudou)
      ? await aulasAfetadasPelaTurma(trx, {
          periodoId,
          turmaId: id,
          antes: { turnos: turnosAntes, numeroAlunos: antes.numero_alunos },
          depois: d,
        })
      : []
    const aulasMarcadas = await marcarAulas(
      trx,
      afetadas.map((a) => a.id)
    )
    return { alterados: mudou, aulasMarcadas }
  },

  async excluir(trx, id, periodoId) {
    const turma = await exigir(
      trx,
      'turma',
      { id, periodo_id: periodoId },
      'Turma não encontrada neste período'
    )
    if (turma.batcaverna_id) {
      throw new ErroConflito(
        `A turma ${MSG_BATCAVERNA}; se ela saiu do Batcaverna, tire-a do período em Sincronizar`
      )
    }
    const aulas = await contar(
      trx('aula as a').join('diario as at', 'at.id', 'a.diario_id').where('at.turma_id', id)
    )
    if (aulas)
      throw new ErroConflito(`A turma tem ${aulas} aula(s) alocada(s) em alguma versão da grade`)
    await trx('indisponibilidade').where({ tipo_recurso: 'turma', recurso_id: id }).delete()
    await trx('turma').where({ id }).delete() // diários saem em cascata
  },
}

// ---------- Diários ----------

const diarios = {
  esquema: z
    .object({
      // Na correção, disciplina, sigla e ambiente ausentes ficam como estão. Sigla
      // vazia é gerada pelas iniciais do nome.
      disciplina: texto(150).optional(),
      sigla: z.string().trim().max(20, 'Use no máximo 20 caracteres').optional(),
      tipoAmbiente: z
        .string()
        .max(40)
        .nullish()
        .transform((v) => (v === undefined ? undefined : tipoAmbiente(v))),
      professores: z
        .array(z.number().int().positive())
        .min(1, 'Escolha ao menos um professor')
        .transform((p) => [...new Set(p)].sort((a, b) => a - b)),
      aulasSemanais: inteiro(1, 40, 'Informe ao menos uma aula semanal'),
      tamanhoBloco: inteiro(1, 6, 'O bloco tem ao menos uma aula'),
      grupoParalelo: textoOpcional(40),
    })
    .superRefine((d, ctx) => {
      if (d.tamanhoBloco > d.aulasSemanais) {
        ctx.addIssue({
          code: 'custom',
          path: ['tamanhoBloco'],
          message: 'O bloco não pode ser maior que as aulas semanais',
        })
      }
    }),

  async listar(periodoId, id, versaoId = null) {
    const consulta = db('diario as a')
      .join('turma as t', 't.id', 'a.turma_id')
      .where('a.periodo_id', periodoId)
      .modify(doEscopo(versaoId))
      .orderBy(['t.codigo', 'a.sigla'])
      .select(
        'a.id',
        'a.batcaverna_id',
        'a.turma_id',
        't.codigo as turma',
        'a.disciplina',
        'a.sigla',
        'a.tipo_ambiente',
        'a.aulas_semanais',
        'a.tamanho_bloco',
        'a.grupo_paralelo'
      )
    if (id) consulta.where('a.id', id)
    const linhas = await consulta

    const vinculos = await db('diario_professor as ap')
      .join('professor as p', 'p.id', 'ap.professor_id')
      .whereIn(
        'ap.diario_id',
        linhas.map((l) => l.id)
      )
      .orderBy('p.nome')
      .select('ap.diario_id', 'p.id', 'p.nome', 'p.siape', 'p.cor')
    const porDiario = new Map()
    for (const v of vinculos) {
      if (!porDiario.has(v.diario_id)) porDiario.set(v.diario_id, [])
      porDiario.get(v.diario_id).push({
        id: v.id,
        nome: v.nome,
        siape: v.siape,
        cor: corDoProfessor(v.id, v.cor),
      })
    }

    return linhas.map((a) => ({
      id: a.id,
      // Só na oferta: nos horários, as cópias se ajustam livremente.
      doBatcaverna: Boolean(a.batcaverna_id) && !versaoId,
      turmaId: a.turma_id,
      turma: a.turma,
      disciplina: a.disciplina,
      sigla: a.sigla,
      tipoAmbiente: a.tipo_ambiente,
      professores: (porDiario.get(a.id) ?? []).map((p) => p.id).sort((x, y) => x - y),
      professoresDetalhe: porDiario.get(a.id) ?? [],
      aulasSemanais: a.aulas_semanais,
      tamanhoBloco: a.tamanho_bloco,
      grupoParalelo: a.grupo_paralelo,
    }))
  },

  async atualizar(trx, id, d, periodoId, versaoId = null) {
    const antes = await exigir(
      trx,
      'diario',
      { id, periodo_id: periodoId, versao_id: versaoId },
      versaoId ? 'Diário não encontrado neste horário' : 'Diário não encontrado neste período'
    )
    // Na oferta, disciplina e aulas por semana vêm do Batcaverna. Nos horários, que são
    // cópias, tudo pode ser ajustado.
    if (antes.batcaverna_id && !versaoId) {
      Object.assign(d, { disciplina: antes.disciplina, aulasSemanais: antes.aulas_semanais })
      if (d.tamanhoBloco > d.aulasSemanais) {
        throw new ErroValidacao([
          { campo: 'tamanhoBloco', mensagem: 'O bloco não pode ser maior que as aulas semanais' },
        ])
      }
    }
    const existentes = await trx('professor').whereIn('id', d.professores).pluck('id')
    if (existentes.length !== d.professores.length) {
      throw new ErroValidacao([
        { campo: 'professores', mensagem: 'Há professor inexistente na lista' },
      ])
    }
    const professoresAntes = (
      await trx('diario_professor').where({ diario_id: id }).pluck('professor_id')
    ).sort((a, b) => a - b)
    d.disciplina ??= antes.disciplina
    d.tipoAmbiente ??= antes.tipo_ambiente
    d.sigla = d.sigla === undefined ? antes.sigla : await siglaDoDiario(trx, d, antes, id)

    await trx('diario').where({ id }).update({
      disciplina: d.disciplina,
      sigla: d.sigla,
      tipo_ambiente: d.tipoAmbiente,
      aulas_semanais: d.aulasSemanais,
      tamanho_bloco: d.tamanhoBloco,
      grupo_paralelo: d.grupoParalelo,
    })
    await trx('diario_professor').where({ diario_id: id }).delete()
    await trx('diario_professor').insert(
      d.professores.map((p) => ({ diario_id: id, professor_id: p }))
    )

    const mudou = alterados(
      {
        disciplina: antes.disciplina,
        sigla: antes.sigla,
        tipoAmbiente: antes.tipo_ambiente,
        professores: professoresAntes,
        aulasSemanais: antes.aulas_semanais,
        tamanhoBloco: antes.tamanho_bloco,
        grupoParalelo: antes.grupo_paralelo,
      },
      d
    )
    const aulasMarcadas = mudancaAfetaGrade('diarios', mudou)
      ? await marcarParaRevisao(trx, { periodoId, diarios: [id] })
      : 0
    return { alterados: mudou, aulasMarcadas }
  },

  // Na oferta, nada aponta para o diário (os horários têm cópias). No horário,
  // excluir tira a disciplina dele junto com as aulas; quem chama confirma antes.
  async excluir(trx, id, periodoId, versaoId = null) {
    const diario = await exigir(
      trx,
      'diario',
      { id, periodo_id: periodoId, versao_id: versaoId },
      versaoId ? 'Diário não encontrado neste horário' : 'Diário não encontrado neste período'
    )
    if (diario.batcaverna_id && !versaoId) {
      throw new ErroConflito(
        `O diário ${MSG_BATCAVERNA}; se ele saiu do Batcaverna, tire-o da oferta em Sincronizar`
      )
    }
    const aulas = await contar(trx('aula').where({ diario_id: id }))
    await trx('diario').where({ id }).delete()
    return { aulasRemovidas: aulas }
  },
}

// Sigla do diário: a informada ou, vazia, gerada pelas iniciais do nome. Única na
// turma dentro do escopo (a oferta do período ou um horário), sem diferenciar
// acento e maiúscula. diario: { turma_id, versao_id } do diário.
async function siglaDoDiario(trx, d, diario, idAtual = null) {
  const usadas = await trx('diario')
    .where({ turma_id: diario.turma_id })
    .modify((q) =>
      diario.versao_id ? q.where('versao_id', diario.versao_id) : q.whereNull('versao_id')
    )
    .whereNot({ id: idAtual ?? 0 })
    .select('sigla', 'disciplina')
  if (d.sigla) {
    const outra = usadas.find((u) => chave(u.sigla) === chave(d.sigla))
    if (outra) {
      throw new ErroConflito(`A turma já tem a sigla ${outra.sigla} (${outra.disciplina})`, [
        { campo: 'sigla', mensagem: 'A turma já tem um diário com esta sigla' },
      ])
    }
    return d.sigla
  }
  const ocupadas = new Set(usadas.map((u) => chave(u.sigla)))
  const base = siglaDe(d.disciplina)
  let sigla = base
  for (let n = 2; ocupadas.has(chave(sigla)); n++) sigla = `${base}${n}`
  return sigla
}

// Nome único (sem diferenciar acento e maiúscula).
async function salaUnica(trx, d, idAtual = null) {
  const outra = (await trx('sala').select('id', 'nome')).find(
    (x) => x.id !== idAtual && chave(x.nome) === chave(d.nome)
  )
  if (outra) {
    throw new ErroConflito(`Já existe a sala ${outra.nome}`, [
      { campo: 'nome', mensagem: 'Já existe sala com este nome' },
    ])
  }
}

async function validarTurma(trx, d, periodoId, idAtual = null) {
  const validos = await trx('turno')
    .where({ periodo_id: periodoId })
    .whereIn('id', d.turnos)
    .pluck('id')
  if (validos.length !== d.turnos.length) {
    throw new ErroValidacao([
      { campo: 'turnos', mensagem: 'Há turno que não pertence a este período' },
    ])
  }
  const outra = await trx('turma')
    .where({ periodo_id: periodoId, codigo: d.codigo })
    .whereNot({ id: idAtual ?? 0 })
    .first('id')
  if (outra) {
    throw new ErroConflito(`Já existe a turma ${d.codigo} neste período`, [
      { campo: 'codigo', mensagem: 'Já existe turma com este código no período' },
    ])
  }
}

async function idDoCurso(trx, d) {
  const curso = await trx('curso').where({ nome: d.curso, nivel: d.nivel }).first('id')
  if (curso) return curso.id
  const [id] = await trx('curso').insert({ nome: d.curso, nivel: d.nivel })
  return id
}

// Nome único (sem diferenciar acento e maiúscula).
async function professorUnico(trx, d, idAtual = null) {
  if (d.siape) {
    await garantirUnico(
      trx,
      'professor',
      { siape: d.siape },
      idAtual ?? 0,
      `Já existe professor com o SIAPE ${d.siape}`
    )
  }
  const mesmoNome = (await trx('professor').select('id', 'nome')).find(
    (p) => p.id !== idAtual && chave(p.nome) === chave(d.nome)
  )
  if (mesmoNome) {
    throw new ErroConflito(`Já existe professor chamado ${mesmoNome.nome}`, [
      { campo: 'nome', mensagem: 'Já existe professor com este nome' },
    ])
  }
}

// ---------- Interface comum ----------

function doEscopo(versaoId) {
  return (q) => (versaoId ? q.where('a.versao_id', versaoId) : q.whereNull('a.versao_id'))
}

// As mesmas regras de diário, usadas pelos horários (servicos/horarios.js).
export const regrasDeDiario = diarios

export const ENTIDADES = { professores, turmas, diarios, salas }
export const NOMES_ENTIDADES = Object.keys(ENTIDADES)

async function exigirPeriodo(periodoId) {
  await exigir(db, 'periodo_letivo', { id: periodoId }, 'Período letivo não encontrado')
}

export async function listar(entidade, periodoId) {
  await exigirPeriodo(periodoId)
  return ENTIDADES[entidade].listar(periodoId)
}

export async function atualizar(entidade, periodoId, id, corpo) {
  await exigirPeriodo(periodoId)
  const def = ENTIDADES[entidade]
  const dados = def.esquema.parse(corpo)
  const resultado = await db.transaction((trx) => def.atualizar(trx, id, dados, periodoId))
  const [registro] = await def.listar(periodoId, id)
  return { registro, ...resultado }
}

export async function excluir(entidade, periodoId, id) {
  await exigirPeriodo(periodoId)
  await db.transaction((trx) => ENTIDADES[entidade].excluir(trx, id, periodoId))
}
