// Normalização de texto: comparação de nomes, códigos e siglas (Dados e períodos).

const ACENTOS = /[̀-ͯ]/g

// Para cabeçalhos: sem acento, minúsculo, qualquer pontuação vira espaço.
// "Nº de alunos" -> "n de alunos"; "E-mail" -> "e mail".
export function normalizar(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(ACENTOS, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

// Para chaves de identificação (código de turma, sigla, nome de sala): sem acento,
// minúsculo e com espaços simples, mas preservando pontuação. Segue a comparação
// do MariaDB com utf8mb4_unicode_ci, que ignora acento e maiúscula.
export function chave(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(ACENTOS, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

// Tipo de ambiente de sala e de disciplina: gravado já normalizado para que a
// restrição R7 compare os dois lados sem ambiguidade ("Laboratório" = "laboratorio").
export function tipoAmbiente(texto) {
  const valor = chave(texto)
  return valor || 'sala'
}

const PALAVRAS_VAZIAS = new Set(
  'a o as os e de da do das dos em no na nos nas para por com ao aos à um uma'.split(' ')
)
const ROMANOS = /^(i|ii|iii|iv|v|vi|vii|viii|ix|x)$/

// Sigla de uma disciplina nova: "Desenvolvimento de Sistemas Web II" → "DSWII";
// "Interação Humano-Computador" → "IHC".
export function siglaDe(nome) {
  const palavras = normalizar(nome)
    .split(' ')
    .filter((p) => p && !PALAVRAS_VAZIAS.has(p))
  let sigla = ''
  for (const p of palavras) {
    if (ROMANOS.test(p) || /^\d+$/.test(p)) sigla += p.toUpperCase()
    else sigla += p[0].toUpperCase()
  }
  if (sigla.length < 2) sigla = (palavras[0] ?? 'DISC').slice(0, 4).toUpperCase()
  return sigla.slice(0, 16)
}
