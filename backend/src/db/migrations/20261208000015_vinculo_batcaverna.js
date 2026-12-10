// Vínculos da sincronização com o Batcaverna (removida em 09/12/2026; a tabela fica
// sem uso até a sincronização ser refeita).
//   calendario → o calendário do Batcaverna que alimenta o período (um por período);
//   turma      → a turma do GradeIF que recebe os diários de uma turma do Batcaverna,
//                ou "ignorada" (turma falsa, de outro campus...).
// externo_id é o UUID do Batcaverna, o único identificador estável de lá.
export async function up(knex) {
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
    t.string('rotulo', 200).nullable() // como o Batcaverna chama, para mostrar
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
  await knex.raw(
    "ALTER TABLE importacao MODIFY tipo ENUM('professores','turmas','disciplinas','atribuicoes','salas','oferta','batcaverna') NOT NULL"
  )
}

export async function down(knex) {
  await knex.raw("DELETE FROM importacao WHERE tipo = 'batcaverna'")
  await knex.raw(
    "ALTER TABLE importacao MODIFY tipo ENUM('professores','turmas','disciplinas','atribuicoes','salas','oferta') NOT NULL"
  )
  await knex.schema.dropTableIfExists('vinculo_batcaverna')
}
