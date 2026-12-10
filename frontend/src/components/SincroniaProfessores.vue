<template>
  <BCard no-body class="mb-3">
    <BCardHeader class="d-flex flex-wrap gap-2 align-items-center">
      <strong>1. Professores</strong>
      <span class="small text-body-secondary">
        Nome, SIAPE e e-mail vêm do Batcaverna; carga máxima, cor e contas ficam como estão.
      </span>
      <div class="ms-auto d-flex flex-wrap gap-2">
        <BButton
          size="sm"
          :variant="previa ? 'outline-secondary' : 'primary'"
          :disabled="!!ocupado"
          @click="carregar"
        >
          <BSpinner v-if="ocupado === 'previa'" small class="me-2" />
          {{ previa ? 'Comparar de novo' : 'Comparar com o Batcaverna' }}
        </BButton>
        <BButton
          v-if="previa"
          size="sm"
          variant="primary"
          :disabled="!marcadas.length || !!ocupado"
          @click="gravar"
        >
          <BSpinner v-if="ocupado === 'gravar'" small class="me-2" />
          Gravar {{ marcadas.length }} alteração(ões)
        </BButton>
      </div>
    </BCardHeader>

    <BCardBody v-if="erro || sucesso || arquivo?.avisos?.length" class="py-2">
      <BAlert :model-value="!!erro" variant="danger" class="mb-2">{{ erro }}</BAlert>
      <BAlert
        :model-value="!!sucesso"
        variant="success"
        dismissible
        class="mb-2"
        @update:model-value="sucesso = ''"
      >
        {{ sucesso }}
      </BAlert>
      <div v-if="arquivo?.avisos?.length" class="small text-warning-emphasis">
        <div v-for="(aviso, i) in arquivo.avisos" :key="i">{{ aviso }}</div>
      </div>
    </BCardBody>

    <template v-if="arquivo">
      <BCardBody class="py-2 d-flex flex-wrap gap-2 align-items-center border-top">
        <BBadge variant="success">{{ arquivo.resumo.criar }} novo(s)</BBadge>
        <BBadge variant="primary">{{ arquivo.resumo.atualizar }} com diferença</BBadge>
        <BBadge variant="secondary">{{ arquivo.resumo.inalterada }} iguais</BBadge>
        <BBadge v-if="arquivo.resumo.rejeitar" variant="danger">
          {{ arquivo.resumo.rejeitar }} com problema
        </BBadge>
        <BFormCheckbox v-model="mostrarIguais" switch class="ms-auto">Mostrar iguais</BFormCheckbox>
      </BCardBody>
      <p v-if="!visiveis.length" class="px-3 small text-body-secondary">
        Nenhuma diferença: os professores do GradeIF estão iguais aos do Batcaverna.
      </p>
      <BTable
        v-else
        :items="visiveis"
        :fields="campos"
        small
        responsive
        class="mb-0 align-middle"
        primary-key="externoId"
      >
        <template #head(marcar)>
          <BFormCheckbox
            :model-value="todasMarcadas"
            :indeterminate="marcadas.length > 0 && !todasMarcadas"
            aria-label="Marcar todas"
            @update:model-value="marcarTodas"
          />
        </template>
        <template #cell(marcar)="{ item }">
          <BFormCheckbox
            v-if="alteravel(item)"
            v-model="escolha[item.externoId]"
            :aria-label="`Gravar ${item.chave}`"
          />
        </template>
        <template #cell(situacao)="{ item }">
          <BBadge :variant="COR[item.situacao]">{{ ROTULO[item.situacao] }}</BBadge>
        </template>
        <template #cell(chave)="{ item }">
          <span class="fw-semibold">{{ item.chave }}</span>
        </template>
        <template #cell(detalhes)="{ item }">
          <div v-for="m in item.mudancas" :key="m.campo" class="small">
            <span class="text-body-secondary">{{ m.campo }}:</span>
            <del v-if="m.de !== ''" class="text-body-secondary">{{ m.de }}</del>
            → <strong>{{ m.para }}</strong>
          </div>
          <div v-for="e in item.erros" :key="e.mensagem" class="small text-danger">
            {{ e.mensagem }}
          </div>
          <div v-for="a in item.avisos" :key="a" class="small text-warning-emphasis">{{ a }}</div>
        </template>
      </BTable>
    </template>
  </BCard>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue'
import {
  BAlert,
  BBadge,
  BButton,
  BCard,
  BCardBody,
  BCardHeader,
  BFormCheckbox,
  BSpinner,
  BTable,
} from 'bootstrap-vue-next'
import { http, mensagemDeErro } from '@/api/http'

const props = defineProps({ periodoId: { type: Number, required: true } })
const emit = defineEmits(['gravado'])

const ROTULO = {
  criar: 'novo',
  atualizar: 'diferente',
  inalterada: 'igual',
  rejeitar: 'problema',
}
const COR = { criar: 'success', atualizar: 'primary', inalterada: 'secondary', rejeitar: 'danger' }
const campos = [
  { key: 'marcar', label: '', thStyle: { width: '2.5rem' } },
  { key: 'situacao', label: '' },
  { key: 'chave', label: 'Professor no Batcaverna' },
  { key: 'detalhes', label: 'O que muda no GradeIF' },
]

const base = computed(() => `/periodos/${props.periodoId}/batcaverna/professores`)
const previa = ref(null)
const arquivo = computed(() => previa.value?.arquivos?.[0] ?? null)
const escolha = reactive({})
const mostrarIguais = ref(false)
const ocupado = ref('')
const erro = ref('')
const sucesso = ref('')

const alteravel = (l) => l.situacao === 'criar' || l.situacao === 'atualizar'
const visiveis = computed(() =>
  (arquivo.value?.linhas ?? []).filter((l) => mostrarIguais.value || l.situacao !== 'inalterada')
)
const alteraveis = computed(() => (arquivo.value?.linhas ?? []).filter(alteravel))
const marcadas = computed(() => alteraveis.value.filter((l) => escolha[l.externoId]))
const todasMarcadas = computed(
  () => alteraveis.value.length > 0 && marcadas.value.length === alteraveis.value.length
)
function marcarTodas(valor) {
  for (const l of alteraveis.value) escolha[l.externoId] = valor
}

function aplicar(p) {
  previa.value = p
  for (const k of Object.keys(escolha)) delete escolha[k]
  // Mudança de situação (desativar/reativar) vem desmarcada: o gestor decide.
  for (const l of p.arquivos[0].linhas) {
    if (alteravel(l)) escolha[l.externoId] = l.sugerida !== false
  }
}

async function carregar() {
  ocupado.value = 'previa'
  erro.value = ''
  sucesso.value = ''
  try {
    aplicar(await http.post(`${base.value}/previa`))
  } catch (e) {
    erro.value = mensagemDeErro(e)
  } finally {
    ocupado.value = ''
  }
}

async function gravar() {
  ocupado.value = 'gravar'
  erro.value = ''
  try {
    const n = marcadas.value.length
    await http.post(base.value, { escolhidas: marcadas.value.map((l) => l.externoId) })
    aplicar(await http.post(`${base.value}/previa`))
    sucesso.value = `${n} alteração(ões) gravada(s) nos professores.`
    emit('gravado')
  } catch (e) {
    // A prévia refeita no servidor mostra o que mudou desde a comparação.
    if (e.detalhes?.arquivos) aplicar(e.detalhes)
    erro.value = mensagemDeErro(e)
  } finally {
    ocupado.value = ''
  }
}

watch(
  () => props.periodoId,
  () => {
    previa.value = null
    erro.value = ''
    sucesso.value = ''
  }
)
</script>
