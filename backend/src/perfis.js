// Perfis de acesso.
//   presidente → tudo o que o gestor faz, mais: altera qualquer horário (sem ser o
//                editor), muda o editor de qualquer horário e cuida das contas;
//   gestor     → gestão do período; altera só os horários de que é editor;
//   professor  → a própria disponibilidade e a própria grade.
export const PERFIS = Object.freeze({
  PRESIDENTE: 'presidente',
  GESTOR: 'gestor',
  PROFESSOR: 'professor',
})

// Perfis que fazem a gestão (o presidente faz tudo o que o gestor faz).
export const PERFIS_DE_GESTAO = Object.freeze([PERFIS.PRESIDENTE, PERFIS.GESTOR])

export const fazGestao = (perfil) => PERFIS_DE_GESTAO.includes(perfil)
export const ehPresidente = (perfil) => perfil === PERFIS.PRESIDENTE
