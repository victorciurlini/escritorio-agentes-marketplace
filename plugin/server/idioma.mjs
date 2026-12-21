// V1-73 (#291): idioma do TERMINAL do servidor (console.* e log()). Mesma regra do plugin (plugin/hooks/idioma.ts, V1-74):
// ESCRITORIO_LANG > arquivo <pasta de dados>/idioma (~/.escritorio-agentes/idioma) > idioma do sistema. "pt*" = português, o resto = inglês.
// O JSON da API NÃO depende deste idioma: ele é sempre em português, com código estável (server/mensagens.mjs); quem traduz é o cliente.
// Sem dependências. Funções puras (testáveis) + um estado de módulo (o idioma fixado uma vez por processo).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// Algo que parece uma etiqueta de idioma ("pt", "pt-BR", "en_US.UTF-8", "pt_BR@euro"). "C", "C.UTF-8", "POSIX", vazio e lixo não são.
const ETIQUETA = /^[a-z]{2,3}([-_][a-z0-9]+)*([.@].*)?$/i
const etiqueta = (v) => {
  const t = typeof v === 'string' ? v.replace(/[\0�﻿]/g, '').trim() : '' // BOM e UTF-16: o `echo en > idioma` do PowerShell 5.1 grava assim
  return t && ETIQUETA.test(t) ? t : null
}
const ehPortugues = (t) => /^pt([-_.@]|$)/i.test(t)
const idiomaDe = (t) => (ehPortugues(t) ? 'pt' : 'en')

export const ehEtiqueta = (v) => etiqueta(v) !== null

// Pura. Env e arquivo só contam se parecerem uma etiqueta de idioma; senão seguem para a próxima fonte.
// Sistema: no Windows, o locale do Intl e, se vazio, LC_ALL > LC_MESSAGES > LANG; nas outras plataformas, LC_ALL > LC_MESSAGES > LANG
// (vazio, "C", "C.*" e "POSIX" são pulados) e depois o Intl. Nada legível = inglês.
export function detectarIdioma(o = {}) {
  const direto = etiqueta(o.env) ?? etiqueta(o.arquivo)
  if (direto) return idiomaDe(direto)
  const vars = etiqueta(o.lcAll) ?? etiqueta(o.lcMessages) ?? etiqueta(o.lang)
  const intl = etiqueta(o.intl)
  const sistema = o.plataforma === 'win32' || o.plataforma === 'windows' ? (intl ?? vars) : (vars ?? intl)
  return sistema ? idiomaDe(sistema) : 'en'
}

const ARQUIVO_MAX = 256 // o arquivo tem uma palavra; nunca lê mais do que isso
// Leitura limitada e tolerante a falha: sem arquivo, sem permissão, pasta no lugar do arquivo ou lixo = undefined.
export function lerArquivoIdioma(dir) {
  if (typeof dir !== 'string' || !dir) return undefined
  let fd
  try {
    fd = fs.openSync(path.join(dir, 'idioma'), 'r')
    const buf = Buffer.alloc(ARQUIVO_MAX)
    const n = fs.readSync(fd, buf, 0, ARQUIVO_MAX, 0)
    return buf.subarray(0, n).toString('utf8')
  } catch { return undefined } finally { try { if (fd !== undefined) fs.closeSync(fd) } catch { /* já fechado */ } }
}

// Resolve o idioma do terminal a partir do ambiente. `dir` = pasta de dados (ESCRITORIO_DIR ou ~/.escritorio-agentes).
export function resolverIdioma({ env = process.env, dir, plataforma = process.platform, intl, lerArquivo = lerArquivoIdioma } = {}) {
  const e = env.ESCRITORIO_LANG
  if (ehEtiqueta(e)) return detectarIdioma({ env: e })
  const pasta = dir || env.ESCRITORIO_DIR || path.join(os.homedir(), '.escritorio-agentes')
  const arquivo = lerArquivo(pasta)
  if (ehEtiqueta(arquivo)) return detectarIdioma({ arquivo })
  let loc = intl
  if (loc === undefined) { try { loc = Intl.DateTimeFormat().resolvedOptions().locale } catch { loc = undefined } }
  return detectarIdioma({ plataforma, intl: loc, lcAll: env.LC_ALL, lcMessages: env.LC_MESSAGES, lang: env.LANG })
}

// ---------------------------------------------------------------- catálogo do terminal (pt/en)
// Códigos "term.*" (processo) e "gh.*" (sincronização com o GitHub). {variavel} igual nos dois idiomas. Nunca token, nunca texto de card.
export const TERMINAL = Object.freeze({
  'term.porta-env-invalida': { pt: 'aviso: ESCRITORIO_PORT inválida ({valor}): use um inteiro de 1024 a 65535. Ignorada.', en: 'warning: invalid ESCRITORIO_PORT ({valor}): use an integer from 1024 to 65535. Ignored.' },
  'term.porta-arquivo-invalida': { pt: 'aviso: o arquivo {arquivo} não tem um inteiro de 1024 a 65535. Ignorado.', en: 'warning: the file {arquivo} does not contain an integer from 1024 to 65535. Ignored.' },
  'term.roles-nao-gravado': { pt: 'roles.json não gravado: {detalhe}', en: 'roles.json not saved: {detalhe}' },
  'term.session-titles-nao-gravado': { pt: 'session-titles.json não gravado: {detalhe}', en: 'session-titles.json not saved: {detalhe}' },
  'term.session-roles-nao-gravado': { pt: 'session-roles.json não gravado: {detalhe}', en: 'session-roles.json not saved: {detalhe}' },
  'term.porta-em-uso': { pt: 'ERRO: a porta {porta} já está em uso (outro servidor do escritório ou outro programa). Feche o que a usa e tente de novo.', en: 'ERROR: port {porta} is already in use (another Office server or another program). Close whatever is using it and try again.' },
  'term.erro': { pt: 'erro: {detalhe}', en: 'error: {detalhe}' },
  'term.ouvindo': { pt: 'escritorio-agentes POC ouvindo em http://{host}:{porta} (token em {arquivo})', en: 'escritorio-agentes POC listening on http://{host}:{porta} (token in {arquivo})' },
  'term.pagina-link-usado': { pt: '<!doctype html><meta charset="utf-8"><title>Escritório</title><p>Este link já foi usado ou expirou. No Claude, rode /escritorio link para gerar outro.</p>', en: '<!doctype html><meta charset="utf-8"><title>Office</title><p>This link was already used or has expired. In Claude, run /escritorio link to generate a new one.</p>' },
  'gh.erro-gravar-projects': { pt: '[gh] {key} erro ao gravar projects.json: {detalhe}', en: '[gh] {key} failed to write projects.json: {detalhe}' },
  'gh.erro-gravar-cwds': { pt: '[gh] {key} erro ao gravar cwds.json: {detalhe}', en: '[gh] {key} failed to write cwds.json: {detalhe}' },
  'gh.erro-gravar-quadro': { pt: '[gh] {key} erro ao gravar quadro: {detalhe}', en: '[gh] {key} failed to write the board: {detalhe}' },
  'gh.erro-interno': { pt: '[gh] {key} erro interno: {detalhe}', en: '[gh] {key} internal error: {detalhe}' },
  'gh.descoberta': { pt: '[gh] {key} descoberta: {source}/{status}', en: '[gh] {key} discovery: {source}/{status}' },
  'gh.status-falha': { pt: '[gh] {key} {status}: {detalhe}', en: '[gh] {key} {status}: {detalhe}' },
  'gh.poll': { pt: '[gh] {key} poll {status} {n} itens custo {custo} restante {restante}', en: '[gh] {key} poll {status} {n} items cost {custo} remaining {restante}' },
  'gh.merge-manual': { pt: '[gh] {key} {card} movido à mão; merge automático dispensado', en: '[gh] {key} {card} moved by hand; automatic merge skipped' },
  'gh.merge-desisti': { pt: '[gh] {key} {card} merge: desisti depois de 3 tentativas', en: '[gh] {key} {card} merge: gave up after 3 attempts' },
  'gh.merge-sem-done': { pt: '[gh] {key} {card} merge: o Project não tem opção Done', en: '[gh] {key} {card} merge: the Project has no Done option' },
  'gh.merge-faltas': { pt: '[gh] {key} {card} merge: não movo para Done, falta {faltas}; use o card-log', en: '[gh] {key} {card} merge: not moving to Done, {faltas} missing; use card-log' },
  'gh.merge-movendo': { pt: '[gh] {key} {card} {motivo}: movendo para Done (tentativa {n})', en: '[gh] {key} {card} {motivo}: moving to Done (attempt {n})' },
  'gh.escrita-falhou': { pt: '[gh] {key} escrita {opId} falhou ({kind}): {erro}', en: '[gh] {key} write {opId} failed ({kind}): {erro}' },
  'gh.fila-offline': { pt: '[gh] {key} escrita {opId} na fila offline ({n})', en: '[gh] {key} write {opId} queued offline ({n})' },
  'gh.auto-dispensado': { pt: '[gh] {key} {card} movimento automático dispensado (card em {coluna})', en: '[gh] {key} {card} automatic move skipped (card in {coluna})' },
  'gh.merge-movido': { pt: '[gh] {key} {card} {motivo}: movido para Done', en: '[gh] {key} {card} {motivo}: moved to Done' },
  'gh.auto-movido': { pt: '[gh] {key} {card} {motivo}: movido para {coluna}', en: '[gh] {key} {card} {motivo}: moved to {coluna}' },
  'gh.criado-issue': { pt: '[gh] {key} {opId}: issue #{n} criado', en: '[gh] {key} {opId}: issue #{n} created' },
  'gh.criado-rascunho': { pt: '[gh] {key} {opId}: rascunho criado', en: '[gh] {key} {opId}: draft created' },
  'gh.criacao-falhou': { pt: '[gh] {key} criação {opId} falhou ({kind}): {erro}', en: '[gh] {key} creation {opId} failed ({kind}): {erro}' },
  'gh.auto-nao-move': { pt: '[gh] {key} {card} automação não move para {coluna}: falta {faltas}', en: '[gh] {key} {card} automation will not move to {coluna}: {faltas} missing' },
  'gh.issue-editada': { pt: '[gh] {key} issue #{n} editada pelo escritório ({op})', en: '[gh] {key} issue #{n} edited from the office ({op})' },
  'gh.releitura-falhou': { pt: '[gh] {key} releitura do item após editar falhou: {detalhe}', en: '[gh] {key} re-reading the item after the edit failed: {detalhe}' },
})

let atual = null // 'pt' | 'en'; null = ainda não fixado (resolve na primeira chamada, só pelo ambiente)
export function definirIdioma(i) { atual = i === 'pt' || i === 'en' ? i : null }
export function idiomaAtual() {
  if (atual === null) atual = resolverIdioma({ env: process.env })
  return atual
}

const subst = (t, params) => t.replace(/\{(\w+)\}/g, (m, k) => (params && Object.prototype.hasOwnProperty.call(params, k) && params[k] != null ? String(params[k]) : m))

// Texto de terminal no idioma fixado. Código desconhecido devolve o próprio código (nunca lança).
export function termo(cod, params, idioma) {
  const e = Object.prototype.hasOwnProperty.call(TERMINAL, cod) ? TERMINAL[cod] : null
  if (!e) return String(cod)
  return subst(e[idioma || idiomaAtual()], params)
}

// "A e B" / "A and B" (campos do Project que faltam).
export function lista(itens, idioma) {
  const l = (idioma || idiomaAtual()) === 'pt' ? ' e ' : ' and '
  return [...itens].join(l)
}

// Mensagem da API (server/mensagens.mjs) dentro de uma linha do terminal: em português o texto como é; em inglês o código estável
// e os parâmetros de texto (o servidor não carrega o inglês da API: quem traduz é o cliente).
export function descrever(m, idioma) {
  if (m === null || m === undefined) return ''
  const texto = typeof m === 'string' ? m : String(m.texto ?? '')
  if ((idioma || idiomaAtual()) === 'pt' || typeof m === 'string' || !m.cod) return texto
  const p = m.params ? Object.entries(m.params).filter(([, v]) => typeof v === 'string' || typeof v === 'number').map(([k, v]) => `${k}=${v}`).join(', ') : ''
  return p ? `${m.cod} (${p})` : m.cod
}
