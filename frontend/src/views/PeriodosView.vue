<template>
  <div>
    <header class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-4">
      <div>
        <h1 class="h3 mb-0">Períodos letivos</h1>
        <p class="text-body-secondary mb-0">
          Os períodos vêm do Batcaverna, com professores, cursos, turmas e diários.
        </p>
      </div>
      <BButton variant="primary" @click="abrirImportacao">Importar período do Batcaverna</BButton>
    </header>

    <BAlert :model-value="!!erro" variant="danger">{{ erro }}</BAlert>

    <BCard no-body>
      <BTable
        :items="periodoStore.periodos"
        :fields="campos"
        :busy="periodoStore.carregando"
        show-empty
        empty-text="Nenhum período. Importe o período ativo do Batcaverna."
        responsive
        hover
        class="mb-0"
      >
        <template #cell(datas)="{ item }">
          {{ formatarData(item.inicio) }} a {{ formatarData(item.fim) }}
        </template>
        <template #cell(situacao)="{ item }">
          <BBadge :variant="corSituacao[item.situacao]">{{ item.situacao }}</BBadge>
        </template>
        <template #cell(origem)="{ item }">
          <span v-if="item.batcavernaId" class="small">
            Batcaverna<br />
            <span class="text-body-secondary">
              sincronizado em {{ formatarMomento(item.sincronizadoEm) }}
            </span>
          </span>
          <span v-else class="small text-body-secondary">Anterior à sincronização</span>
        </template>
        <template #cell(acoes)="{ item }">
          <div class="d-flex gap-2 justify-content-end">
            <BButton
              size="sm"
              variant="outline-primary"
              :to="{ name: 'grade-horaria', params: { id: item.id } }"
            >
              Turnos e tempos
            </BButton>
            <BButton
              v-if="item.batcavernaId"
              size="sm"
              variant="outline-success"
              @click="abrirSincronia(item)"
            >
              Sincronizar
            </BButton>
            <BButton size="sm" variant="outline-secondary" @click="abrirSituacao(item)">
              Situação
            </BButton>
            <BButton size="sm" variant="outline-danger" @click="pedirExclusao(item)">
              Excluir
            </BButton>
          </div>
        </template>
      </BTable>
    </BCard>

    <BModal
      v-model="importacaoVisivel"
      title="Importar período do Batcaverna"
      size="xl"
      scrollable
      ok-title="Importar"
      cancel-title="Cancelar"
      :ok-disabled="!previa?.podeImportar || importando"
      @ok.prevent="importar"
    >
      <BAlert :model-value="!!erroImportacao" variant="danger">{{ erroImportacao }}</BAlert>
      <p v-if="carregandoPrevia" class="text-body-secondary">
        <BSpinner small class="me-2" />Lendo o Batcaverna…
      </p>

      <template v-if="previa && !carregandoPrevia">
        <BFormGroup
          v-if="previa.calendariosAtivos?.length > 1"
          label="O Batcaverna tem mais de um calendário ativo. Qual importar?"
          label-for="importacao-calendario"
          class="mb-3"
        >
          <BFormSelect
            id="importacao-calendario"
            v-model="calendarioId"
            :options="opcoesCalendario"
            @update:model-value="carregarPrevia"
          />
        </BFormGroup>

        <template v-if="previa.calendario">
          <p class="mb-3">
            Calendário <strong>{{ previa.calendario.nome }}</strong
            >, que entra como o período <strong>{{ previa.calendario.descricao }}</strong> ({{
              formatarData(previa.calendario.inicio)
            }}
            a {{ formatarData(previa.calendario.fim) }}).
          </p>

          <BAlert :model-value="previa.bloqueios.length > 0" variant="danger">
            <strong>A importação não pode ser feita:</strong>
            <ul class="mb-0">
              <li v-for="b in previa.bloqueios" :key="b">{{ b }}</li>
            </ul>
          </BAlert>

          <BRow class="g-2 mb-3 text-center">
            <BCol v-for="t in totais" :key="t.rotulo" cols="6" md="3">
              <div class="border rounded p-2 h-100">
                <div class="h4 mb-0">{{ t.valor }}</div>
                <div class="small text-body-secondary">{{ t.rotulo }}</div>
              </div>
            </BCol>
          </BRow>

          <div v-if="previa.avisos.length" class="mb-3">
            <h2 class="h6">Avisos</h2>
            <BAlert
              v-for="a in previa.avisos"
              :key="a.mensagem"
              :model-value="true"
              variant="warning"
              class="py-2 small"
            >
              <details v-if="a.itens?.length">
                <summary>{{ a.mensagem }}</summary>
                <ul class="mb-0 mt-1">
                  <li v-for="i in a.itens" :key="i">{{ i }}</li>
                </ul>
              </details>
              <span v-else>{{ a.mensagem }}</span>
            </BAlert>
          </div>

          <h2 class="h6">Turmas</h2>
          <BTable :items="previa.turmas" :fields="camposTurmas" small responsive class="mb-0">
            <template #cell(turnos)="{ item }">
              <span v-if="item.turnos.length">{{ item.turnos.join(', ') }}</span>
              <BBadge v-else variant="warning">Turno a definir</BBadge>
            </template>
          </BTable>
          <p class="small text-body-secondary mt-3 mb-0">
            O período entra com os turnos e tempos de aula do campus, que podem ser ajustados em
            "Turnos e tempos". O código das turmas vem da descrição no Batcaverna e pode ser trocado
            em Dados.
          </p>
        </template>
      </template>
    </BModal>

    <BModal
      v-model="sincroniaVisivel"
      :title="`Sincronizar ${sincronia?.periodo?.descricao ?? ''} com o Batcaverna`"
      size="xl"
      scrollable
      ok-title="Sincronizar"
      cancel-title="Cancelar"
      :ok-disabled="!sincronia?.podeSincronizar || sincronizando || carregandoSincronia"
      @ok.prevent="sincronizar"
    >
      <BAlert :model-value="!!erroSincronia" variant="danger">{{ erroSincronia }}</BAlert>
      <p v-if="carregandoSincronia" class="text-body-secondary">
        <BSpinner small class="me-2" />Comparando com o Batcaverna…
      </p>

      <template v-if="sincronia && !carregandoSincronia">
        <BAlert :model-value="!!resultado" variant="success">
          Sincronização feita: {{ resultado?.aplicadas.length }} mudança(s) gravada(s)<span
            v-if="resultado?.ignoradas"
            >, {{ resultado.ignoradas }} opcional(is) deixada(s) de lado</span
          >. A lista abaixo mostra o que ainda difere.
        </BAlert>

        <BAlert :model-value="sincronia.bloqueios.length > 0" variant="danger">
          <strong>A sincronização não pode ser feita:</strong>
          <ul class="mb-0">
            <li v-for="b in sincronia.bloqueios" :key="b">{{ b }}</li>
          </ul>
        </BAlert>

        <p v-if="!sincronia.grupos.length" class="mb-3">
          O período está igual ao Batcaverna. Nada a mudar.
        </p>
        <p v-else class="small text-body-secondary">
          As mudanças sem caixa entram ao sincronizar. As com caixa só entram se marcadas. Os
          horários já criados não mudam: a diferença aparece neles no selo "difere".
        </p>

        <div v-for="g in sincronia.grupos" :key="g.grupo" class="mb-3">
          <h2 class="h6">{{ g.titulo }}</h2>
          <ul class="list-unstyled mb-0 small">
            <li v-for="m in g.mudancas" :key="m.chave" class="py-1 border-bottom">
              <BFormCheckbox v-if="m.opcional" v-model="escolhidas" :value="m.chave">
                {{ m.texto }}
              </BFormCheckbox>
              <span v-else>{{ m.texto }}</span>
            </li>
          </ul>
        </div>

        <div v-if="sincronia.avisos.length">
          <h2 class="h6">Avisos</h2>
          <BAlert
            v-for="a in sincronia.avisos"
            :key="a.mensagem"
            :model-value="true"
            variant="warning"
            class="py-2 small"
          >
            <details v-if="a.itens?.length">
              <summary>{{ a.mensagem }}</summary>
              <ul class="mb-0 mt-1">
                <li v-for="i in a.itens" :key="i">{{ i }}</li>
              </ul>
            </details>
            <span v-else>{{ a.mensagem }}</span>
          </BAlert>
        </div>
      </template>
    </BModal>

    <BModal
      v-model="situacaoVisivel"
      :title="`Situação do período ${situacaoForm.descricao}`"
      ok-title="Salvar"
      cancel-title="Cancelar"
      :ok-disabled="salvando"
      @ok.prevent="salvarSituacao"
    >
      <BAlert :model-value="!!erroForm" variant="danger" class="small">{{ erroForm }}</BAlert>
      <BFormGroup label="Situação" label-for="periodo-situacao">
        <BFormSelect id="periodo-situacao" v-model="situacaoForm.situacao" :options="situacoes" />
      </BFormGroup>
      <p class="small text-body-secondary mt-3 mb-0">
        Descrição, ano, semestre e datas vêm do Batcaverna; corrija-os lá.
      </p>
    </BModal>

    <BModal
      v-model="exclusaoVisivel"
      title="Excluir período"
      ok-title="Excluir"
      ok-variant="danger"
      cancel-title="Cancelar"
      @ok="excluir"
    >
      Excluir o período <strong>{{ paraExcluir?.descricao }}</strong> apaga também seus turnos,
      tempos de aula, turmas e diários no GradeIF (no Batcaverna nada muda). Esta ação não pode ser
      desfeita.
    </BModal>
  </div>
</template>

<script setup>
import { computed, reactive, ref } from 'vue'
import {
  BAlert,
  BBadge,
  BButton,
  BCard,
  BCol,
  BFormCheckbox,
  BFormGroup,
  BFormSelect,
  BModal,
  BRow,
  BSpinner,
  BTable,
} from 'bootstrap-vue-next'
import { http, mensagemDeErro } from '@/api/http'
import { usePeriodoStore } from '@/stores/periodo'

const periodoStore = usePeriodoStore()

const campos = [
  { key: 'descricao', label: 'Período', sortable: true },
  {
    key: 'semestre',
    label: 'Ano / semestre',
    formatter: (_v, _k, p) => `${p.ano} / ${p.semestre}º`,
  },
  { key: 'datas', label: 'Vigência' },
  { key: 'situacao', label: 'Situação' },
  { key: 'origem', label: 'Origem' },
  { key: 'acoes', label: '', thClass: 'text-end' },
]

const camposTurmas = [
  { key: 'codigo', label: 'Turma' },
  { key: 'curso', label: 'Curso' },
  { key: 'turnos', label: 'Turno' },
  { key: 'diarios', label: 'Diários', class: 'text-end' },
  { key: 'semProfessor', label: 'Sem professor', class: 'text-end' },
]

const corSituacao = { planejamento: 'warning', publicado: 'success', encerrado: 'secondary' }
const situacoes = [
  { value: 'planejamento', text: 'Planejamento' },
  { value: 'publicado', text: 'Publicado' },
  { value: 'encerrado', text: 'Encerrado' },
]

const erro = ref('')
const erroForm = ref('')
const salvando = ref(false)

periodoStore.carregar().catch((e) => (erro.value = mensagemDeErro(e)))

function formatarData(iso) {
  if (!iso) return ''
  const [a, m, d] = iso.split('-')
  return `${d}/${m}/${a}`
}

function formatarMomento(valor) {
  return valor
    ? new Date(valor).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
    : '—'
}

// Importação: prévia primeiro; só grava ao confirmar.
const importacaoVisivel = ref(false)
const carregandoPrevia = ref(false)
const importando = ref(false)
const erroImportacao = ref('')
const previa = ref(null)
const calendarioId = ref(null)

const opcoesCalendario = computed(() => [
  { value: null, text: 'Escolha o calendário', disabled: true },
  ...(previa.value?.calendariosAtivos ?? []).map((c) => ({
    value: c.id,
    text: `${c.nome} (${formatarData(c.inicio)} a ${formatarData(c.fim)})`,
  })),
])

const totais = computed(() => {
  const t = previa.value?.totais ?? {}
  return [
    { rotulo: 'turmas', valor: t.turmas },
    { rotulo: 'diários', valor: t.diarios },
    { rotulo: 'diários sem professor', valor: t.diariosSemProfessor },
    {
      rotulo: `professores (${t.professoresLigados} já no GradeIF)`,
      valor: (t.professoresNovos ?? 0) + (t.professoresLigados ?? 0),
    },
  ]
})

async function carregarPrevia() {
  carregandoPrevia.value = true
  erroImportacao.value = ''
  try {
    const corpo = calendarioId.value ? { calendarioId: calendarioId.value } : {}
    previa.value = await http.post('/periodos/importacao/previa', corpo)
  } catch (e) {
    erroImportacao.value = mensagemDeErro(e)
  } finally {
    carregandoPrevia.value = false
  }
}

function abrirImportacao() {
  previa.value = null
  calendarioId.value = null
  importacaoVisivel.value = true
  carregarPrevia()
}

async function importar() {
  importando.value = true
  erroImportacao.value = ''
  try {
    const corpo = calendarioId.value ? { calendarioId: calendarioId.value } : {}
    const resultado = await http.post('/periodos/importacao', corpo)
    await periodoStore.carregar()
    periodoStore.selecionar(resultado.periodoId)
    importacaoVisivel.value = false
  } catch (e) {
    erroImportacao.value = mensagemDeErro(e)
  } finally {
    importando.value = false
  }
}

// Sincronização de um período importado: prévia, opcionais desmarcadas, gravação.
const sincroniaVisivel = ref(false)
const carregandoSincronia = ref(false)
const sincronizando = ref(false)
const erroSincronia = ref('')
const sincronia = ref(null)
const escolhidas = ref([])
const resultado = ref(null)
let periodoSincronia = null

async function carregarSincronia() {
  carregandoSincronia.value = true
  erroSincronia.value = ''
  try {
    sincronia.value = await http.post(`/periodos/${periodoSincronia}/sincronizacao/previa`, {})
    escolhidas.value = []
  } catch (e) {
    erroSincronia.value = mensagemDeErro(e)
  } finally {
    carregandoSincronia.value = false
  }
}

function abrirSincronia(item) {
  periodoSincronia = item.id
  sincronia.value = null
  resultado.value = null
  sincroniaVisivel.value = true
  carregarSincronia()
}

async function sincronizar() {
  sincronizando.value = true
  erroSincronia.value = ''
  try {
    resultado.value = await http.post(`/periodos/${periodoSincronia}/sincronizacao`, {
      escolhidas: escolhidas.value,
    })
    await periodoStore.carregar()
    await carregarSincronia()
  } catch (e) {
    erroSincronia.value = mensagemDeErro(e)
  } finally {
    sincronizando.value = false
  }
}

// Situação: o único campo do período que muda no GradeIF.
const situacaoVisivel = ref(false)
const situacaoForm = reactive({ id: null, descricao: '', situacao: 'planejamento' })

function abrirSituacao(item) {
  Object.assign(situacaoForm, { id: item.id, descricao: item.descricao, situacao: item.situacao })
  erroForm.value = ''
  situacaoVisivel.value = true
}

async function salvarSituacao() {
  salvando.value = true
  erroForm.value = ''
  try {
    await http.put(`/periodos/${situacaoForm.id}`, { situacao: situacaoForm.situacao })
    await periodoStore.carregar()
    situacaoVisivel.value = false
  } catch (e) {
    erroForm.value = mensagemDeErro(e)
  } finally {
    salvando.value = false
  }
}

const exclusaoVisivel = ref(false)
const paraExcluir = ref(null)

function pedirExclusao(item) {
  paraExcluir.value = item
  exclusaoVisivel.value = true
}

async function excluir() {
  erro.value = ''
  try {
    await http.delete(`/periodos/${paraExcluir.value.id}`)
    if (periodoStore.ativoId === paraExcluir.value.id) periodoStore.selecionar(null)
    await periodoStore.carregar()
  } catch (e) {
    erro.value = mensagemDeErro(e)
  }
}
</script>
