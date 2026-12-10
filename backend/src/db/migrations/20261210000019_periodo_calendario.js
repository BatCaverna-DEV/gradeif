// O período letivo passa a ter os campos do calendário do Batcaverna:
//   nome        → descricao (até 100 caracteres, continua única)
//   ano, semestre  (novos; tirados do nome "2027.1" ou, sem esse formato, da data de início)
//   data_inicio → inicio
//   data_fim    → fim
// situacao continua: é do GradeIF (planejamento, publicado, encerrado).

export async function up(knex) {
  await knex.schema.alterTable('periodo_letivo', (t) => {
    t.string('descricao', 100).nullable().after('id')
    t.smallint('ano').unsigned().nullable().after('descricao')
    t.tinyint('semestre').unsigned().nullable().after('ano')
  })
  await knex.raw(`
    UPDATE periodo_letivo SET
      descricao = nome,
      ano = IF(nome REGEXP '^[0-9]{4}', CAST(LEFT(nome, 4) AS UNSIGNED), YEAR(data_inicio)),
      semestre = IF(nome REGEXP '^[0-9]{4}[.-/][12]$', CAST(RIGHT(nome, 1) AS UNSIGNED),
                    IF(MONTH(data_inicio) <= 6, 1, 2))`)
  await knex.schema.alterTable('periodo_letivo', (t) => {
    t.dropUnique(['nome'])
    t.dropColumn('nome')
  })
  await knex.schema.alterTable('periodo_letivo', (t) => {
    t.string('descricao', 100).notNullable().alter()
    t.smallint('ano').unsigned().notNullable().alter()
    t.tinyint('semestre').unsigned().notNullable().alter()
    t.unique(['descricao'])
    t.index(['ano', 'semestre'])
    t.renameColumn('data_inicio', 'inicio')
    t.renameColumn('data_fim', 'fim')
  })
}

export async function down(knex) {
  await knex.schema.alterTable('periodo_letivo', (t) => {
    t.string('nome', 20).nullable().after('id')
  })
  await knex.raw('UPDATE periodo_letivo SET nome = LEFT(descricao, 20)')
  await knex.schema.alterTable('periodo_letivo', (t) => {
    t.dropUnique(['descricao'])
    t.dropIndex(['ano', 'semestre'])
    t.dropColumn('descricao')
    t.dropColumn('ano')
    t.dropColumn('semestre')
  })
  await knex.schema.alterTable('periodo_letivo', (t) => {
    t.string('nome', 20).notNullable().alter()
    t.unique(['nome'])
    t.renameColumn('inicio', 'data_inicio')
    t.renameColumn('fim', 'data_fim')
  })
}
