// Remove o que sobrou da importação de planilhas e da primeira sincronização com
// o Batcaverna, ambas removidas do código:
//   importacao          histórico dos arquivos importados
//   vinculo_batcaverna  vínculos da sincronização antiga (sem uso)
//   turma.chave_oferta  chave da turma na planilha de oferta
// O down recria a estrutura vazia: os dados apagados só voltam de um backup.

export async function up(knex) {
  await knex.schema.dropTableIfExists('vinculo_batcaverna')
  await knex.schema.dropTableIfExists('importacao')
  await knex.schema.alterTable('turma', (t) => {
    t.dropUnique(['periodo_id', 'chave_oferta'])
    t.dropColumn('chave_oferta')
  })
}

export async function down(knex) {
  await knex.schema.alterTable('turma', (t) => {
    t.string('chave_oferta', 200).nullable().after('codigo')
    t.unique(['periodo_id', 'chave_oferta'])
  })
  await knex.schema.createTable('importacao', (t) => {
    t.increments('id')
    t.integer('periodo_id')
      .unsigned()
      .notNullable()
      .references('id')
      .inTable('periodo_letivo')
      .onDelete('CASCADE')
    t.enu('tipo', [
      'professores',
      'turmas',
      'disciplinas',
      'atribuicoes',
      'salas',
      'oferta',
      'batcaverna',
    ]).notNullable()
    t.string('arquivo', 255).notNullable()
    t.integer('usuario_id')
      .unsigned()
      .nullable()
      .references('id')
      .inTable('usuario')
      .onDelete('SET NULL')
    t.integer('criadas').unsigned().notNullable().defaultTo(0)
    t.integer('atualizadas').unsigned().notNullable().defaultTo(0)
    t.integer('rejeitadas').unsigned().notNullable().defaultTo(0)
    t.json('relatorio').nullable()
    t.timestamp('criado_em').notNullable().defaultTo(knex.fn.now())
    t.index(['periodo_id', 'tipo'])
  })
  await knex.schema.createTable('vinculo_batcaverna', (t) => {
    t.increments('id')
    t.integer('periodo_id')
      .unsigned()
      .notNullable()
      .references('id')
      .inTable('periodo_letivo')
      .onDelete('CASCADE')
    t.enu('tipo', ['calendario', 'turma']).notNullable()
    t.string('externo_id', 36).notNullable()
    t.string('rotulo', 200).nullable()
    t.integer('turma_id')
      .unsigned()
      .nullable()
      .references('id')
      .inTable('turma')
      .onDelete('CASCADE')
    t.boolean('ignorado').notNullable().defaultTo(false)
    t.timestamp('sincronizado_em').nullable()
    t.timestamps(true, true)
    t.unique(['tipo', 'externo_id', 'periodo_id'])
    t.index(['periodo_id', 'tipo'])
  })
}
