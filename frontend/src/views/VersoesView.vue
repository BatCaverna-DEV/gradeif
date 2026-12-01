<!--
  Horários do período (tabela versao_grade). Cada horário tem nome e as próprias
  atribuições, copiadas da oferta (ou de outro horário) quando é criado. Depois de
  configurar as atribuições, o horário é gerado pelo solver e ajustado no editor.
  Cada horário tem um editor (quem o criou, ou a quem ele transferiu): só ele gera,
  edita, renomeia, publica e exclui; os outros gestores visualizam e duplicam.
-->
<template>
  <div>
    <header class="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-3">
      <div>
        <h1 class="h3 mb-0">Horários</h1>
        <p class="text-body-secondary mb-0">
          Crie quantos horários quiser, cada um com as próprias atribuições: mudar professor, aulas
          ou disciplinas num horário não afeta a oferta nem os outros.
        </p>
      </div>
      <div v-if="periodo" class="d-flex gap-2">
        <RouterLink
          v-if="versoes.length > 1"
          :to="{ name: 'comparar' }"
          class="btn btn-outline-secondary btn-sm"
          >Comparar horários</RouterLink
        >
        <BButton variant="primary" size="sm" @click="abrirNovo">Novo horário</BButton>
      </div>
    </header>

    <BAlert v-if="!periodo" :model-value="true" variant="warning"
      >Selecione um período letivo.</BAlert
    >

    <template v-else>
      <BAlert :model-value="!!erro" variant="danger" dismissible @update:model-value="erro = ''">
        {{ erro }}
      </BAlert>
      <BAlert
        :model-value="!!sucesso"
        variant="success"
        dismissible
        @update:model-value="sucesso = ''"
      >
        {{ sucesso }}
      </BAlert>

      <BCard v-if="carregando || !versoes.length" no-body>
        <div v-if="carregando" class="text-center py-5"><BSpinner label="Carregando" /></div>
        <div v-else class="text-body-secondary p-3">
          <p class="mb-2">Nenhum horário neste período.</p>
          <BButton variant="primary" size="sm" @click="abrirNovo">Criar o primeiro horário</BButton>
        </div>
      </BCard>

      <!-- Uma seção por situação de edição: os que eu edito primeiro. -->
      <template v-else>
        <!-- O que está publicado agora, em destaque. -->
        <div
          v-if="publicado"
          class="publicado-agora d-flex flex-wrap align-items-center gap-2 mb-3"
        >
          <i class="bi bi-broadcast" aria-hidden="true" />
          <span
            >Publicado agora: <strong>{{ publicado.nome }}</strong
            >. É o que a consulta pública mostra.</span
          >
          <RouterLink
            :to="{ name: 'versao', params: { id: publicado.id } }"
            class="ms-auto small fw-semibold"
            >Ver horário</RouterLink
          >
        </div>

        <section v-for="g in grupos" :key="g.chave" class="mb-4" :aria-labelledby="`g-${g.chave}`">
          <div class="d-flex flex-wrap align-items-center gap-2 mb-2">
            <i :class="`bi bi-${g.icone} text-body-secondary`" aria-hidden="true" />
            <h2 :id="`g-${g.chave}`" class="h6 mb-0">{{ g.titulo }}</h2>
            <span class="badge rounded-pill text-bg-light border">{{ g.itens.length }}</span>
            <span class="small text-body-secondary">{{ g.descricao }}</span>
          </div>
          <div v-if="!g.itens.length" class="vazio small text-body-secondary">
            {{ g.vazio }}
            <BButton variant="link" size="sm" class="p-0 align-baseline" @click="abrirNovo"
              >Criar um horário</BButton
            >
          </div>

          <div v-else class="cartoes">
            <article
              v-for="item in g.itens"
              :key="item.id"
              class="cartao"
              :class="[`tom-${situacao(item).tom}`, { 'cartao-publicado': item.publicada }]"
            >
              <header class="d-flex align-items-start gap-2">
                <div class="flex-grow-1 min-w-0">
                  <div class="d-flex flex-wrap align-items-center gap-2">
                    <RouterLink
                      :to="{ name: 'versao', params: { id: item.id } }"
                      class="nome text-truncate"
                      :title="item.nome"
                      >{{ item.nome }}</RouterLink
                    >
                    <BBadge v-if="item.publicada" variant="primary">
                      <i class="bi bi-broadcast me-1" aria-hidden="true" />Publicado
                    </BBadge>
                  </div>
                  <div class="small text-body-secondary">{{ descricaoOrigem(item) }}</div>
                </div>
                <BDropdown
                  size="sm"
                  variant="link"
                  no-caret
                  end
                  toggle-class="mais text-body-secondary"
                >
                  <template #button-content>
                    <i class="bi bi-three-dots-vertical" aria-hidden="true" />
                    <span class="visually-hidden">Mais ações para {{ item.nome }}</span>
                  </template>
                  <BDropdownItem
                    v-if="!item.publicada && item.totalAulas && podeEditar(item)"
                    @click="pedirPublicacao(item)"
                    ><i class="bi bi-broadcast me-2" aria-hidden="true" />Publicar</BDropdownItem
                  >
                  <BDropdownItem
                    v-if="item.publicada && podeEditar(item)"
                    @click="despublicar(item)"
                    ><i class="bi bi-eye-slash me-2" aria-hidden="true" />Despublicar</BDropdownItem
                  >
                  <BDropdownItem
                    v-if="!item.publicada && item.totalAulas && podeEditar(item)"
                    :to="{ name: 'geracao', query: { horario: item.id } }"
                    ><i class="bi bi-arrow-repeat me-2" aria-hidden="true" />Gerar de
                    novo</BDropdownItem
                  >
                  <BDropdownItem
                    v-if="item.totalAulas"
                    :to="{ name: 'exportacoes', query: { versao: item.id } }"
                    ><i class="bi bi-download me-2" aria-hidden="true" />Exportar</BDropdownItem
                  >
                  <BDropdownItem
                    v-if="versoes.length > 1"
                    :to="{ name: 'comparar', query: { a: item.id } }"
                    ><i class="bi bi-layout-split me-2" aria-hidden="true" />Comparar</BDropdownItem
                  >
                  <BDropdownDivider />
                  <BDropdownItem v-if="podeEditar(item)" @click="abrirRenomear(item)"
                    ><i
                      class="bi bi-input-cursor-text me-2"
                      aria-hidden="true"
                    />Renomear</BDropdownItem
                  >
                  <BDropdownItem @click="abrirNovo(item)"
                    ><i class="bi bi-copy me-2" aria-hidden="true" />Duplicar</BDropdownItem
                  >
                  <template v-if="podeEditar(item)">
                    <BDropdownDivider />
                    <BDropdownItem
                      variant="danger"
                      :disabled="item.publicada"
                      :title="item.publicada ? 'O horário publicado não pode ser excluído' : ''"
                      @click="exclusao = { visivel: true, item }"
                      ><i class="bi bi-trash me-2" aria-hidden="true" />Excluir</BDropdownItem
                    >
                  </template>
                </BDropdown>
              </header>

              <div class="situacao" :title="situacao(item).dica">
                <i :class="`bi bi-${situacao(item).icone}`" aria-hidden="true" />
                {{ situacao(item).rotulo }}
              </div>

              <dl class="numeros">
                <div>
                  <dt>Atribuições</dt>
                  <dd>
                    <RouterLink :to="{ name: 'horario-atribuicoes', params: { id: item.id } }">{{
                      item.totalAtribuicoes
                    }}</RouterLink>
                  </dd>
                </div>
                <div>
                  <dt>Aulas na grade</dt>
                  <dd>
                    {{ item.totalAulas }}<span class="de"> / {{ item.aulasPrevistas ?? 0 }}</span>
                  </dd>
                </div>
                <div>
                  <dt>Pontuação</dt>
                  <dd>{{ item.totalAulas ? formatarNumero(item.pontuacao) : '—' }}</dd>
                </div>
              </dl>

              <div
                class="progresso"
                role="progressbar"
                :aria-valuenow="progresso(item)"
                aria-valuemin="0"
                aria-valuemax="100"
                :aria-label="`${progresso(item)}% das aulas da semana na grade`"
                :title="`${progresso(item)}% das aulas da semana na grade`"
              >
                <div class="progresso-barra" :style="{ width: `${progresso(item)}%` }" />
              </div>

              <div
                v-if="item.aulasFixadas || item.aulasRevisar || item.detalhes?.cancelada"
                class="d-flex flex-wrap gap-1"
              >
                <span v-if="item.aulasFixadas" class="etiqueta"
                  ><i class="bi bi-pin-angle" aria-hidden="true" />
                  {{ item.aulasFixadas }} fixada(s)</span
                >
                <span v-if="item.aulasRevisar" class="etiqueta etiqueta-aviso"
                  ><i class="bi bi-exclamation-triangle" aria-hidden="true" />
                  {{ item.aulasRevisar }} para revisar</span
                >
                <span v-if="item.detalhes?.cancelada" class="etiqueta etiqueta-aviso"
                  ><i class="bi bi-stopwatch" aria-hidden="true" /> geração encerrada antes do
                  tempo</span
                >
              </div>

              <EditorDoHorario :versao="item" compacto @atualizado="substituir" />

              <footer class="d-flex flex-wrap gap-1 mt-auto pt-2">
                <RouterLink :to="acaoPrincipal(item).para" class="btn btn-sm btn-primary">{{
                  acaoPrincipal(item).rotulo
                }}</RouterLink>
                <RouterLink
                  :to="{ name: 'horario-atribuicoes', params: { id: item.id } }"
                  class="btn btn-sm btn-outline-secondary"
                  >Atribuições</RouterLink
                >
                <RouterLink
                  :to="{ name: 'disponibilidade', query: { horario: item.id } }"
                  class="btn btn-sm btn-outline-secondary"
                  >Disponibilidade</RouterLink
                >
              </footer>
            </article>
          </div>
        </section>
      </template>
      <p class="small text-body-secondary mt-2">
        Só o editor de cada horário (e o presidente) o altera; os outros gestores visualizam e podem
        duplicá-lo. A situação e a pontuação são as da última geração ou edição. A tela do horário
        reavalia com os dados e os pesos atuais.
      </p>
    </template>

    <BModal
      v-model="novo.visivel"
      :title="novo.copiarDe ? 'Duplicar horário' : 'Novo horário'"
      ok-title="Criar"
      cancel-title="Cancelar"
      :ok-disabled="novo.enviando"
      @ok.prevent="criar"
    >
      <BForm @submit.prevent="criar">
        <BFormGroup
          label="Nome do horário"
          label-for="nome-novo"
          :invalid-feedback="novo.erro"
          :state="novo.erro ? false : null"
        >
          <BFormInput
            id="nome-novo"
            v-model="novo.nome"
            maxlength="80"
            placeholder="Ex.: Proposta com TDS à tarde"
            :state="novo.erro ? false : null"
            autofocus
          />
        </BFormGroup>
        <BFormGroup label="Começar de" label-for="origem-novo" class="mt-3">
          <BFormSelect id="origem-novo" v-model="novo.copiarDe" :options="opcoesOrigem" />
          <template #description>
            {{
              novo.copiarDe
                ? 'Copia as atribuições e as aulas do horário escolhido.'
                : 'Começa sem aulas, com as atribuições da oferta do período. Ajuste as atribuições e depois gere.'
            }}
          </template>
        </BFormGroup>
      </BForm>
    </BModal>

    <BModal
      v-model="renomear.visivel"
      title="Renomear horário"
      ok-title="Salvar"
      cancel-title="Cancelar"
      @ok.prevent="salvarNome"
    >
      <BForm @submit.prevent="salvarNome">
        <BFormGroup
          label="Nome"
          label-for="nome-versao"
          :invalid-feedback="renomear.erro"
          :state="renomear.erro ? false : null"
        >
          <BFormInput
            id="nome-versao"
            v-model="renomear.nome"
            maxlength="80"
            :state="renomear.erro ? false : null"
            autofocus
          />
        </BFormGroup>
      </BForm>
    </BModal>

    <BModal
      v-model="publicacao.visivel"
      title="Publicar horário"
      :ok-title="publicacao.forcar ? 'Publicar mesmo assim' : 'Publicar'"
      :ok-variant="publicacao.forcar ? 'danger' : 'success'"
      :ok-disabled="publicacao.enviando"
      cancel-title="Cancelar"
      @ok.prevent="publicar"
    >
      <p>
        Publicar <strong>{{ publicacao.item?.nome }}</strong
        >? Ele passa a aparecer na consulta pública e fica bloqueado para edição. Se outro horário
        do período estiver publicado, ele deixa de estar.
      </p>
      <BAlert :model-value="!!publicacao.aviso" variant="warning" class="mb-0">{{
        publicacao.aviso
      }}</BAlert>
    </BModal>

    <BModal
      v-model="exclusao.visivel"
      title="Excluir horário"
      ok-title="Excluir"
      ok-variant="danger"
      cancel-title="Cancelar"
      @ok="excluir"
    >
      Excluir <strong>{{ exclusao.item?.nome }}</strong
      >, com as {{ exclusao.item?.totalAtribuicoes }} atribuições e as
      {{ exclusao.item?.totalAulas }} aulas dele? Esta ação não pode ser desfeita. A oferta e os
      outros horários não mudam.
    </BModal>
  </div>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue'
import {
  BAlert,
  BBadge,
  BButton,
  BCard,
  BDropdown,
  BDropdownDivider,
  BDropdownItem,
  BForm,
  BFormGroup,
  BFormInput,
  BFormSelect,
  BModal,
  BSpinner,
} from 'bootstrap-vue-next'
import { http, mensagemDeErro } from '@/api/http'
import { useAuthStore } from '@/stores/auth'
import { usePeriodoStore } from '@/stores/periodo'
import EditorDoHorario from '@/components/EditorDoHorario.vue'
import { formatarDataHora, formatarNumero } from '@/utils/formato'

const periodoStore = usePeriodoStore()
const auth = useAuthStore()
const podeEditar = (item) => auth.podeEditar(item)
const periodo = computed(() => periodoStore.ativo)
const base = computed(() => `/periodos/${periodo.value?.id}/versoes`)

const versoes = ref([])
const carregando = ref(false)
const erro = ref('')
const sucesso = ref('')
const novo = reactive({ visivel: false, nome: '', copiarDe: null, erro: '', enviando: false })
const renomear = reactive({ visivel: false, item: null, nome: '', erro: '' })
const exclusao = ref({ visivel: false, item: null })
const publicacao = reactive({
  visivel: false,
  item: null,
  aviso: '',
  forcar: false,
  enviando: false,
})

const opcoesOrigem = computed(() => [
  { value: null, text: 'Oferta do período (atribuições importadas)' },
  ...versoes.value.map((v) => ({ value: v.id, text: `Cópia de ${v.nome}` })),
])

function descricaoOrigem(item) {
  const geradoEm = item.detalhes?.geradoEm
  if (item.origem === 'solver' && geradoEm) return `Gerado em ${formatarDataHora(geradoEm)}`
  if (item.detalhes?.copiaDe) return `Cópia criada em ${formatarDataHora(item.criadaEm)}`
  return `Criado em ${formatarDataHora(item.criadaEm)}`
}

// ---------- Cartão de cada horário ----------
const publicado = computed(() => versoes.value.find((v) => v.publicada) ?? null)

// Situação da última geração ou edição; o tom pinta a faixa do cartão.
function situacao(item) {
  if (!item.totalAulas)
    return {
      tom: 'neutro',
      icone: 'hourglass',
      rotulo: 'Ainda não gerado',
      dica: 'Ajuste as atribuições e a disponibilidade, depois gere a grade.',
    }
  if (item.valida === null)
    return {
      tom: 'neutro',
      icone: 'question-circle',
      rotulo: 'Não avaliado',
      dica: 'Abra o horário para avaliá-lo com os dados atuais.',
    }
  if (item.valida)
    return {
      tom: 'ok',
      icone: 'check-circle-fill',
      rotulo: 'Válido',
      dica: 'Nenhuma restrição rígida violada.',
    }
  return {
    tom: 'erro',
    icone: 'x-circle-fill',
    rotulo: `${item.custoRigido} violação(ões) rígida(s)`,
    dica: 'Há restrições rígidas violadas: veja no horário ou no editor.',
  }
}

// Parte das aulas da semana que já está na grade.
function progresso(item) {
  const previstas = item.aulasPrevistas ?? 0
  if (!previstas) return item.totalAulas ? 100 : 0
  return Math.min(100, Math.round((item.totalAulas / previstas) * 100))
}

// O próximo passo natural do horário: gerar, editar ou só ver.
function acaoPrincipal(item) {
  if (item.publicada)
    return { rotulo: 'Ver horário', para: { name: 'versao', params: { id: item.id } } }
  if (!item.totalAulas)
    return podeEditar(item)
      ? { rotulo: 'Gerar grade', para: { name: 'geracao', query: { horario: item.id } } }
      : { rotulo: 'Ver horário', para: { name: 'versao', params: { id: item.id } } }
  return {
    rotulo: podeEditar(item) ? 'Editar grade' : 'Ver grade',
    para: { name: 'editor-versao', params: { id: item.id } },
  }
}

// ---------- Seções: quem edita cada horário ----------
// "Que eu edito" sempre aparece (com aviso quando vazia); as outras, só se tiverem
// algum horário. Transferir ou assumir a edição muda o horário de seção sozinho.
const grupos = computed(() => {
  const meus = versoes.value.filter((v) => auth.ehEditorDe(v))
  const deOutros = versoes.value.filter((v) => v.editor && !auth.ehEditorDe(v))
  const semEditor = versoes.value.filter((v) => !v.editor)
  return [
    {
      chave: 'meus',
      titulo: 'Horários que eu edito',
      icone: 'pencil-square',
      descricao: 'Você gera, edita, publica e exclui.',
      vazio: 'Você não edita nenhum horário. Crie um novo ou duplique um dos outros.',
      itens: meus,
    },
    {
      chave: 'outros',
      titulo: 'Editados por outros gestores',
      icone: 'people',
      descricao: auth.ehPresidente
        ? 'Como presidente, você altera e muda o editor.'
        : 'Você visualiza e pode duplicar.',
      itens: deOutros,
    },
    {
      chave: 'sem',
      titulo: 'Sem editor',
      icone: 'unlock',
      descricao: 'Qualquer gestor pode assumir a edição.',
      itens: semEditor,
    },
  ].filter((g) => g.chave === 'meus' || g.itens.length)
})

// Troca o horário na lista pelo resumo atualizado (transferir ou assumir a edição).
function substituir(atualizado) {
  versoes.value = versoes.value.map((v) => (v.id === atualizado.id ? atualizado : v))
  sucesso.value = auth.ehEditorDe(atualizado)
    ? `Você agora é o editor de ${atualizado.nome}.`
    : `A edição de ${atualizado.nome} passou para ${atualizado.editor?.nome}.`
}

async function carregar() {
  versoes.value = []
  if (!periodo.value) return
  carregando.value = true
  try {
    versoes.value = await http.get(base.value)
  } catch (e) {
    erro.value = mensagemDeErro(e)
  } finally {
    carregando.value = false
  }
}

watch(() => periodo.value?.id, carregar, { immediate: true })

// ---------- Novo horário (ou cópia de um existente) ----------
function abrirNovo(origem = null) {
  const copia = origem?.id ? origem : null
  Object.assign(novo, {
    visivel: true,
    nome: copia ? `${copia.nome} (cópia)`.slice(0, 80) : '',
    copiarDe: copia?.id ?? null,
    erro: '',
    enviando: false,
  })
}

async function criar() {
  novo.enviando = true
  novo.erro = ''
  try {
    const corpo = { nome: novo.nome }
    if (novo.copiarDe) corpo.copiarDe = novo.copiarDe
    const criado = await http.post(base.value, corpo)
    versoes.value = [criado, ...versoes.value]
    novo.visivel = false
    sucesso.value = `Horário ${criado.nome} criado com ${criado.totalAtribuicoes} atribuições.`
  } catch (e) {
    novo.erro = mensagemDeErro(e)
  } finally {
    novo.enviando = false
  }
}

// ---------- Publicação (F5-01) ----------
function pedirPublicacao(item) {
  Object.assign(publicacao, { visivel: true, item, aviso: '', forcar: false, enviando: false })
}

async function publicar() {
  const { item, forcar } = publicacao
  publicacao.enviando = true
  erro.value = ''
  try {
    const atualizada = await http.post(`${base.value}/${item.id}/publicar`, { forcar })
    versoes.value = versoes.value.map((v) =>
      v.id === atualizada.id ? atualizada : { ...v, publicada: false }
    )
    publicacao.visivel = false
    sucesso.value = `Publicado: ${atualizada.nome}. A consulta pública já mostra este horário.`
  } catch (e) {
    if (e.status === 409 && e.detalhes?.exigeConfirmacao) {
      publicacao.aviso = e.message
      publicacao.forcar = true
    } else {
      publicacao.visivel = false
      erro.value = mensagemDeErro(e)
    }
  } finally {
    publicacao.enviando = false
  }
}

async function despublicar(item) {
  erro.value = ''
  try {
    const atualizada = await http.post(`${base.value}/${item.id}/despublicar`)
    versoes.value = versoes.value.map((v) => (v.id === atualizada.id ? atualizada : v))
    sucesso.value = `${item.nome} deixou de estar publicado. A consulta pública não mostra mais o período.`
  } catch (e) {
    erro.value = mensagemDeErro(e)
  }
}

// ---------- Renomear e excluir ----------
function abrirRenomear(item) {
  Object.assign(renomear, { visivel: true, item, nome: item.nome, erro: '' })
}

async function salvarNome() {
  renomear.erro = ''
  try {
    const atualizada = await http.put(`${base.value}/${renomear.item.id}`, { nome: renomear.nome })
    versoes.value = versoes.value.map((v) => (v.id === atualizada.id ? atualizada : v))
    renomear.visivel = false
  } catch (e) {
    renomear.erro = mensagemDeErro(e)
  }
}

async function excluir() {
  const { item } = exclusao.value
  erro.value = ''
  try {
    await http.delete(`${base.value}/${item.id}`)
    versoes.value = versoes.value.filter((v) => v.id !== item.id)
    sucesso.value = `Excluído: ${item.nome}.`
  } catch (e) {
    erro.value = mensagemDeErro(e)
  }
}
</script>

<style scoped>
.publicado-agora {
  padding: 0.6rem 0.9rem;
  border: 1px solid var(--gf-verde-borda);
  border-radius: var(--gf-raio);
  background: var(--gf-verde-suave);
  color: var(--gf-verde-escuro);
}
.vazio {
  padding: 1rem;
  border: 1px dashed var(--gf-borda-grade);
  border-radius: var(--gf-raio);
  background: var(--gf-superficie);
}

.cartoes {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 20rem), 1fr));
  gap: 1rem;
}
.cartao {
  --tom: var(--gf-borda-grade);
  --tom-suave: var(--bs-tertiary-bg);
  --tom-texto: var(--gf-texto-suave);
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  min-width: 0;
  padding: 0.9rem 1rem;
  border: 1px solid var(--gf-borda);
  border-top: 4px solid var(--tom);
  border-radius: var(--gf-raio);
  background: var(--gf-superficie);
  box-shadow: var(--gf-sombra);
  transition:
    box-shadow 0.15s,
    transform 0.15s;
}
.cartao:hover {
  box-shadow: var(--gf-sombra-forte);
  transform: translateY(-1px);
}
.cartao-publicado {
  outline: 2px solid var(--gf-verde-borda);
}
.tom-ok {
  --tom: var(--gf-verde-vivo);
  --tom-suave: var(--gf-verde-suave);
  --tom-texto: var(--gf-verde-escuro);
}
.tom-erro {
  --tom: var(--bs-danger);
  --tom-suave: var(--bs-danger-bg-subtle);
  --tom-texto: var(--bs-danger-text-emphasis);
}
.min-w-0 {
  min-width: 0;
}
.nome {
  font-weight: 700;
  font-size: 1.05rem;
  color: var(--gf-texto);
  text-decoration: none;
  max-width: 100%;
}
.nome:hover {
  color: var(--gf-verde);
  text-decoration: underline;
}
:deep(.mais) {
  padding: 0 0.25rem;
  line-height: 1;
}
.situacao {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.2rem 0.6rem;
  border-radius: 999px;
  background: var(--tom-suave);
  color: var(--tom-texto);
  font-size: 0.85rem;
  font-weight: 600;
}
.numeros {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 0.5rem;
  margin: 0;
}
.numeros dt {
  font-size: 0.75rem;
  font-weight: 500;
  color: var(--gf-texto-suave);
}
.numeros dd {
  margin: 0;
  font-size: 1.15rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.numeros .de {
  font-size: 0.8rem;
  font-weight: 500;
  color: var(--gf-texto-suave);
}
.progresso {
  height: 0.4rem;
  border-radius: 999px;
  background: var(--bs-tertiary-bg);
  overflow: hidden;
}
.progresso-barra {
  height: 100%;
  border-radius: inherit;
  background: var(--tom);
}
.tom-neutro .progresso-barra {
  background: var(--gf-verde);
}
.etiqueta {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.1rem 0.5rem;
  border: 1px solid var(--gf-borda);
  border-radius: 999px;
  font-size: 0.75rem;
  color: var(--gf-texto-suave);
}
.etiqueta-aviso {
  border-color: var(--bs-warning-border-subtle);
  background: var(--bs-warning-bg-subtle);
  color: var(--bs-warning-text-emphasis);
}
.cartao footer {
  border-top: 1px solid var(--gf-borda);
}
@media (prefers-reduced-motion: reduce) {
  .cartao,
  .cartao:hover {
    transition: none;
    transform: none;
  }
}
</style>
