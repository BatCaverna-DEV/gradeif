<!--
  Diários de um horário: professor, aulas, bloco e grupo de cada disciplina
  de cada turma, só neste horário. A oferta do período e os outros horários não mudam.
-->
<template>
  <div>
    <header class="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-3">
      <div>
        <RouterLink :to="{ name: 'versoes' }" class="small">← Horários</RouterLink>
        <h1 class="h3 mb-0">Diários · {{ versao?.nome ?? '' }}</h1>
        <p class="text-body-secondary mb-0">
          Valem só para este horário. A oferta do período e os outros horários não mudam.
        </p>
      </div>
      <div v-if="versao" class="d-flex flex-wrap gap-2">
        <RouterLink
          :to="{ name: 'disponibilidade', query: { horario: id } }"
          class="btn btn-sm btn-outline-secondary"
          >Disponibilidade</RouterLink
        >
        <RouterLink
          v-if="versao.totalAulas"
          :to="{ name: 'versao', params: { id } }"
          class="btn btn-sm btn-outline-secondary"
          >Ver grade</RouterLink
        >
        <BButton
          v-if="editavel"
          size="sm"
          variant="outline-primary"
          :disabled="sincronia.carregando"
          @click="abrirSincronia"
          >Sincronizar com a oferta</BButton
        >
        <RouterLink
          v-if="editavel"
          :to="{ name: 'geracao', query: { horario: id } }"
          class="btn btn-sm btn-primary"
          >Gerar este horário</RouterLink
        >
      </div>
    </header>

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
    <BAlert :model-value="!!versao?.publicada" variant="info">
      Este horário está publicado e não pode ser alterado. Duplique-o na tela de horários para fazer
      outra proposta.
    </BAlert>
    <EditorDoHorario
      v-if="versao && !versao.publicada"
      :versao="versao"
      @atualizado="(v) => (versao = v)"
    />
    <BAlert
      :model-value="!!versao?.totalAulas && !versao?.publicada"
      variant="secondary"
      class="small"
    >
      O horário já tem aulas na grade. Mudar um diário não move as aulas: as que ficarem a mais, a
      menos ou em conflito aparecem como violações e podem ser ajustadas no editor ou numa nova
      geração.
    </BAlert>

    <BCard no-body class="mb-3">
      <div
        v-if="editavel && selecionadas.length"
        class="barra-selecao d-flex flex-wrap align-items-center gap-2 px-3 py-2 border-bottom"
      >
        <strong class="small">{{ selecionadas.length }} selecionado(s)</strong>
        <BButton size="sm" variant="link" class="p-0" @click="selecionadas = []"
          >Limpar seleção</BButton
        >
        <BButton size="sm" variant="danger" class="ms-auto" @click="pedirExclusaoEmLote"
          >Tirar do horário</BButton
        >
      </div>
      <div class="p-2">
        <TabelaDados
          v-model:selecionados="selecionadas"
          selecionavel
          :itens="diarios"
          :campos="COLUNAS"
          :campos-busca="BUSCA"
          :carregando="carregando"
          placeholder="Buscar por turma, disciplina ou professor"
          texto-vazio="Este horário não tem diários. Adicione da oferta abaixo."
          :somente-leitura="!editavel"
          @editar="abrirEdicao"
          @excluir="pedirExclusao"
        >
          <template #cell(disciplina)="{ item }">
            {{ item.sigla }}
            <span class="small text-body-secondary d-block">{{ item.disciplina }}</span>
          </template>
          <template #cell(professoresDetalhe)="{ item }">
            {{ item.professoresDetalhe.map((p) => p.nome).join(', ') }}
          </template>
          <template #cell(oferta)="{ item }">
            <BBadge v-if="!item.naOferta" variant="info">só neste horário</BBadge>
            <BBadge
              v-else-if="!item.diferencas.length"
              variant="light"
              class="border text-body-secondary"
              >igual à oferta</BBadge
            >
            <BBadge v-else variant="warning" :title="descreverDiferencas(item)"
              >difere: {{ item.diferencas.map((d) => ROTULOS_DIFERENCA[d]).join(', ') }}</BBadge
            >
          </template>
          <template #cell(aulasAlocadas)="{ item }">
            <span :class="{ 'text-danger fw-semibold': item.aulasAlocadas > item.aulasSemanais }">
              {{ item.aulasAlocadas }} / {{ item.aulasSemanais }}
            </span>
          </template>
        </TabelaDados>
      </div>
    </BCard>

    <BCard
      v-if="fora.length"
      header-tag="h2"
      header-class="h6 mb-0"
      header="Da oferta, fora deste horário"
    >
      <p class="small text-body-secondary">
        Diários que foram tirados deste horário ou que entraram na oferta depois que ele foi criado.
      </p>
      <BFormCheckboxGroup v-model="escolhidas" stacked :disabled="!editavel">
        <BFormCheckbox v-for="a in fora" :key="a.id" :value="a.id">
          <strong>{{ a.turma }} · {{ a.sigla }}</strong> — {{ a.disciplina }},
          {{ a.aulasSemanais }} aula(s), {{ a.professoresDetalhe.map((p) => p.nome).join(', ') }}
        </BFormCheckbox>
      </BFormCheckboxGroup>
      <BButton
        class="mt-2"
        size="sm"
        variant="primary"
        :disabled="!escolhidas.length || ocupado || !editavel"
        @click="adicionar"
        >Adicionar ao horário</BButton
      >
    </BCard>

    <BModal
      v-model="edicao.visivel"
      :title="edicao.titulo"
      ok-title="Salvar"
      cancel-title="Cancelar"
      :ok-disabled="edicao.salvando"
      @ok.prevent="salvar"
    >
      <BAlert :model-value="!!edicao.erro" variant="danger" class="small">{{ edicao.erro }}</BAlert>
      <FormularioRegistro
        v-model="edicao.dados"
        :campos="FORMULARIO"
        :opcoes="opcoes"
        :erros="edicao.errosCampos"
        @enviar="salvar"
      />
      <div v-if="edicao.item?.naOferta" class="small border-top pt-2 mt-2">
        <span class="text-body-secondary">Na oferta:</span>
        {{ edicao.item.naOferta.professoresDetalhe.map((p) => p.nome).join(', ') }} ·
        {{ edicao.item.naOferta.aulasSemanais }} aula(s), bloco de
        {{ edicao.item.naOferta.tamanhoBloco }}
        <BButton
          v-if="edicao.item.diferencas.length"
          size="sm"
          variant="link"
          class="p-0 ms-2 align-baseline"
          :disabled="edicao.salvando"
          @click="restaurar"
          >Voltar ao que está na oferta</BButton
        >
      </div>
    </BModal>

    <BModal
      v-model="exclusao.visivel"
      title="Tirar do horário"
      ok-title="Tirar"
      ok-variant="danger"
      cancel-title="Cancelar"
      @ok="excluir"
    >
      <p>
        Tirar <strong>{{ exclusao.item?.turma }} · {{ exclusao.item?.sigla }}</strong> deste
        horário?
      </p>
      <p v-if="exclusao.item?.aulasAlocadas" class="text-danger small">
        As {{ exclusao.item.aulasAlocadas }} aula(s) dela na grade deste horário também saem.
      </p>
      <p class="small text-body-secondary mb-0">
        A oferta não muda: dá para trazer a disciplina de volta na lista "Da oferta, fora deste
        horário".
      </p>
    </BModal>

    <BModal
      v-model="lote.visivel"
      title="Tirar do horário"
      :ok-title="`Tirar ${lote.itens.length}`"
      ok-variant="danger"
      cancel-title="Cancelar"
      :ok-disabled="lote.salvando"
      @ok.prevent="excluirEmLote"
    >
      <BAlert :model-value="!!lote.erro" variant="danger" class="small">{{ lote.erro }}</BAlert>
      <p>
        Tirar <strong>{{ lote.itens.length }} diário(s)</strong> deste horário?
      </p>
      <ul class="lista-lote small mb-2">
        <li v-for="a in lote.itens" :key="a.id">
          <strong>{{ a.turma }} · {{ a.sigla }}</strong> — {{ a.disciplina }}
          <span v-if="a.aulasAlocadas" class="text-danger">({{ a.aulasAlocadas }} aula(s))</span>
        </li>
      </ul>
      <p v-if="lote.aulas" class="text-danger small">
        As {{ lote.aulas }} aula(s) delas na grade deste horário também saem.
      </p>
      <p class="small text-body-secondary mb-0">
        A oferta não muda: dá para trazer de volta na lista "Da oferta, fora deste horário".
      </p>
    </BModal>

    <BModal
      v-model="sincronia.visivel"
      title="Sincronizar com a oferta"
      size="lg"
      ok-title="Sincronizar"
      cancel-title="Cancelar"
      :ok-disabled="sincronia.salvando || !sincronia.previa || !temAlgoASincronizar"
      @ok.prevent="sincronizar"
    >
      <BAlert :model-value="!!sincronia.erro" variant="danger" class="small">{{
        sincronia.erro
      }}</BAlert>
      <p class="small">
        O horário assume os dados da oferta do período, mesmo que isso mexa na grade. A oferta e os
        outros horários não mudam.
      </p>
      <template v-if="sincronia.previa">
        <BFormCheckbox v-model="sincronia.diarios" class="fw-semibold">
          Diários: {{ resumoDiarios }}
        </BFormCheckbox>
        <div v-if="sincronia.diarios" class="ms-4 small mb-3">
          <details v-if="sincronia.previa.diarios.alterar.length" class="mb-1">
            <summary>
              {{ sincronia.previa.diarios.alterar.length }} recebem os dados da oferta
            </summary>
            <ul class="mb-0">
              <li v-for="a in sincronia.previa.diarios.alterar" :key="a.id">
                {{ a.turma }} · {{ a.sigla
                }}<template v-if="a.novaSigla !== a.sigla"> → {{ a.novaSigla }}</template
                >:
                {{ a.diferencas.join(', ') || 'só o vínculo com o Batcaverna' }}
                <span v-if="a.aulasSaem" class="text-danger">
                  ({{ a.aulasSaem }} aula(s) a mais saem da grade)</span
                >
              </li>
            </ul>
          </details>
          <details v-if="sincronia.previa.diarios.entrar.length" class="mb-1">
            <summary>
              {{ sincronia.previa.diarios.entrar.length }} entram no horário, ainda sem aulas
            </summary>
            <ul class="mb-0">
              <li v-for="a in sincronia.previa.diarios.entrar" :key="a.ofertaId">
                {{ a.turma }} · {{ a.sigla }}
              </li>
            </ul>
          </details>
          <details v-if="sincronia.previa.diarios.sair.length" class="mb-1">
            <summary class="text-danger">
              {{ sincronia.previa.diarios.sair.length }} saem do horário (não estão na oferta)
            </summary>
            <ul class="mb-0">
              <li v-for="a in sincronia.previa.diarios.sair" :key="a.id">
                {{ a.turma }} · {{ a.sigla
                }}<template v-if="a.aulas"> — {{ a.aulas }} aula(s) saem junto</template>
              </li>
            </ul>
          </details>
          <div v-if="sincronia.previa.totais.aulasSaem || sincronia.previa.totais.aulasRevisar">
            Na grade: {{ sincronia.previa.totais.aulasSaem }} aula(s) saem e
            {{ sincronia.previa.totais.aulasRevisar }} ficam marcadas para revisar.
          </div>
        </div>
        <BFormCheckbox v-model="sincronia.disponibilidade" class="fw-semibold">
          Disponibilidade: {{ resumoDisponibilidade }}
        </BFormCheckbox>
        <p v-if="sincronia.disponibilidade" class="ms-4 small mb-0 text-body-secondary">
          A disponibilidade do horário é trocada pela da oferta. As aulas não mudam de lugar; as que
          caírem em tempo indisponível aparecem como violações.
        </p>
      </template>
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
  BFormCheckbox,
  BFormCheckboxGroup,
  BModal,
} from 'bootstrap-vue-next'
import { http, mensagemDeErro } from '@/api/http'
import { useAuthStore } from '@/stores/auth'
import { usePeriodoStore } from '@/stores/periodo'
import EditorDoHorario from '@/components/EditorDoHorario.vue'
import TabelaDados from '@/components/TabelaDados.vue'
import FormularioRegistro from '@/components/FormularioRegistro.vue'
import { ENTIDADES } from '@/dados/entidades'

const props = defineProps({ id: { type: Number, required: true } })

const DEF = ENTIDADES.find((e) => e.chave === 'diarios')
const FORMULARIO = DEF.formulario
const BUSCA = DEF.busca
const COLUNAS = [
  ...DEF.colunas,
  { key: 'oferta', label: 'Comparado à oferta' },
  { key: 'aulasAlocadas', label: 'Na grade / previstas' },
]
const ROTULOS_DIFERENCA = {
  disciplina: 'disciplina',
  ambiente: 'ambiente',
  aulas: 'aulas',
  bloco: 'bloco',
  grupo: 'grupo',
  professores: 'professores',
}

const periodoStore = usePeriodoStore()
const base = computed(() => `/periodos/${periodoStore.ativoId}/versoes/${props.id}`)

const versao = ref(null)
const auth = useAuthStore()
// Só o editor altera os diários; os outros gestores consultam.
const editavel = computed(
  () => !!versao.value && !versao.value.publicada && auth.podeEditar(versao.value)
)
const diarios = ref([])
const fora = ref([])
const professores = ref([])
const escolhidas = ref([])
const carregando = ref(false)
const ocupado = ref(false)
const erro = ref('')
const sucesso = ref('')

const opcoes = computed(() => ({
  professores: professores.value.map((p) => ({
    value: p.id,
    text: `${p.nome}${p.siape ? ` (${p.siape})` : ''}${p.ativo ? '' : ' — inativo'}`,
  })),
}))

async function carregar() {
  if (!periodoStore.ativoId) return
  carregando.value = true
  erro.value = ''
  try {
    const periodo = `/periodos/${periodoStore.ativoId}`
    const [v, lista, profs] = await Promise.all([
      http.get(base.value),
      http.get(`${base.value}/diarios`),
      http.get(`${periodo}/dados/professores`),
    ])
    versao.value = v
    diarios.value = lista.diarios
    fora.value = lista.foraDoHorario
    professores.value = profs
    escolhidas.value = []
  } catch (e) {
    erro.value = mensagemDeErro(e)
  } finally {
    carregando.value = false
  }
}

watch(() => [props.id, periodoStore.ativoId], carregar, { immediate: true })

function descreverDiferencas(item) {
  const o = item.naOferta
  return `Na oferta: ${o.professoresDetalhe.map((p) => p.nome).join(', ')}, ${o.aulasSemanais} aula(s), bloco de ${o.tamanhoBloco}${o.grupoParalelo ? `, grupo ${o.grupoParalelo}` : ''}`
}

// ---------- Edição ----------
const edicao = reactive({
  visivel: false,
  item: null,
  titulo: '',
  dados: {},
  erro: '',
  errosCampos: {},
  salvando: false,
})

function abrirEdicao(item) {
  sucesso.value = ''
  const dados = {}
  for (const c of FORMULARIO) {
    const v = item[c.campo]
    dados[c.campo] = Array.isArray(v) ? [...v] : (v ?? '')
  }
  Object.assign(edicao, {
    visivel: true,
    item,
    titulo: `${item.turma} · ${item.sigla} neste horário`,
    dados,
    erro: '',
    errosCampos: {},
    salvando: false,
  })
}

function aplicar(registro) {
  diarios.value = diarios.value.map((a) => (a.id === registro.id ? { ...a, ...registro } : a))
}

async function salvar() {
  edicao.salvando = true
  edicao.erro = ''
  edicao.errosCampos = {}
  const corpo = { ...edicao.dados }
  for (const c of FORMULARIO)
    if (c.tipo === 'numero') corpo[c.campo] = corpo[c.campo] === '' ? null : Number(corpo[c.campo])
  try {
    const r = await http.put(`${base.value}/diarios/${edicao.item.id}`, corpo)
    edicao.visivel = false
    sucesso.value = r.alterados.length
      ? `${edicao.item.turma} · ${edicao.item.sigla} atualizado neste horário.` +
        (r.aulasMarcadas ? ` ${r.aulasMarcadas} aula(s) da grade foram marcadas para revisão.` : '')
      : 'Nada foi alterado.'
    await carregar()
  } catch (e) {
    if (Array.isArray(e.detalhes) && e.detalhes.length) {
      edicao.errosCampos = Object.fromEntries(e.detalhes.map((d) => [d.campo, d.mensagem]))
      edicao.erro = 'Corrija os campos destacados.'
    } else edicao.erro = mensagemDeErro(e)
  } finally {
    edicao.salvando = false
  }
}

async function restaurar() {
  edicao.salvando = true
  edicao.erro = ''
  try {
    const r = await http.post(`${base.value}/diarios/${edicao.item.id}/restaurar`)
    aplicar(r.registro)
    edicao.visivel = false
    sucesso.value = `${edicao.item.turma} · ${edicao.item.sigla} voltou a ficar igual à oferta.`
    await carregar()
  } catch (e) {
    edicao.erro = mensagemDeErro(e)
  } finally {
    edicao.salvando = false
  }
}

// ---------- Tirar e adicionar ----------
const exclusao = reactive({ visivel: false, item: null })

function pedirExclusao(item) {
  sucesso.value = ''
  Object.assign(exclusao, { visivel: true, item })
}

async function excluir() {
  const { item } = exclusao
  erro.value = ''
  try {
    const r = await http.delete(`${base.value}/diarios/${item.id}`)
    sucesso.value =
      `${item.turma} · ${item.sigla} saiu deste horário` +
      (r.aulasRemovidas ? `, com ${r.aulasRemovidas} aula(s) da grade.` : '.')
    await carregar()
  } catch (e) {
    erro.value = mensagemDeErro(e)
  }
}

// Várias de uma vez: tudo ou nada (se uma falhar, nenhuma sai).
const selecionadas = ref([])
const lote = reactive({ visivel: false, itens: [], aulas: 0, erro: '', salvando: false })

function pedirExclusaoEmLote() {
  sucesso.value = ''
  const marcadas = new Set(selecionadas.value)
  const itens = diarios.value.filter((a) => marcadas.has(a.id))
  if (!itens.length) return
  Object.assign(lote, {
    visivel: true,
    itens,
    aulas: itens.reduce((s, a) => s + (a.aulasAlocadas || 0), 0),
    erro: '',
    salvando: false,
  })
}

async function excluirEmLote() {
  lote.salvando = true
  lote.erro = ''
  try {
    const r = await http.post(`${base.value}/diarios/excluir`, {
      ids: lote.itens.map((a) => a.id),
    })
    lote.visivel = false
    selecionadas.value = []
    sucesso.value =
      `${r.excluidas} diário(s) saíram deste horário` +
      (r.aulasRemovidas ? `, com ${r.aulasRemovidas} aula(s) da grade.` : '.')
    await carregar()
  } catch (e) {
    lote.erro = mensagemDeErro(e)
  } finally {
    lote.salvando = false
  }
}

// ---------- Sincronizar com a oferta ----------
const sincronia = reactive({
  visivel: false,
  carregando: false,
  salvando: false,
  previa: null,
  erro: '',
  diarios: true,
  disponibilidade: true,
})

const resumoDiarios = computed(() => {
  const d = sincronia.previa?.diarios
  if (!d) return ''
  const total = d.alterar.length + d.entrar.length + d.sair.length
  return total ? `${total} mudança(s)` : 'já estão iguais à oferta'
})
const resumoDisponibilidade = computed(() => {
  const d = sincronia.previa?.disponibilidade
  if (!d) return ''
  return d.entram || d.saem
    ? `${d.entram} marcação(ões) entram e ${d.saem} saem`
    : 'já está igual à oferta'
})
const temAlgoASincronizar = computed(() => sincronia.diarios || sincronia.disponibilidade)

async function abrirSincronia() {
  sucesso.value = ''
  erro.value = ''
  sincronia.carregando = true
  try {
    const previa = await http.post(`${base.value}/diarios/sincronizacao/previa`)
    Object.assign(sincronia, {
      visivel: true,
      previa,
      erro: '',
      salvando: false,
      diarios: true,
      disponibilidade: true,
    })
  } catch (e) {
    erro.value = mensagemDeErro(e)
  } finally {
    sincronia.carregando = false
  }
}

async function sincronizar() {
  sincronia.salvando = true
  sincronia.erro = ''
  try {
    const r = await http.post(`${base.value}/diarios/sincronizacao`, {
      diarios: sincronia.diarios,
      disponibilidade: sincronia.disponibilidade,
    })
    const partes = []
    if (r.diarios) {
      const d = r.diarios
      partes.push(
        `diários: ${d.alterados} ajustado(s), ${d.adicionados} adicionado(s), ${d.removidos} removido(s)`
      )
      if (d.aulasRemovidas || d.aulasMarcadas) {
        partes.push(
          `na grade, ${d.aulasRemovidas} aula(s) saíram e ${d.aulasMarcadas} ficaram para revisar`
        )
      }
    }
    if (r.disponibilidade) {
      partes.push(`disponibilidade: ${r.disponibilidade.total} marcação(ões), como na oferta`)
    }
    sucesso.value = `Horário sincronizado com a oferta — ${partes.join('; ')}.`
    sincronia.visivel = false
    await carregar()
  } catch (e) {
    sincronia.erro = mensagemDeErro(e)
  } finally {
    sincronia.salvando = false
  }
}

async function adicionar() {
  ocupado.value = true
  erro.value = ''
  try {
    const n = escolhidas.value.length
    await http.post(`${base.value}/diarios/adicionar`, { ids: escolhidas.value })
    sucesso.value = `${n} diário(s) da oferta adicionado(s) ao horário.`
    await carregar()
  } catch (e) {
    erro.value = mensagemDeErro(e)
  } finally {
    ocupado.value = false
  }
}
</script>

<style scoped>
.barra-selecao {
  background: var(--bs-danger-bg-subtle);
  position: sticky;
  top: 0;
  z-index: 2;
}
.lista-lote {
  max-height: 14rem;
  overflow-y: auto;
  padding-left: 1.1rem;
}
</style>
