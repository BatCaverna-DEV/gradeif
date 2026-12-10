// Renomeia "atribuicaoId" para "diarioId" nos detalhes já gravados dos horários
// (lista naoAlocados da geração), para acompanhar a troca de nome no código.

const trocar = (knex, de, para) =>
  knex.raw(`UPDATE versao_grade SET detalhes = REPLACE(detalhes, ?, ?) WHERE detalhes LIKE ?`, [
    `"${de}"`,
    `"${para}"`,
    `%"${de}"%`,
  ])

export async function up(knex) {
  await trocar(knex, 'atribuicaoId', 'diarioId')
}

export async function down(knex) {
  await trocar(knex, 'diarioId', 'atribuicaoId')
}
