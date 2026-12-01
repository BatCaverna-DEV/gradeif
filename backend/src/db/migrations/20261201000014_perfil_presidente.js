// Perfil "presidente": altera qualquer horário, muda o editor de qualquer horário
// e cuida das contas de acesso. A conta inicial (GESTOR_EMAIL) vira presidente;
// se ela não existir, o gestor ativo mais antigo, para que sempre haja um.
import { env } from '../../config/env.js'

export async function up(knex) {
  await knex.raw(
    "ALTER TABLE usuario MODIFY perfil ENUM('presidente', 'gestor', 'professor') NOT NULL DEFAULT 'professor'"
  )
  await knex('usuario')
    .where({ email: env.GESTOR_EMAIL, perfil: 'gestor' })
    .update({ perfil: 'presidente' })
  const temPresidente = await knex('usuario').where({ perfil: 'presidente', ativo: true }).first()
  if (!temPresidente) {
    const gestor = await knex('usuario')
      .where({ perfil: 'gestor', ativo: true })
      .orderBy('id')
      .first('id')
    if (gestor) await knex('usuario').where({ id: gestor.id }).update({ perfil: 'presidente' })
  }
}

export async function down(knex) {
  await knex('usuario').where({ perfil: 'presidente' }).update({ perfil: 'gestor' })
  await knex.raw(
    "ALTER TABLE usuario MODIFY perfil ENUM('gestor', 'professor') NOT NULL DEFAULT 'professor'"
  )
}
