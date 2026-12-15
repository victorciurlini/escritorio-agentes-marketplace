// V1-21 (#181): checagem de versão nova do plugin e atualização por ações de lista fixa.
// Sem dependências. Nenhum texto do cliente vira argumento de comando: o comando é montado aqui, a partir de valores
// validados do próprio servidor (marketplace deduzido do caminho, repositório dev vindo de variável de ambiente).
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import https from 'node:https'
import { spawn } from 'node:child_process'
import { cmdQuote, childEnv, resolveClaude, buildKill, runFile, LaunchError } from './launch.mjs'
import { Msg, msg, bruto, campos, detalhe } from './mensagens.mjs'

export const URL_PADRAO = 'https://raw.githubusercontent.com/victorciurlini/escritorio-agentes-marketplace/main/plugin/.claude-plugin/plugin.json'
export const ACOES = ['marketplace', 'dev']
export const CACHE_MS = 60 * 60 * 1000
const MKT_RE = /^[A-Za-z0-9._-]+$/
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/

// V1-73 (#291): `message` é uma mensagem do catálogo (server/mensagens.mjs); `.message` guarda o texto em português e `.msg` a mensagem inteira.
export class AtualizarErro extends Error {
  constructor(message, code = 400) { const m = message instanceof Msg ? message : bruto(message); super(m.texto); this.msg = m; this.code = code }
}

// Falha da checagem/execução com mensagem do catálogo (o texto em português continua em `.message`).
class ErroMsg extends Error {
  constructor(m) { super(m.texto); this.msg = m }
}

export const semverValido = (v) => typeof v === 'string' && SEMVER_RE.test(v)

// -1, 0 ou 1. Pré-release é menor que a versão final; identificadores numéricos comparam como número.
export function compararSemver(a, b) {
  const pa = SEMVER_RE.exec(a), pb = SEMVER_RE.exec(b)
  if (!pa || !pb) throw new Error('semver inválido')
  for (let i = 1; i <= 3; i++) { const d = Number(pa[i]) - Number(pb[i]); if (d) return d < 0 ? -1 : 1 }
  if (!pa[4] && !pb[4]) return 0
  if (!pa[4]) return 1
  if (!pb[4]) return -1
  const x = pa[4].split('.'), y = pb[4].split('.')
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === undefined) return -1
    if (y[i] === undefined) return 1
    const nx = /^\d+$/.test(x[i]), ny = /^\d+$/.test(y[i])
    if (nx && ny) { const d = Number(x[i]) - Number(y[i]); if (d) return d < 0 ? -1 : 1 }
    else if (nx) return -1
    else if (ny) return 1
    else if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1
  }
  return 0
}

// Fonte da "versão mais recente": ESCRITORIO_FONTE_VERSAO, senão deduzida do canal do /api/versao.
export function fonteDe(env, canal) {
  const f = String(env.ESCRITORIO_FONTE_VERSAO || '').trim().toLowerCase()
  if (['marketplace', 'dev', 'nenhuma'].includes(f)) return f
  return canal === 'marketplace' ? 'marketplace' : canal === 'dev' ? 'dev' : 'nenhuma'
}

export function repoDev(env) {
  const r = String(env.ESCRITORIO_REPO_DEV || '').trim()
  if (!r || !path.isAbsolute(r)) return null
  return fs.existsSync(path.join(r, 'tools', 'sync-plugin.mjs')) && fs.existsSync(path.join(r, 'plugin', '.claude-plugin', 'plugin.json')) ? r : null
}

const loopback = (h) => h === '127.0.0.1' || h === 'localhost' || h === '[::1]' || h === '::1'

// GET com prazo e corpo limitado; https sempre (http só para loopback, usado pelo mock dos testes). Sem redirecionamentos.
function baixarJson(urlStr, prazoMs) {
  return new Promise((resolve, reject) => {
    let u
    try { u = new URL(urlStr) } catch { return reject(new ErroMsg(msg('versao.url-invalida'))) }
    if (!(u.protocol === 'https:' || (u.protocol === 'http:' && loopback(u.hostname)))) return reject(new ErroMsg(msg('versao.fonte-https')))
    const mod = u.protocol === 'https:' ? https : http
    let fim = false
    const fin = (fn, v) => { if (!fim) { fim = true; clearTimeout(t); fn(v) } }
    const req = mod.get(u, { headers: { 'user-agent': 'escritorio-agentes', accept: 'application/json' } }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return fin(reject, new ErroMsg(msg('versao.fonte-http', { status: res.statusCode }))) }
      const cc = []; let n = 0
      res.on('data', (d) => { n += d.length; if (n > 65536) { req.destroy(); fin(reject, new ErroMsg(msg('versao.fonte-grande'))) } else cc.push(d) })
      res.on('end', () => { try { fin(resolve, JSON.parse(Buffer.concat(cc).toString('utf8'))) } catch { fin(reject, new ErroMsg(msg('versao.fonte-json'))) } })
      res.on('error', (e) => fin(reject, e))
    })
    const t = setTimeout(() => { req.destroy(); fin(reject, new ErroMsg(msg('versao.fonte-prazo'))) }, prazoMs)
    req.on('error', () => fin(reject, new ErroMsg(msg('versao.fonte-sem-conexao'))))
  })
}

async function lerRecente(fonte, env, prazoMs) {
  if (fonte === 'dev') {
    const r = repoDev(env)
    if (!r) throw new ErroMsg(msg('versao.fonte-dev-nao-configurada'))
    try { return JSON.parse(fs.readFileSync(path.join(r, 'plugin', '.claude-plugin', 'plugin.json'), 'utf8')).version } catch { throw new ErroMsg(msg('versao.plugin-json-ilegivel')) }
  }
  const j = await baixarJson(String(env.ESCRITORIO_VERSAO_URL || '').trim() || URL_PADRAO, prazoMs)
  return j && j.version
}

// Cache de 1 h por fonte; `forcar` ignora. Toda falha vira `erro` em PT-BR (nunca lança).
export function criarChecagem({ env = process.env, agora = () => Date.now() } = {}) {
  let cache = null
  return async function checar({ atual, canal, forcar = false }) {
    const fonte = fonteDe(env, canal)
    const origem = fonte === 'dev' ? String(env.ESCRITORIO_REPO_DEV || '') : fonte === 'marketplace' ? (String(env.ESCRITORIO_VERSAO_URL || '').trim() || URL_PADRAO) : ''
    if (!forcar && cache && cache.fonte === fonte && cache.origem === origem && cache.atual === atual && agora() - cache.t < CACHE_MS) return cache.r
    const base = { atual, recente: null, haNova: false, fonte, verificadoEm: new Date(agora()).toISOString() }
    let r
    if (fonte === 'nenhuma') r = { ...base, ...campos('erro', msg('versao.desligada')) }
    else {
      try {
        const v = await lerRecente(fonte, env, Number(env.ESCRITORIO_VERSAO_PRAZO_MS) || 8000)
        if (!semverValido(v)) throw new ErroMsg(msg('versao.versao-invalida'))
        r = { ...base, recente: v, haNova: semverValido(atual) && compararSemver(v, atual) > 0 }
      } catch (e) { r = { ...base, ...campos('erro', e instanceof ErroMsg ? e.msg : e && e.message ? detalhe(String(e.message)) : msg('versao.falha-verificar')) } }
    }
    cache = { t: agora(), fonte, origem, atual, r }
    return r
  }
}

// Plano fixo de cada ação: lista de { file, args, verbatim?, desc }. Lança AtualizarErro (400/409/503).
export function planejar(acao, { canal, marketplace, pastaPlugin, env = process.env, platform = process.platform }) {
  if (typeof acao !== 'string' || !ACOES.includes(acao)) throw new AtualizarErro(msg('versao.acao-desconhecida', { a: ACOES[0], b: ACOES[1] }), 400)
  if (acao === 'marketplace') {
    if (canal !== 'marketplace') throw new AtualizarErro(msg('versao.marketplace-so-canal', { canal }), 409)
    if (typeof marketplace !== 'string' || !MKT_RE.test(marketplace)) throw new AtualizarErro(msg('versao.marketplace-invalido'), 409)
    const bin = resolveClaude(env)
    if (!bin) throw new AtualizarErro(msg('versao.claude-ausente'), 503)
    const alvo = 'escritorio-agentes@' + marketplace
    const passos = [['plugin', 'marketplace', 'update', marketplace], ['plugin', 'update', alvo]]
    return passos.map((args) => {
      const desc = 'claude ' + args.join(' ')
      if (platform === 'win32' && /\.(cmd|bat)$/i.test(bin)) {
        let q; try { q = cmdQuote(bin, 'caminho do claude') } catch (e) { throw new AtualizarErro(e instanceof LaunchError ? e.msg : bruto(e.message), 503) }
        return { file: 'cmd.exe', args: ['/d', '/v:off', '/s', '/c', '"' + q + ' ' + args.join(' ') + '"'], verbatim: true, desc }
      }
      return { file: bin, args, desc }
    })
  }
  if (canal !== 'dev') throw new AtualizarErro(msg('versao.dev-so-canal', { canal }), 409)
  const repo = repoDev(env)
  if (!repo) throw new AtualizarErro(msg('versao.dev-exige-repo'), 409)
  return [{ file: process.execPath, args: [path.join(repo, 'tools', 'sync-plugin.mjs')], cwd: repo, extraEnv: { ESCRITORIO_PLUGIN_DIR: pastaPlugin }, desc: 'node tools/sync-plugin.mjs' }]
}

const limpar = (s) => String(s).replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/\r/g, '').trim()
export const cauda = (s, n = 600) => { const t = limpar(s); return t.length > n ? '…' + t.slice(-n) : t }

// Mata a árvore do filho (Windows: taskkill /T /F /PID; POSIX: grupo de processos). Só resolve depois do fim da tentativa.
async function matarArvore(child) {
  const pid = child.pid
  try {
    if (process.platform === 'win32' && pid) { const k = buildKill(pid); await runFile(k.file, k.args, spawn, 8000) }
    else if (pid) process.kill(-pid, 'SIGKILL')
  } catch { /* o fallback abaixo cobre */ }
  try { child.kill() } catch { /* já saiu */ }
}

function rodarUm(p, prazoMs, env) {
  return new Promise((resolve) => {
    let out = '', fim = false, child, estourou = false
    const fin = (v) => { if (!fim) { fim = true; clearTimeout(t); resolve(v) } }
    try {
      child = spawn(p.file, p.args, { cwd: p.cwd, env: { ...childEnv(env), ...(p.extraEnv || {}) }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], shell: false, windowsVerbatimArguments: !!p.verbatim, detached: process.platform !== 'win32' })
    } catch (e) { return resolve({ code: -1, saida: '', erroMsg: msg('versao.nao-executou', { detalhe: e.message }) }) }
    // No prazo: mata a árvore e só então resolve (o 409 só some quando nada mais roda). 'close' ou 3 s após o fim do kill.
    const t = setTimeout(async () => { estourou = true; await matarArvore(child); setTimeout(() => fin({ code: -1, saida: out, prazo: true }), 3000).unref?.() }, prazoMs)
    const add = (d) => { if (out.length < 16384) out += d }
    child.stdout.on('data', add); child.stderr.on('data', add)
    child.once('error', (e) => fin({ code: -1, saida: out, erroMsg: msg('versao.nao-executou', { detalhe: e.message }) }))
    child.once('close', (code) => fin(estourou ? { code: -1, saida: out, prazo: true } : { code: code === null ? -1 : code, saida: out }))
  })
}

export async function executar(plano, { env = process.env } = {}) {
  const prazo = Number(env.ESCRITORIO_ATUALIZAR_PRAZO_MS) || 300000
  let saida = ''
  for (const p of plano) {
    const r = await rodarUm(p, prazo, env)
    saida += (saida ? '\n' : '') + '$ ' + p.desc + '\n' + limpar(r.saida)
    if (r.code !== 0) {
      const m = r.prazo ? msg('versao.comando-prazo', { comando: p.desc }) : r.erroMsg || msg('versao.comando-falhou', { codigo: r.code, comando: p.desc })
      return { ok: false, saida: cauda(saida), erro: m.texto, erroMsg: m }
    }
  }
  return { ok: true, saida: cauda(saida) }
}

// V1-73 (#291): a lista de mensagens (com código) vai na resposta; PROXIMOS_PASSOS segue sendo os textos em português.
export const PROXIMOS_PASSOS_MSG = [msg('versao.passo-reiniciar'), msg('versao.passo-reload')]
export const PROXIMOS_PASSOS = PROXIMOS_PASSOS_MSG.map((m) => m.texto)
