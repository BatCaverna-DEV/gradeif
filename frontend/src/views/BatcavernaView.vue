<template>
  <div>
    <header class="mb-3">
      <h1 class="h3 mb-0">Sincronização com o Batcaverna</h1>
      <p class="text-body-secondary mb-0">
        Primeiro os professores; depois, de qual calendário vem a oferta deste período e a qual
        turma do GradeIF corresponde cada turma de lá. Só os diários de turmas vinculadas entram na
        <RouterLink :to="{ name: 'importacao' }">sincronização das atribuições</RouterLink>; turmas,
        turnos e salas continuam sendo do GradeIF.
      </p>
    </header>

    <BAlert v-if="!periodo" :model-value="true" variant="warning"
      >Selecione um período letivo.</BAlert
    >
    <BAlert v-else-if="situacao && !situacao.configurada" :model-value="true" variant="warning">
      A sincronização não está configurada no servidor (BATCAVERNA_URL e BATCAVERNA_TOKEN).
    </BAlert>

    <template v-else-if="periodo">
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

      <SincroniaProfessores :periodo-id="periodo.id" />

      <BCard class="mb-3" title="2. Calendário">
        <div class="d-flex flex-wrap gap-2 align-items-end">
          <div class="flex-grow-1" style="max-width: 32rem">
            <label for="calendario" class="form-label small">
              Calendário do Batcaverna para {{ periodo.nome }}
            </label>
            <BFormSelect
              id="calendario"
              v-model="calendarioId"
              :options="opcoesCalendario"
              :disabled="!!ocupado"
            />
          </div>
          <BButton
            variant="primary"
            :disabled="
              !calendarioId || calendarioId === situacao?.calendario?.externoId || !!ocupado
            "
            @click="vincularCalendario"
          >
            <BSpinner v-if="ocupado === 'calendario'" small class="me-2" />
            Vincular
          </BButton>
        </div>
        <div v-if="situacao?.calendario" class="form-text">
          Vinculado: {{ situacao.calendario.rotulo }}.
          <template v-if="situacao.calendario.sincronizadoEm">
            Última sincronização: {{ dataHora(situacao.calendario.sincronizadoEm) }}.
          </template>
          Trocar o calendário desfaz os vínculos de turma.
        </div>
      </BCard>

      <BCard v-if="situacao?.calendario" no-body>
        <BCardHeader class="d-flex flex-wrap gap-2 align-items-center">
          <strong>3. Turmas</strong>
          <span class="small text-body-secondary">
            {{ contagem.vinculadas }} vinculada(s), {{ contagem.ignoradas }} ignorada(s),
            {{ contagem.pendentes }} sem decisão
          </span>
          <div class="ms-auto d-flex flex-wrap gap-2">
            <BFormCheckbox v-model="mostrarInativas" switch>Mostrar inativas</BFormCheckbox>
            <BButton
              size="sm"
              variant="outline-secondary"
              :disabled="!sugeridas || !!ocupado"
              @click="aceitarSugestoes"
            >
              Aceitar {{ sugeridas }} sugestão(ões)
            </BButton>
            <BButton
              size="sm"
              variant="primary"
              :disabled="!alteradas.length || !!ocupado"
              @click="salvarTurmas"
            >
              <BSpinner v-if="ocupado === 'turmas'" small class="me-2" />
              Salvar {{ alteradas.length || '' }}
            </BButton>
          </div>
        </BCardHeader>

        <div v-if="ocupado === 'carregar'" class="p-3 text-center">
          <BSpinner small class="me-2" /> Lendo as turmas do Batcaverna…
        </div>
        <BTable
          v-else
          :items="visiveis"
          :fields="campos"
          small
          responsive
          hover
          class="mb-0 align-middle"
          primary-key="externoId"
        >
          <template #cell(turma)="{ item }">
            <div class="fw-semibold text-break">{{ item.codigo }}</div>
            <div class="small text-body-secondary">
              {{ [item.descricao, item.curso].filter(Boolean).join(' · ') }}
            </div>
            <BBadge v-if="!item.ativa" variant="secondary">desativada</BBadge>
          </template>
          <template #cell(diarios)="{ item }">
            {{ item.diarios }}
            <span class="small text-body-secondary">({{ item.comProfessor }} com professor)</span>
          </template>
          <template #cell(escolha)="{ item }">
            <BFormSelect
              v-model="escolhas[item.externoId]"
              :options="opcoesTurma"
              size="sm"
              :aria-label="`Turma do GradeIF para ${item.codigo}`"
              :disabled="!!ocupado"
            />
            <div
              v-if="item.sugestao && escolhas[item.externoId] === ''"
              class="small text-info-emphasis"
            >
              Sugestão ({{ item.sugestao.motivo }}): {{ nomeTurma(item.sugestao.turmaId) }}
            </div>
            <div v-if="repetidas.has(escolhas[item.externoId])" class="small text-warning-emphasis">
              Esta turma do GradeIF recebe mais de uma turma do Batcaverna
            </div>
          </template>
        </BTable>
      </BCard>
    </template>
  </div>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue'
import {
  BAlert,
  BBadge,
  BButton,
  BCard,
  BCardHeader,
  BFormCheckbox,
  BFormSelect,
  BSpinner,
  BTable,
} from 'bootstrap-vue-next'
import { http, mensagemDeErro } from '@/api/http'
import { usePeriodoStore } from '@/stores/periodo'
import SincroniaProfessores from '@/components/SincroniaProfessores.vue'

const IGNORAR = 'ignorar'

const periodoStore = usePeriodoStore()
const periodo = computed(() => periodoStore.ativo)
const base = computed(() => `/periodos/${periodo.value?.id}/batcaverna`)

const situacao = ref(null)
const calendarios = ref([])
const calendarioId = ref(null)
const turmas = ref([])
const locais = ref([])
// Escolha por turma do Batcaverna: '' (sem decisão), IGNORAR ou o id da turma do GradeIF.
const escolhas = reactive({})
const mostrarInativas = ref(false)
const ocupado = ref('')
const erro = ref('')
const sucesso = ref('')

const dataHora = (iso) => new Date(iso).toLocaleString('pt-BR')

const opcoesCalendario = computed(() => [
  { value: null, text: 'Escolha…', disabled: true },
  ...calendarios.value.map((c) => ({
    value: c.id,
    text: `${c.descricao || `${c.ano}.${c.semestre}`}${c.ativo ? '' : ' (inativo)'}`,
  })),
])

const opcoesTurma = computed(() => [
  { value: '', text: 'Sem decisão (fica de fora)' },
  { value: IGNORAR, text: 'Ignorar (não é turma deste período)' },
  ...locais.value.map((t) => ({ value: t.id, text: `${t.codigo} · ${t.curso}` })),
])
const nomeTurma = (id) => locais.value.find((t) => t.id === id)?.codigo ?? '?'

const campos = [
  { key: 'turma', label: 'Turma no Batcaverna' },
  { key: 'diarios', label: 'Diários ativos' },
  { key: 'escolha', label: 'Turma no GradeIF', thStyle: { minWidth: '18rem' } },
]

const visiveis = computed(() =>
  turmas.value.filter((t) => t.ativa || mostrarInativas.value || t.vinculo)
)

const salva = (t) => (t.vinculo ? (t.vinculo.ignorado ? IGNORAR : t.vinculo.turmaId) : '')
const alteradas = computed(() => turmas.value.filter((t) => escolhas[t.externoId] !== salva(t)))
const sugeridas = computed(
  () => turmas.value.filter((t) => t.sugestao && escolhas[t.externoId] === '').length
)
const contagem = computed(() => {
  const valores = turmas.value.filter((t) => t.ativa).map((t) => escolhas[t.externoId])
  return {
    vinculadas: valores.filter((v) => typeof v === 'number').length,
    ignoradas: valores.filter((v) => v === IGNORAR).length,
    pendentes: valores.filter((v) => v === '').length,
  }
})
// Turma do GradeIF escolhida para mais de uma do Batcaverna (pode ser de propósito).
const repetidas = computed(() => {
  const vistas = new Map()
  for (const v of Object.values(escolhas)) {
    if (typeof v === 'number') vistas.set(v, (vistas.get(v) ?? 0) + 1)
  }
  return new Set([...vistas].filter(([, n]) => n > 1).map(([id]) => id))
})

function aplicarTurmas(r) {
  turmas.value = r.turmas
  locais.value = r.locais
  for (const k of Object.keys(escolhas)) delete escolhas[k]
  for (const t of r.turmas) escolhas[t.externoId] = salva(t)
}

async function carregar() {
  erro.value = ''
  situacao.value = null
  turmas.value = []
  try {
    situacao.value = await http.get(base.value)
    if (!situacao.value.configurada) return
    ocupado.value = 'carregar'
    calendarios.value = await http.get(`${base.value}/calendarios`)
    calendarioId.value = situacao.value.calendario?.externoId ?? null
    if (situacao.value.calendario) aplicarTurmas(await http.get(`${base.value}/turmas`))
  } catch (e) {
    erro.value = mensagemDeErro(e)
  } finally {
    ocupado.value = ''
  }
}

async function vincularCalendario() {
  ocupado.value = 'calendario'
  erro.value = ''
  try {
    situacao.value = await http.put(`${base.value}/calendario`, {
      externoId: calendarioId.value,
    })
    ocupado.value = 'carregar'
    aplicarTurmas(await http.get(`${base.value}/turmas`))
    sucesso.value = 'Calendário vinculado. Agora confirme as turmas.'
  } catch (e) {
    erro.value = mensagemDeErro(e)
  } finally {
    ocupado.value = ''
  }
}

function aceitarSugestoes() {
  for (const t of turmas.value) {
    if (t.sugestao && escolhas[t.externoId] === '') escolhas[t.externoId] = t.sugestao.turmaId
  }
}

async function salvarTurmas() {
  ocupado.value = 'turmas'
  erro.value = ''
  try {
    const itens = alteradas.value.map((t) => {
      const v = escolhas[t.externoId]
      return {
        externoId: t.externoId,
        turmaId: typeof v === 'number' ? v : null,
        ignorado: v === IGNORAR,
      }
    })
    aplicarTurmas(await http.put(`${base.value}/turmas`, { itens }))
    situacao.value = await http.get(base.value)
    sucesso.value = `${itens.length} vínculo(s) salvo(s).`
  } catch (e) {
    erro.value = mensagemDeErro(e)
  } finally {
    ocupado.value = ''
  }
}

watch(
  () => periodo.value?.id,
  (id) => {
    if (id) carregar()
  },
  { immediate: true }
)
</script>
