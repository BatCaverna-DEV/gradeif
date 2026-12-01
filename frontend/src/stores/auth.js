// F1-13 — Store do usuário autenticado.
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { http, definirAoNaoAutenticado } from '@/api/http'

export const useAuthStore = defineStore('auth', () => {
  const usuario = ref(null)
  const verificado = ref(false) // já consultou /auth/eu nesta carga da página

  const autenticado = computed(() => !!usuario.value)
  // O presidente faz tudo o que o gestor faz, e mais: altera qualquer horário, muda
  // o editor de qualquer horário e cuida das contas de acesso.
  const ehPresidente = computed(() => usuario.value?.perfil === 'presidente')
  const ehGestor = computed(() => ['presidente', 'gestor'].includes(usuario.value?.perfil))
  // Editor do horário (versao.editor): o dono da edição.
  const ehEditorDe = (versao) => !!versao?.editor && versao.editor.id === usuario.value?.id
  // Quem pode alterar o horário: o editor, ou o presidente (sem virar o editor).
  const podeEditar = (versao) => !!versao && (ehPresidente.value || ehEditorDe(versao))

  definirAoNaoAutenticado(() => {
    usuario.value = null
  })

  async function carregar() {
    if (verificado.value) return usuario.value
    try {
      const { usuario: u } = await http.get('/auth/eu')
      usuario.value = u
    } catch {
      usuario.value = null
    } finally {
      verificado.value = true
    }
    return usuario.value
  }

  async function entrar(email, senha) {
    const { usuario: u } = await http.post('/auth/login', { email, senha })
    usuario.value = u
    verificado.value = true
    return u
  }

  async function sair() {
    try {
      await http.post('/auth/logout')
    } finally {
      usuario.value = null
    }
  }

  return {
    usuario,
    autenticado,
    ehPresidente,
    ehGestor,
    ehEditorDe,
    podeEditar,
    carregar,
    entrar,
    sair,
  }
})
