// Idioma do plugin (V1-74, #292): mecanismo puro, sem `$`. Espelha o da interface (src/01-idioma.js).
// A chave de tr() é a PRÓPRIA frase em português, com {variaveis}: em português devolve a chave (o texto fica idêntico ao de antes);
// em inglês procura a frase na tabela de en.ts.
//   - Chave igual com sentido diferente: sufixo "@@contexto" (tr('Parado@@crachá')); o português mostra só o que vem antes de "@@".
//   - Chave sem tradução devolve o português (não quebra); o teste dev/plugin-idioma-test.mjs acusa.
//   - Só LITERAL dentro de tr(...): o teste lê o código. Constante de topo com texto do usuário vira função (o idioma só é
//     conhecido em tempo de execução, depois de `definirIdioma`).
//   - O idioma começa em 'pt' e é fixado uma vez por carga do módulo (register.tsx, `resolverIdioma`).
// Regra de escolha (detectarIdioma): ESCRITORIO_LANG > arquivo ~/.escritorio-agentes/idioma > sistema. "pt*" = português, o resto = inglês.
import { EN } from './en'

export type Idioma = 'pt' | 'en'

let atual: Idioma = 'pt'
export const definirIdioma = (i: Idioma): void => {
  atual = i === 'en' ? 'en' : 'pt'
}
export const idiomaAtual = (): Idioma => atual

const base = (chave: string): string => {
  const i = chave.indexOf('@@')
  return i < 0 ? chave : chave.slice(0, i)
}

export function tr(chave: string, vars?: Record<string, unknown>): string {
  let t = base(chave)
  if (atual === 'en' && Object.prototype.hasOwnProperty.call(EN, chave) && typeof EN[chave] === 'string') t = EN[chave]
  if (!vars) return t
  return t.replace(/\{(\w+)\}/g, (m, k: string) => (Object.prototype.hasOwnProperty.call(vars, k) && vars[k] != null ? String(vars[k]) : m))
}

// Algo que parece uma etiqueta de idioma ("pt", "pt-BR", "en_US.UTF-8", "pt_BR@euro"). "C", "C.UTF-8", "POSIX", vazio e lixo não são.
const ETIQUETA = /^[a-z]{2,3}([-_][a-z0-9]+)*([.@].*)?$/i
const etiqueta = (v: unknown): string | null => {
  const t = typeof v === 'string' ? v.replace(/[\0\uFFFD\uFEFF]/g, '').trim() : '' // BOM e UTF-16: o `echo en > idioma` do PowerShell 5.1 grava assim
  return t && ETIQUETA.test(t) ? t : null
}
const ehPortugues = (t: string): boolean => /^pt([-_.@]|$)/i.test(t)
const idiomaDe = (t: string): Idioma => (ehPortugues(t) ? 'pt' : 'en')

export type EntradaIdioma = {
  env?: unknown // ESCRITORIO_LANG
  arquivo?: unknown // conteúdo de ~/.escritorio-agentes/idioma
  plataforma?: string // 'windows' | 'macos' | 'linux'
  intl?: unknown // Intl.DateTimeFormat().resolvedOptions().locale
  lcAll?: unknown
  lcMessages?: unknown
  lang?: unknown
}

// Pura (testável). Env e arquivo só contam se parecerem uma etiqueta de idioma; senão seguem para a próxima fonte.
// Sistema: no Windows, o locale do Intl e, se vazio, LC_ALL > LC_MESSAGES > LANG; nas outras plataformas, LC_ALL > LC_MESSAGES > LANG
// (vazio, "C", "C.*" e "POSIX" são pulados) e depois o Intl. Nada legível = inglês.
export function detectarIdioma(o: EntradaIdioma = {}): Idioma {
  const direto = etiqueta(o.env) ?? etiqueta(o.arquivo)
  if (direto) return idiomaDe(direto)
  const vars = etiqueta(o.lcAll) ?? etiqueta(o.lcMessages) ?? etiqueta(o.lang)
  const intl = etiqueta(o.intl)
  const sistema = o.plataforma === 'windows' ? (intl ?? vars) : (vars ?? intl)
  return sistema ? idiomaDe(sistema) : 'en'
}

// O valor parece uma etiqueta de idioma? (register.tsx lê ESCRITORIO_LANG e o arquivo e só para na primeira fonte que parecer uma.)
export const ehEtiqueta = (v: unknown): boolean => etiqueta(v) !== null
