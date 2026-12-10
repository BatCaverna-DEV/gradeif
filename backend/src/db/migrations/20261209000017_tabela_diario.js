// A atribuição passa a se chamar diário também no banco:
//   atribuicao              → diario
//   atribuicao_professor    → diario_professor (atribuicao_id → diario_id)
//   aula.atribuicao_id      → aula.diario_id
// Chaves estrangeiras e índices são recriados com os nomes novos. Os dados não mudam.

const NOMES = {
  up: { de: 'atribuicao', para: 'diario' },
  down: { de: 'diario', para: 'atribuicao' },
}

async function renomear(knex, { de, para }) {
  const col = `${de}_id`
  const nova = `${para}_id`

  // 1. Solta o que aponta para a tabela antiga ou usa os nomes antigos.
  await knex.schema.alterTable('aula', (t) => t.dropForeign([col]))
  await knex.schema.alterTable(`${de}_professor`, (t) => {
    t.dropForeign([col])
    t.dropForeign(['professor_id'])
  })
  await knex.schema.alterTable(de, (t) => {
    t.dropForeign(['periodo_id'])
    t.dropForeign(['turma_id'])
    t.dropForeign(['versao_id'])
  })

  // 2. Renomeia tabelas, colunas e índices.
  await knex.raw(
    `RENAME TABLE \`${de}\` TO \`${para}\`, \`${de}_professor\` TO \`${para}_professor\``
  )
  await knex.raw(
    `ALTER TABLE \`${para}\` RENAME INDEX \`${de}_turma_sigla_escopo_unique\` TO \`${para}_turma_sigla_escopo_unique\``
  )
  await knex.raw(`ALTER TABLE \`${para}_professor\` RENAME COLUMN \`${col}\` TO \`${nova}\``)
  await knex.raw(
    `ALTER TABLE \`${para}_professor\` DROP INDEX \`${de}_professor_professor_id_foreign\``
  )
  await knex.raw(`ALTER TABLE aula RENAME COLUMN \`${col}\` TO \`${nova}\``)
  await knex.raw(`ALTER TABLE aula DROP INDEX \`aula_${col}_foreign\``)
  await knex.raw(
    `ALTER TABLE aula RENAME INDEX \`aula_versao_id_${col}_index\` TO \`aula_versao_id_${nova}_index\``
  )
  for (const c of ['periodo_id', 'versao_id']) {
    await knex.raw(`ALTER TABLE \`${para}\` DROP INDEX \`${de}_${c}_foreign\``)
  }

  // 3. Recria as chaves estrangeiras com os nomes novos (mesmas regras de antes).
  await knex.schema.alterTable(para, (t) => {
    t.foreign('periodo_id').references('periodo_letivo.id').onDelete('CASCADE')
    t.foreign('turma_id').references('turma.id').onDelete('CASCADE')
    t.foreign('versao_id').references('versao_grade.id').onDelete('CASCADE')
  })
  await knex.schema.alterTable(`${para}_professor`, (t) => {
    t.foreign(nova).references(`${para}.id`).onDelete('CASCADE')
    t.foreign('professor_id').references('professor.id').onDelete('RESTRICT')
  })
  await knex.schema.alterTable('aula', (t) => {
    t.foreign(nova).references(`${para}.id`).onDelete('CASCADE')
  })
}

export async function up(knex) {
  await renomear(knex, NOMES.up)
}

export async function down(knex) {
  await renomear(knex, NOMES.down)
}
