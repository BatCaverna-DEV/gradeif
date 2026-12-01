import bcrypt from 'bcryptjs'
import { env } from '../../config/env.js'

// Cria (ou mantém) a conta inicial definida em GESTOR_EMAIL / GESTOR_SENHA, com o
// perfil presidente (pode tudo, inclusive criar as outras contas).
export async function seed(knex) {
  const existente = await knex('usuario').where({ email: env.GESTOR_EMAIL }).first()
  if (existente) return

  await knex('usuario').insert({
    nome: env.GESTOR_NOME,
    email: env.GESTOR_EMAIL,
    senha_hash: await bcrypt.hash(env.GESTOR_SENHA, 10),
    perfil: 'presidente',
    ativo: true,
  })
}
