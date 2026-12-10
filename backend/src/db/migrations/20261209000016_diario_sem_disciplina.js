// O diário (tabela atribuicao) deixa de apontar para a tabela disciplina: guarda
// o nome da disciplina e a sigla como texto, como virão do diário do Batcaverna.
// O tipo de ambiente, que era da disciplina e decide a sala (R7), passa para o
// diário. Os diários existentes recebem os valores da disciplina que apontavam, e
// a tabela disciplina é excluída.
//   atribuicao.disciplina     nome da disciplina
//   atribuicao.sigla          sigla; única por turma dentro do escopo (oferta ou horário)
//   atribuicao.tipo_ambiente  tipo de sala exigido (padrão "sala")

export async function up(knex) {
  await knex.schema.alterTable('atribuicao', (t) => {
    t.string('disciplina', 150).nullable().after('turma_id')
    t.string('sigla', 20).nullable().after('disciplina')
    t.string('tipo_ambiente', 40).notNullable().defaultTo('sala').after('sigla')
  })
  await knex.raw(
    `UPDATE atribuicao a JOIN disciplina d ON d.id = a.disciplina_id
        SET a.disciplina = d.nome, a.sigla = d.sigla, a.tipo_ambiente = d.tipo_ambiente`
  )
  await knex.schema.alterTable('atribuicao', (t) => {
    t.string('disciplina', 150).notNullable().alter()
    t.string('sigla', 20).notNullable().alter()
  })
  // O índice novo começa por turma_id, então continua servindo à chave estrangeira da turma.
  await knex.schema.alterTable('atribuicao', (t) => {
    t.unique(['turma_id', 'sigla', 'escopo'], { indexName: 'atribuicao_turma_sigla_escopo_unique' })
  })
  await knex.schema.alterTable('atribuicao', (t) => {
    t.dropForeign(['disciplina_id'])
    t.dropUnique([], 'atribuicao_turma_disciplina_escopo_unique')
  })
  await knex.schema.alterTable('atribuicao', (t) => {
    t.dropColumn('disciplina_id')
  })
  await knex.schema.dropTable('disciplina')
}

// Recria a tabela disciplina a partir das siglas dos diários (o nome e o tipo de
// ambiente vêm do primeiro diário de cada sigla).
export async function down(knex) {
  await knex.schema.createTable('disciplina', (t) => {
    t.increments('id').primary()
    t.string('sigla', 20).notNullable().unique()
    t.string('nome', 150).notNullable()
    t.string('tipo_ambiente', 40).notNullable().defaultTo('sala')
    t.timestamps(true, true)
  })
  // Mesma colação da atribuicao: senão o JOIN por sigla abaixo falha ("Illegal mix of
  // collations") quando o padrão do servidor é outro.
  const [[{ colacao }]] = await knex.raw(
    `SELECT TABLE_COLLATION AS colacao FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'atribuicao'`
  )
  await knex.raw(`ALTER TABLE disciplina CONVERT TO CHARACTER SET utf8mb4 COLLATE ${colacao}`)
  await knex.raw(
    `INSERT INTO disciplina (sigla, nome, tipo_ambiente)
       SELECT a.sigla, MIN(a.disciplina), MIN(a.tipo_ambiente) FROM atribuicao a GROUP BY a.sigla`
  )
  await knex.schema.alterTable('atribuicao', (t) => {
    t.integer('disciplina_id').unsigned().nullable().after('turma_id')
  })
  await knex.raw(
    'UPDATE atribuicao a JOIN disciplina d ON d.sigla = a.sigla SET a.disciplina_id = d.id'
  )
  await knex.schema.alterTable('atribuicao', (t) => {
    t.integer('disciplina_id').unsigned().notNullable().alter()
    t.foreign('disciplina_id').references('id').inTable('disciplina')
    t.unique(['turma_id', 'disciplina_id', 'escopo'], {
      indexName: 'atribuicao_turma_disciplina_escopo_unique',
    })
  })
  await knex.schema.alterTable('atribuicao', (t) => {
    t.dropUnique([], 'atribuicao_turma_sigla_escopo_unique')
    t.dropColumn('disciplina')
    t.dropColumn('sigla')
    t.dropColumn('tipo_ambiente')
  })
}
