// Ligação com o Batcaverna, que passa a alimentar o GradeIF (ver docs/decisoes.md,
// 10/12/2026). Cada registro espelhado guarda o UUID do Batcaverna em batcaverna_id:
//   periodo_letivo ← calendário   (+ sincronizado_em: última sincronização)
//   professor      ← professor
//   curso          ← curso
//   turma          ← turma        (+ descricao; código até 50 caracteres)
//   diario         ← diário       (único por escopo: os horários têm cópias da oferta)
// Registros sem batcaverna_id são os de antes da sincronização.
// Os códigos de turma se repetem no Batcaverna ("2027.1-BAD"); por isso a turma deixa
// de ser única por período + código e passa a ser única pelo batcaverna_id.

const uuid = (t) => t.string('batcaverna_id', 36).nullable()

export async function up(knex) {
  await knex.schema.alterTable('periodo_letivo', (t) => {
    uuid(t).after('id')
    t.timestamp('sincronizado_em').nullable().after('situacao')
    t.unique(['batcaverna_id'])
  })
  for (const tabela of ['professor', 'curso']) {
    await knex.schema.alterTable(tabela, (t) => {
      uuid(t).after('id')
      t.unique(['batcaverna_id'])
    })
  }
  await knex.schema.alterTable('turma', (t) => {
    uuid(t).after('id')
    t.string('codigo', 50).notNullable().alter()
    t.string('descricao', 100).nullable().after('codigo')
    t.unique(['batcaverna_id'])
    t.index(['periodo_id'])
  })
  await knex.schema.alterTable('turma', (t) => {
    t.dropUnique(['periodo_id', 'codigo'])
  })
  await knex.schema.alterTable('diario', (t) => {
    uuid(t).after('id')
    t.unique(['batcaverna_id', 'escopo'])
  })
}

export async function down(knex) {
  await knex.schema.alterTable('diario', (t) => {
    t.dropUnique(['batcaverna_id', 'escopo'])
    t.dropColumn('batcaverna_id')
  })
  await knex.schema.alterTable('turma', (t) => {
    t.unique(['periodo_id', 'codigo'])
  })
  await knex.schema.alterTable('turma', (t) => {
    t.dropIndex(['periodo_id'])
    t.dropUnique(['batcaverna_id'])
    t.dropColumn('batcaverna_id')
    t.dropColumn('descricao')
    t.string('codigo', 40).notNullable().alter()
  })
  for (const tabela of ['curso', 'professor']) {
    await knex.schema.alterTable(tabela, (t) => {
      t.dropUnique(['batcaverna_id'])
      t.dropColumn('batcaverna_id')
    })
  }
  await knex.schema.alterTable('periodo_letivo', (t) => {
    t.dropUnique(['batcaverna_id'])
    t.dropColumn('batcaverna_id')
    t.dropColumn('sincronizado_em')
  })
}
