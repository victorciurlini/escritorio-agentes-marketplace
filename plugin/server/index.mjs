// Escritório de Agentes v2 - servidor local da POC do canal de volta.
// Node puro, sem dependências. Bind só em 127.0.0.1. Estado em memória, por projeto.
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createGithubSync, isSpareCwd } from './github-sync.mjs'
import { criarChecagem, planejar, executar, AtualizarErro, PROXIMOS_PASSOS_MSG, ACOES } from './atualizar.mjs'
import { msg, detalhe, expandir } from './mensagens.mjs'
import { definirIdioma, resolverIdioma, termo } from './idioma.mjs'
import { buildLaunch, resolveClaude, childEnv, EFFORTS_LANCADOR, envHasApiVars, LAUNCH_COOLDOWN_MS, LaunchError, buildKill, killTree, runFile } from './launch.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
// #149: fonte única da versão = plugin.json (cópia instalada: ../.claude-plugin; repositório: ../plugin/.claude-plugin).
const VERSION = (() => {
  for (const rel of [['..', '.claude-plugin', 'plugin.json'], ['..', 'plugin', '.claude-plugin', 'plugin.json']]) {
    try { const v = JSON.parse(fs.readFileSync(path.join(HERE, ...rel), 'utf8')).version; if (typeof v === 'string' && v) return v } catch {}
  }
  return '0.0.0-dev'
})()
// V1-20 (#180): de onde o servidor roda, deduzido do caminho (sem expor o caminho na resposta).
function norm(x) { return String(x).replace(/\\/g, '/').toLowerCase() }
// Marketplace deduzido do cache do Claude Code (.claude/plugins/cache/<mkt>/...); null fora do cache.
function marketplaceDe(dir) {
  const m = /\.claude\/plugins\/cache\/([^/]+)\//i.exec(String(dir).replace(/\\/g, '/') + '/')
  return m ? m[1] : null
}
function canalDe(dir) {
  const d = norm(dir), mkt = marketplaceDe(dir)
  if (mkt) return mkt.toLowerCase() === 'escritorio-local' ? 'dev' : 'marketplace' // escritorio-local é o marketplace local de dev
  if (d.includes('dev-mods') || d.includes('.escritorio-agentes/marketplace')) return 'dev'
  if (path.basename(d) === 'server' && fs.existsSync(path.join(dir, '..', 'plugin', '.claude-plugin', 'plugin.json'))) return 'repositorio'
  return 'desconhecido'
}
// Versão que o Claude Code registra (installed_plugins.json, chaves escritorio-agentes@*); null se faltar ou for inválido.
// Escolha: entrada cujo installPath contém a pasta do plugin em uso; senão a chave do marketplace do canal; senão a primeira.
function versaoRegistrada() {
  try {
    const f = process.env.ESCRITORIO_INSTALLED_PLUGINS_FILE || path.join(os.homedir(), '.claude', 'plugins', 'installed_plugins.json')
    const j = JSON.parse(fs.readFileSync(f, 'utf8'))
    const plugins = j && typeof j.plugins === 'object' && j.plugins ? j.plugins : j
    const keys = Object.keys(plugins || {}).filter((x) => x.startsWith('escritorio-agentes@'))
    const lista = (k) => (Array.isArray(plugins[k]) ? plugins[k] : [plugins[k]]).filter((x) => x && typeof x === 'object')
    const ver = (x) => (x && typeof x.version === 'string' && x.version ? x.version : null)
    const pasta = norm(path.dirname(HERE))
    const casa = (x) => typeof x.installPath === 'string' && x.installPath && (norm(x.installPath).replace(/\/+$/, '') === pasta || pasta.startsWith(norm(x.installPath).replace(/\/+$/, '') + '/'))
    for (const k of keys) { const x = lista(k).find(casa); if (x) return ver(x) } // a instalação que casou, mesmo que não seja a 1ª da chave
    const mkt = marketplaceDe(HERE)
    const k = (mkt && keys.find((x) => x.toLowerCase() === ('escritorio-agentes@' + mkt).toLowerCase())) || keys[0]
    return k ? ver(lista(k)[0]) : null
  } catch { return null }
}
const checarVersao = criarChecagem()
let atualizando = false
const HOST = '127.0.0.1'
const DIR = process.env.ESCRITORIO_DIR || path.join(os.homedir(), '.escritorio-agentes')
// V1-73 (#291): idioma do TERMINAL (console.*): ESCRITORIO_LANG > <pasta de dados>/idioma > sistema. O JSON da API é sempre em português, com código.
definirIdioma(resolverIdioma({ env: process.env, dir: DIR }))
// #159: porta configurável. Regra única (igual no plugin e em tools/sync-pos-merge.mjs):
// 1) env ESCRITORIO_PORT, 2) arquivo <pasta de dados>/porta, 3) 37821. Válida = inteiro de 1024 a 65535.
function resolverPorta() {
  const valida = (v) => { const t = String(v ?? '').trim(); const n = /^\d+$/.test(t) ? Number(t) : NaN; return n >= 1024 && n <= 65535 ? n : null }
  const env = process.env.ESCRITORIO_PORT
  if (env !== undefined && String(env).trim() !== '') {
    const n = valida(env)
    if (n !== null) return n
    console.error(termo('term.porta-env-invalida', { valor: String(env).trim().slice(0, 20) }))
  }
  let arq = null
  try { arq = fs.readFileSync(path.join(DIR, 'porta'), 'utf8') } catch { /* sem arquivo: segue o padrão */ }
  if (arq !== null && arq.trim() !== '') {
    const n = valida(arq)
    if (n !== null) return n
    console.error(termo('term.porta-arquivo-invalida', { arquivo: path.join(DIR, 'porta') }))
  }
  return 37821
}
const PORT = resolverPorta()
const TOKEN_FILE = path.join(DIR, 'token')
const ROLES_FILE = process.env.ESCRITORIO_ROLES_FILE || path.join(DIR, 'roles.json') // { [projectKey]: sessionId } do Gerente de Projeto
const SESSION_TITLES_FILE = process.env.ESCRITORIO_SESSION_TITLES_FILE || path.join(DIR, 'session-titles.json') // V1-86 (#317): { [projectKey]: { [sessionId]: nome } } dado pelo usuário (/escritorio nome ou Nova sessão)
const SESSION_ROLES_FILE = process.env.ESCRITORIO_SESSION_ROLES_FILE || path.join(DIR, 'session-roles.json') // V1-47 (#224): { [projectKey]: [sessionId...] } das sessões marcadas como PO
const PROFILE_ROLES_FILE = process.env.ESCRITORIO_PROFILE_ROLES_FILE || path.join(DIR, 'profile-roles.json') // H7 (#37): { [chave]: papel } fixado pelo usuário
const MAX_BODY = 256 * 1024
const MAX_EVENTS = 500
const SNAPSHOT_EVENTS = 200
// V1-34 (#211): o evento `message` (narração/resposta do agente) tem teto próprio, para o texto não expulsar os demais eventos
// do histórico (MAX_EVENTS e SNAPSHOT_EVENTS valem só para os que NÃO são `message`).
const MAX_MESSAGE_EVENTS = 150
const SNAPSHOT_MESSAGES = 100
const MESSAGE_TEXT_MAX = 2000
const MESSAGE_RACIOCINIO_MAX = 4000 // V1-35 (#212): o raciocínio tem teto próprio
const MAX_AGENTS = 60
const MAX_PROMPTS = 5 // últimos prompts do líder guardados por sessão
const SUB_PROMPT_MAX = 16000, LEADER_PROMPT_MAX = 8000
const minEnv = (name, def) => { const v = process.env[name]; const n = v === undefined || v === '' ? def : Number(v); return Number.isFinite(n) && n >= 0 ? n : def }
const STALE_MS = minEnv('ESCRITORIO_STALE_MIN', 30) * 60000
const TOOL_MAX_MS = minEnv('ESCRITORIO_TOOL_MAX_MIN', 180) * 60000 // V1-23: ferramenta aberta há mais que isso deixa de proteger contra o stale
const AGENT_STALE_MS = minEnv('ESCRITORIO_AGENT_STALE_MIN', 20) * 60000 // sub-agente mudo com a sessão viva; 0 desliga
// V1-53 (#247): sub-agente `esperando` (preso a tarefa em segundo plano dele) não fecha por AGENT_STALE_MS; só acima deste teto (0 desliga o teto)
const ESPERA_MAX_MS = minEnv('ESCRITORIO_ESPERA_MAX_MIN', 120) * 60000
// V1-38 (#215): LT (sessão vinculada a um card) ocioso sem sub-agente/ferramenta/pergunta há mais que isso avisa o GP, uma vez; 0 desliga
const PARADO_MS = Math.round(minEnv('ESCRITORIO_PARADO_SEG', 120) * 1000)
const PARADO_GRUPO_MS = Math.min(60000, Math.round(PARADO_MS / 4)) // LTs que ficam parados nessa janela entram na mesma instrução
const IDLE_EXIT_MS = minEnv('ESCRITORIO_IDLE_EXIT_MIN', 60) * 60000 // 0 desliga

// ---------- token (gerado na 1a execução; nunca vai para log) ----------
// #153 (A2): fora do Windows, pasta 0700 e arquivo 0600, mesmo quando o token já existia (criado antes).
function fixPerms() {
  if (process.platform === 'win32') return
  try { fs.chmodSync(DIR, 0o700) } catch {}
  try { fs.chmodSync(TOKEN_FILE, 0o600) } catch {}
}
function loadToken() {
  try {
    const t = fs.readFileSync(TOKEN_FILE, 'utf8').trim()
    if (t.length >= 32) { fixPerms(); return t }
  } catch {}
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 })
  const t = crypto.randomBytes(32).toString('hex')
  fs.writeFileSync(TOKEN_FILE, t + '\n', { mode: 0o600 })
  fixPerms()
  return t
}
const TOKEN = loadToken()
const TOKEN_BUF = Buffer.from(TOKEN)

function tokenOk(req) {
  const h = String(req.headers.authorization || '')
  if (!h.startsWith('Bearer ')) return false
  const got = Buffer.from(h.slice(7).trim())
  return got.length === TOKEN_BUF.length && crypto.timingSafeEqual(got, TOKEN_BUF)
}

// ---------- Host / Origin (anti DNS-rebinding e CSRF) ----------
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`])
const ORIGINS = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`])
function hostOriginOk(req) {
  if (!HOSTS.has(String(req.headers.host || '').toLowerCase())) return false
  const o = req.headers.origin
  // sem Origin = chamada que não vem de página web (mod, curl): ainda exige token
  if (o !== undefined && !ORIGINS.has(String(o).toLowerCase())) return false
  return true
}

// ---------- tickets de abertura (#269) ----------
// POST /api/abrir (com token) cria um ticket de uso único; GET /abrir/<ticket> (sem token) o troca por um 302 para /office com o
// token só no Location (#token=). Serve a quem não tem navegador acessível ao plugin (WSL, Linux sem desktop). Só em memória.
const TICKET_TTL_MS = Number(process.env.ESCRITORIO_TICKET_TTL_MS) > 0 ? Number(process.env.ESCRITORIO_TICKET_TTL_MS) : 10 * 60 * 1000
const TICKET_MAX = 20
const tickets = new Map() // ticket -> { project, exp } (ordem de inserção = do mais antigo ao mais novo)
function criarTicket(project) {
  const agora = Date.now()
  for (const [t, v] of tickets) if (v.exp <= agora) tickets.delete(t)
  while (tickets.size >= TICKET_MAX) tickets.delete(tickets.keys().next().value)
  const ticket = crypto.randomBytes(16).toString('hex')
  tickets.set(ticket, { project, exp: agora + TICKET_TTL_MS })
  return ticket
}
function usarTicket(ticket) {
  const v = tickets.get(ticket)
  if (!v) return null
  tickets.delete(ticket) // uso único, vencido ou não
  return v.exp > Date.now() ? v : null
}

// ---------- estado em memória ----------
const projects = new Map() // key -> { events, questions:Map, instructions:[], sessions:Map, clients:Set }
function proj(key) {
  let p = projects.get(key)
  if (!p) {
    p = { events: [], questions: new Map(), instructions: [], sessions: new Map(), clients: new Set(), cast: [] }
    projects.set(key, p)
  }
  return p
}
const questionIndex = new Map() // id -> { key, q }
const waiters = new Map() // id -> Set<fn> (long-poll)
let seq = 0
const newId = (p) => `${p}${Date.now().toString(36)}${(++seq).toString(36)}${crypto.randomBytes(3).toString('hex')}`

function broadcast(key, type, data) {
  const p = proj(key)
  const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`
  for (const res of p.clients) {
    try { res.write(msg) } catch {}
  }
}

const MAX_EXPIRES_MS = 24 * 3600 * 1000 // teto do prazo de uma pergunta/permissão (expiresAt)
const clip = (v, n) => (typeof v === 'string' ? v.slice(0, n) : v)
// V1-34 (#211): normaliza o `message` (defesa: o plugin já corta). Nunca registra o texto em log nem grava em disco.
function sanitizeMessage(d) {
  const text = typeof d.text === 'string' ? d.text : ''
  const kind = d.kind === 'resposta' ? 'resposta' : d.kind === 'raciocinio' ? 'raciocinio' : 'narracao'
  const max = kind === 'raciocinio' ? MESSAGE_RACIOCINIO_MAX : MESSAGE_TEXT_MAX
  return { role: 'assistant', kind, text: text.slice(0, max), ...(d.truncated === true || text.length > max ? { truncated: true } : {}) }
}
// Corta o histórico: no máximo MAX_MESSAGE_EVENTS `message` e MAX_EVENTS dos demais, cada grupo expulsando só os seus mais antigos.
function trimEvents(pr) {
  const ev = pr.events
  let nMsg = 0
  for (const e of ev) if (e.type === 'message') nMsg++
  let dropMsg = Math.max(0, nMsg - MAX_MESSAGE_EVENTS)
  let dropOther = Math.max(0, ev.length - nMsg - MAX_EVENTS)
  if (!dropMsg && !dropOther) return
  pr.events = ev.filter((e) => {
    if (e.type === 'message') { if (dropMsg > 0) { dropMsg--; return false } return true }
    if (dropOther > 0) { dropOther--; return false }
    return true
  })
}
// Snapshot do SSE: os últimos SNAPSHOT_EVENTS eventos comuns mais as últimas SNAPSHOT_MESSAGES mensagens, na ordem original.
function snapshotEvents(pr) {
  let o = SNAPSHOT_EVENTS, m = SNAPSHOT_MESSAGES
  const out = []
  for (let i = pr.events.length - 1; i >= 0; i--) {
    const e = pr.events[i]
    if (e.type === 'message') { if (m > 0) { m--; out.push(e) } } else if (o > 0) { o--; out.push(e) }
    if (o <= 0 && m <= 0) break
  }
  return out.reverse()
}
const validKey = (k) => typeof k === 'string' && /^[a-zA-Z0-9._-]{1,120}$/.test(k)

function publicQuestion(q) {
  return { id: q.id, project: q.project, session: q.session, agentId: q.agentId, kind: q.kind, tool: q.tool, target: q.target, toolUseId: q.toolUseId, title: q.title, questions: q.questions, options: q.options, files: q.files, status: q.status, answers: q.answers, answeredBy: q.answeredBy, createdAt: q.createdAt, answeredAt: q.answeredAt, expiresAt: q.expiresAt, recommended: q.recommended, context: q.context, allowFreeText: q.allowFreeText, onlyInApp: q.onlyInApp === true, appLink: q.appLink || null, novaSessao: q.novaSessao === true, sessaoTitulo: q.sessaoTitulo || '' }
}

// V1-18 (#178): fecha uma pergunta pendente (resposta de quem não passou pelo POST /api/answers) e acorda o long-poll.
function closeQuestion(key, q, by, answers) {
  if (q.status !== 'pending') return false
  q.status = 'answered'; q.answers = answers; q.answeredBy = by; q.answeredAt = Date.now()
  broadcast(key, 'answer', publicQuestion(q))
  for (const f of [...(waiters.get(q.id) || [])]) f()
  return true
}
// `waiting` pendentes da sessão: um novo substitui o anterior ('superseded'); o prompt do usuário ou o fim da sessão fecham ('chat').
function closeWaiting(key, pr, session, by, exceptId) {
  let n = 0
  if (!session) return n
  for (const q of pr.questions.values()) if (q.kind === 'waiting' && q.session === session && q.id !== exceptId && closeQuestion(key, q, by, {})) n++
  return n
}

// ---------- papéis (Gerente de Projeto) ----------
// No máximo 1 Gerente por projeto. Persiste em roles.json; o papel vale para a sessão (id) e sobrevive ao reinício do servidor.
const roles = new Map() // projectKey -> sessionId do Gerente
function loadRoles() {
  try {
    const o = JSON.parse(fs.readFileSync(ROLES_FILE, 'utf8'))
    if (o && typeof o === 'object' && !Array.isArray(o)) for (const [k, v] of Object.entries(o)) if (validKey(k) && typeof v === 'string' && v) roles.set(k, v.slice(0, 80))
  } catch {} // ausente ou corrompido: começa sem Gerente
}
function saveRoles() {
  try {
    fs.mkdirSync(path.dirname(ROLES_FILE), { recursive: true })
    const tmp = `${ROLES_FILE}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(roles), null, 2) + '\n', { mode: 0o600 })
    fs.renameSync(tmp, ROLES_FILE) // gravação atômica
  } catch (e) { console.error(termo('term.roles-nao-gravado', { detalhe: e.message })) }
}
// V1-47 (#224): sessões PO. Vários por projeto; persistem em session-roles.json (o roles.json segue só com o Gerente, formato antigo).
const MAX_PO_SESSIONS = 200 // teto de entradas no total: ao passar, as mais antigas saem
const poRoles = new Map() // projectKey -> Set de sessionId (ordem de inserção = ordem de marcação)
const poTotal = () => { let n = 0; for (const set of poRoles.values()) n += set.size; return n }
function loadSessionRoles() {
  try {
    const o = JSON.parse(fs.readFileSync(SESSION_ROLES_FILE, 'utf8'))
    if (o && typeof o === 'object' && !Array.isArray(o)) for (const [k, v] of Object.entries(o)) {
      if (!validKey(k) || !Array.isArray(v)) continue
      for (const id of v) if (typeof id === 'string' && id && poTotal() < MAX_PO_SESSIONS) { if (!poRoles.has(k)) poRoles.set(k, new Set()); poRoles.get(k).add(id.slice(0, 80)) }
    }
  } catch {} // ausente ou corrompido: começa sem POs
}
function saveSessionRoles() {
  try {
    fs.mkdirSync(path.dirname(SESSION_ROLES_FILE), { recursive: true })
    const tmp = `${SESSION_ROLES_FILE}.${process.pid}.tmp`
    const o = {}
    for (const [k, set] of poRoles) if (set.size) o[k] = [...set]
    fs.writeFileSync(tmp, JSON.stringify(o, null, 2) + '\n', { mode: 0o600 })
    fs.renameSync(tmp, SESSION_ROLES_FILE) // gravação atômica
  } catch (e) { console.error(termo('term.session-roles-nao-gravado', { detalhe: e.message })) }
}
loadRoles()
loadSessionRoles()
// V1-86 (#317): nome da sessão dado pelo usuário. Vence o title do session.start; persiste em session-titles.json (o formato do session-roles.json não muda).
const MAX_SESSION_TITLES = 500 // teto de entradas no total: ao passar, as mais antigas saem
const MAX_TITLE_LEN = 60
const sessionTitles = new Map() // projectKey -> Map(sessionId -> nome), ordem de inserção = ordem de definição
const titlesTotal = () => { let n = 0; for (const m of sessionTitles.values()) n += m.size; return n }
// Saneia: tira controle e quebras, colapsa espaços, corta em 60. Vazio = ''. Não texto = null.
function cleanTitle(v) {
  if (typeof v !== 'string') return null
  return Array.from(v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, MAX_TITLE_LEN).join('').trim()
}
function loadSessionTitles() {
  try {
    const o = JSON.parse(fs.readFileSync(SESSION_TITLES_FILE, 'utf8'))
    if (o && typeof o === 'object' && !Array.isArray(o)) for (const [k, v] of Object.entries(o)) {
      if (!validKey(k) || !v || typeof v !== 'object' || Array.isArray(v)) continue
      for (const [id, t] of Object.entries(v)) {
        const c = cleanTitle(t)
        if (id && id.length <= 80 && c && titlesTotal() < MAX_SESSION_TITLES) { if (!sessionTitles.has(k)) sessionTitles.set(k, new Map()); sessionTitles.get(k).set(id, c) }
      }
    }
  } catch {} // ausente ou corrompido: começa sem nomes
}
function saveSessionTitles() {
  try {
    fs.mkdirSync(path.dirname(SESSION_TITLES_FILE), { recursive: true })
    const tmp = `${SESSION_TITLES_FILE}.${process.pid}.tmp`
    const o = {}
    for (const [k, m] of sessionTitles) if (m.size) o[k] = Object.fromEntries(m)
    fs.writeFileSync(tmp, JSON.stringify(o, null, 2) + '\n', { mode: 0o600 })
    fs.renameSync(tmp, SESSION_TITLES_FILE) // gravação atômica
  } catch (e) { console.error(termo('term.session-titles-nao-gravado', { detalhe: e.message })) }
}
// Define (título vazio = limpa). Devolve o nome vigente ('' = sem nome) e grava em disco.
function setSessionTitle(key, id, title) {
  let m = sessionTitles.get(key)
  if (!title) {
    if (m && m.delete(id)) { if (!m.size) sessionTitles.delete(key); saveSessionTitles() }
    return ''
  }
  if (!m) { m = new Map(); sessionTitles.set(key, m) }
  m.delete(id); m.set(id, title) // reinserir move para o fim (mais recente)
  while (titlesTotal() > MAX_SESSION_TITLES) { // descarta a entrada mais antiga
    const [k, mm] = sessionTitles.entries().next().value
    mm.delete(mm.keys().next().value)
    if (!mm.size) sessionTitles.delete(k)
  }
  saveSessionTitles()
  return title
}
const titleOf = (key, id) => (sessionTitles.get(key) && sessionTitles.get(key).get(id)) || ''
loadSessionTitles()
const isPo = (key, id) => !!(poRoles.get(key) && poRoles.get(key).has(id))
const roleOf = (key, id) => (roles.get(key) === id ? 'manager' : isPo(key, id) ? 'po' : 'lead')
function addPo(key, id) {
  if (!poRoles.has(key)) poRoles.set(key, new Set())
  poRoles.get(key).add(id)
  while (poTotal() > MAX_PO_SESSIONS) { // descarta a entrada mais antiga (primeiro projeto, primeiro id)
    const [k, set] = poRoles.entries().next().value
    set.delete(set.values().next().value)
    if (!set.size) poRoles.delete(k)
  }
}
function delPo(key, id) {
  const set = poRoles.get(key)
  if (!set || !set.delete(id)) return false
  if (!set.size) poRoles.delete(key)
  return true
}
// Promove a manager ou po, ou rebaixa a lead, e grava o roles.json (Gerente) e o session-roles.json (POs). O Gerente anterior do projeto é rebaixado.
// Promover a GP tira o PO; `lead` tira os dois; `po` tira o GP (se for o dele). Vários POs por projeto.
// Devolve as sessões afetadas, a da própria troca primeiro e a rebaixada depois: o chamador as transmite por SSE nessa ordem
// (o escritório recebe a promoção antes e já põe a rebaixada na mesa que a promovida liberou).
function setRole(key, id, role) {
  const pr = projects.get(key)
  const was = roles.get(key)
  const out = []
  const me = pr ? pr.sessions.get(id) : null
  let gpMudou = false, poMudou = false
  if (role === 'manager') {
    if (was === id) return out
    roles.set(key, id); gpMudou = true
    if (delPo(key, id)) poMudou = true
    if (me) out.push(me)
    const prev = was && pr ? pr.sessions.get(was) : null
    if (prev) out.push(prev)
  } else if (role === 'po') {
    if (was !== id && isPo(key, id)) return out
    if (was === id) { roles.delete(key); gpMudou = true }
    addPo(key, id); poMudou = true
    if (me) out.push(me)
  } else {
    if (was === id) { roles.delete(key); gpMudou = true }
    if (delPo(key, id)) poMudou = true
    if (!gpMudou && !poMudou) return out
    if (me) out.push(me)
  }
  if (gpMudou) saveRoles()
  if (poMudou) saveSessionRoles()
  return out
}

// ---------- papéis fixados pelo usuário (H7, #37) ----------
// Chave (profile cru ou subagentType, minúscula) -> papel. Persiste em profile-roles.json (o roles.json já guarda o Gerente de Projeto).
const ACCEPTED_ROLES = ['frontend', 'backend', 'techlead', 'architect', 'research', 'qa', 'devops'] // ids de CONFIG.ROLES, exceto 'manager' e 'po' (papéis de sessão, não de sub-agente)
const PROFILE_ROLE_KEY_RE = /^[a-z0-9][a-z0-9._:*-]{0,79}$/
const MAX_PROFILE_ROLES = 200
const profileRoles = new Map()
function loadProfileRoles() {
  try {
    const o = JSON.parse(fs.readFileSync(PROFILE_ROLES_FILE, 'utf8'))
    if (o && typeof o === 'object' && !Array.isArray(o)) for (const [k, v] of Object.entries(o)) if (PROFILE_ROLE_KEY_RE.test(k) && ACCEPTED_ROLES.includes(v) && profileRoles.size < MAX_PROFILE_ROLES) profileRoles.set(k, v)
  } catch {} // ausente ou corrompido: tabela vazia
}
function saveProfileRoles() {
  fs.mkdirSync(path.dirname(PROFILE_ROLES_FILE), { recursive: true })
  const tmp = `${PROFILE_ROLES_FILE}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(profileRoles), null, 2) + '\n', { mode: 0o600 })
  fs.renameSync(tmp, PROFILE_ROLES_FILE) // gravação atômica
}
loadProfileRoles()
const profileRolesObj = () => Object.fromEntries(profileRoles)

// ---------- elenco disponível (H8, #38) ----------
// Perfis de agentes (.md) que o plugin leu no session.start. Em memória, por projeto; o plugin reenvia a cada sessão.
const CAST_SOURCES = ['projeto', 'usuario', 'plugin']
const MAX_CAST = 100
const MAX_CAST_TOOLS = 40
function cleanCast(list) {
  const out = []
  if (!Array.isArray(list)) return out
  const seen = new Set()
  for (const e of list) {
    if (out.length >= MAX_CAST) break
    if (!e || typeof e !== 'object' || Array.isArray(e)) continue
    const name = typeof e.name === 'string' ? e.name.trim().slice(0, 80) : ''
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(name) || seen.has(name.toLowerCase())) continue
    seen.add(name.toLowerCase())
    const toolsList = Array.isArray(e.tools) ? e.tools.filter((t) => typeof t === 'string' && t.trim()).slice(0, MAX_CAST_TOOLS).map((t) => t.trim().slice(0, 60)) : []
    const tools = toolsList.length ? toolsList : null // null = tools ausente ou vazia (herda tudo)
    out.push({
      name,
      description: typeof e.description === 'string' ? e.description.trim().slice(0, 400) : '',
      model: typeof e.model === 'string' ? e.model.trim().slice(0, 60) : '',
      tools,
      source: CAST_SOURCES.includes(e.source) ? e.source : 'plugin',
      role: ACCEPTED_ROLES.includes(e.role) ? e.role : null,
    })
  }
  return out
}

// ---------- sessões ----------
const numOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
// V1-23 (#188): ferramentas abertas (tool.start sem tool.end de mesmo callId), por sessão (s._tools: chave agentId|callId).
function openToolOf(s, agentId, now) {
  let best = null
  if (!s._tools) return null
  for (const t of s._tools.values()) {
    if ((t.agentId || null) !== (agentId || null) || (TOOL_MAX_MS > 0 && now - t.since > TOOL_MAX_MS)) continue
    if (!best || t.since < best.since) best = t
  }
  return best ? { name: best.name, target: best.target, since: best.since } : null
}
// V1-23: o fim do turno (turn.end) ou um prompt novo do líder significa que as ferramentas dele já devolveram (ex.: Esc não emite tool.end); os subs ficam intactos
function clearLeaderTools(s) { if (s._tools) for (const [k, t] of s._tools) if (!t.agentId) s._tools.delete(k) }
function hasOpenTool(s, now) { return !!s._tools && [...s._tools.values()].some((t) => TOOL_MAX_MS <= 0 || now - t.since <= TOOL_MAX_MS) }
// V1-53 (#247): comandos do líder em segundo plano (session.background); acima de TOOL_MAX_MS o valor é ignorado (teto de segurança)
function segundoPlanoDe(s, now) { return s.segundoPlano > 0 && !(TOOL_MAX_MS > 0 && now - (s.segundoPlanoTs || 0) > TOOL_MAX_MS) ? s.segundoPlano : 0 }
function publicSession(s) {
  const now = Date.now()
  return { id: s.id, launched: launched.has(s.id), ...(launched.get(s.id)?.modelRequested ? { modelRequested: launched.get(s.id).modelRequested } : {}), ...(launched.get(s.id)?.effortRequested ? { effortRequested: launched.get(s.id).effortRequested } : {}), ...(s.effort ? { effort: s.effort } : {}), role: roleOf(s.project, s.id), model: s.model || null, cwd: s.cwd || null, title: s.title || null, ...(typeof s.compactVia === 'string' ? { compactVia: s.compactVia } : {}), startedAt: s.startedAt, lastTs: s.lastTs, idle: s.idle, paradoDesde: s.paradoDesde || null, segundoPlano: segundoPlanoDe(s, now), stale: isStale(s, now), ended: s.ended, context: s.context, tool: openToolOf(s, null, now), agents: s.agents.map(({ _ts, endReason: _er, ...a }) => ({ ...a, tool: openToolOf(s, a.agentId, now) })), prompts: s.prompts.map((p) => ({ ...p })) }
}
function isStale(s, now) { return !s.ended && STALE_MS > 0 && now - s.lastTs > STALE_MS && !hasOpenTool(s, now) }
function broadcastSession(key, s) { broadcast(key, 'session', { session: publicSession(s) }) }

// V1-88 (#319): tentativas de entrega de uma instrução cujo $.prompt.submit foi recusado pelo host (a 3ª falha a marca `failed`)
const INSTRUCAO_TENTATIVAS = 3
function confirmarInstrucao(pr, ev) {
  const d = ev.data || {}
  const ins = pr.instructions.find((x) => x.id === String(d.id || '') && (x.session || x.deliveredTo) === ev.session)
  if (!ins || ins.status !== 'delivered') return
  if (ev.type === 'instruction.accepted') { ins.acceptedAt = ev.ts; broadcast(ev.project, 'instruction', ins); return }
  ins.attempts = (ins.attempts || 0) + 1
  ins.error = clip(String(d.motivo || 'falha ao enviar o prompt à sessão'), 200)
  if (ins.attempts < INSTRUCAO_TENTATIVAS) { ins.status = 'queued'; delete ins.deliveredAt; delete ins.deliveredTo } // o próximo poll tenta de novo
  else ins.status = 'failed'
  broadcast(ev.project, 'instruction', ins)
}
// o prompt `source: instruction` da sessão marca startedAt na instrução entregue dela (casa pelo texto; senão, a mais antiga sem startedAt)
function marcarInstrucaoIniciada(pr, ev) {
  const full = String((ev.data && (ev.data.full || ev.data.text)) || '').trim()
  const abertas = pr.instructions.filter((x) => (x.session || x.deliveredTo) === ev.session && x.status === 'delivered' && !x.startedAt && !x.text.startsWith('/')) // comandos (/compact, /model...) o plugin executa sem prompt
  const ins = abertas.find((x) => x.text.trim() === full) || abertas.find((x) => full && x.text.trim().startsWith(full.slice(0, 200))) || abertas[0]
  if (!ins) return
  ins.startedAt = ev.ts
  broadcast(ev.project, 'instruction', ins)
}

// Aplica um evento ao estado da sessão; devolve a sessão.
const ROLE_RE = /^[a-z_-]{1,20}$/
const ROLE_SOURCES = ['declared', 'profile', 'table', 'heuristic', 'user']
function applyEvent(pr, ev) {
  if (!ev.session) return null
  let s = pr.sessions.get(ev.session)
  if (!s) {
    s = { id: ev.session, project: ev.project, model: null, cwd: null, title: titleOf(ev.project, ev.session) || null, startedAt: ev.ts, lastTs: ev.ts, idle: false, stale: false, ended: false, context: null, agents: [], prompts: [] }
    pr.sessions.set(ev.session, s)
  }
  const d = ev.data
  const sub = !!ev.agentId // evento de sub-agente não mexe em modelo/ociosidade/contexto da sessão
  s.lastTs = ev.ts
  s.stale = false
  if (ev.agentId) { const ag = s.agents.find((x) => x.agentId === ev.agentId); if (ag) { ag._ts = ev.ts; if (ev.type !== 'agent.wait' && ev.type !== 'message') delete ag.esperando } } // V1-53: evento novo do sub o tira da espera; V1-77 (#299): `message` (só texto) não, o agent.report chega antes do fim da conversa
  if (!sub && typeof d.model === 'string' && d.model) s.model = clip(d.model, 80)
  const ctx = (o) => (o && numOrNull(o.used) !== null && numOrNull(o.max) !== null ? { used: o.used, max: o.max } : null)
  switch (ev.type) {
    case 'session.start':
      s.ended = false; s.idle = true; s.startedAt = ev.ts
      if (typeof d.cwd === 'string') s.cwd = clip(d.cwd, 400)
      if (typeof d.title === 'string' && !titleOf(s.project, s.id)) s.title = clip(d.title, 120) // o nome do usuário (V1-86) vence o do host
      // V1-30 (#206): por onde a sessão compacta ('session' | 'command' | ''); ausente (plugin antigo) = desconhecido, a UI mantém o comportamento atual
      if (!sub && 'compactVia' in d) { if (d.compactVia === 'session' || d.compactVia === 'command' || d.compactVia === '') s.compactVia = d.compactVia; else delete d.compactVia }
      if (ctx(d.context) || ctx(d)) s.context = ctx(d.context) || ctx(d)
      break
    // V1-30 (#206): o /compact falhou pelo command.run por motivo que não é prazo nem veto (o host recusou ou nada foi compactado): esta sessão não compacta pelo escritório
    case 'command.result': if (!sub && d.command === 'compact' && d.ok === false && d.unsupported === true) s.compactVia = ''; break
    case 'session.end': s.ended = true; if (s._tools) s._tools.clear(); break
    case 'prompt':
      if (!sub) { s.idle = false; clearLeaderTools(s) }
      if (!sub && d.source === 'instruction') marcarInstrucaoIniciada(pr, ev) // V1-88 (#319): a sessão abriu um turno com a instrução do escritório
      s.ended = false
      // O texto completo fica só no estado da sessão (os eventos levam só o resumo).
      if (!sub && typeof d.full === 'string' && d.full) {
        const text = clip(d.full, LEADER_PROMPT_MAX)
        s.prompts.push({ ts: ev.ts, text, source: d.source === 'instruction' || d.source === 'sistema' ? d.source : 'user', truncated: d.promptTruncated === true || d.full.length > LEADER_PROMPT_MAX })
        if (s.prompts.length > MAX_PROMPTS) s.prompts.splice(0, s.prompts.length - MAX_PROMPTS)
      }
      break
    case 'tool.start':
      if (!sub) s.idle = false
      s.ended = false
      if (typeof d.callId === 'string' && d.callId) {
        if (!s._tools) s._tools = new Map()
        if (s._tools.size < 200) s._tools.set((ev.agentId || '') + '|' + d.callId, { agentId: ev.agentId || null, name: clip(String(d.tool || ''), 60), target: clip(String(d.target || ''), 160), since: ev.ts })
      }
      break
    case 'tool.end': if (s._tools && typeof d.callId === 'string') s._tools.delete((ev.agentId || '') + '|' + d.callId); break
    // V1-88 (#319): "entregue ao plugin" (delivered) não prova que a sessão recebeu o prompt. O plugin confirma o $.prompt.submit (accepted) ou
    // avisa a recusa (failed): a instrução volta à fila até INSTRUCAO_TENTATIVAS e então fica `failed`, visível ao usuário (reenviar).
    case 'instruction.accepted': case 'instruction.failed': if (!sub) confirmarInstrucao(pr, ev); break
    case 'turn.end': if (!sub) { s.idle = true; clearLeaderTools(s); if (ctx(d.context) || ctx(d)) s.context = ctx(d.context) || ctx(d) } break
    case 'context': if (!sub && (ctx(d.context) || ctx(d))) s.context = ctx(d.context) || ctx(d); break
    case 'agent.start': {
      const id = clip(String(d.agentId || ev.agentId || ''), 80)
      if (!id) break
      let a = s.agents.find((x) => x.agentId === id)
      if (!a) { a = { agentId: id, subagentType: '', description: '', model: null, running: true }; s.agents.push(a) }
      a.subagentType = clip(String(d.subagentType || ''), 60)
      a.description = clip(String(d.description || ''), 120)
      a.model = typeof d.model === 'string' ? clip(d.model, 80) : a.model
      // H2 (#31): papel declarado pelo plugin. Valor inválido vira null (sem 400); o sanitizado volta ao evento (SSE).
      // H4 (#34): modelo pedido pelo líder (string curta ou null); o efetivo continua em `model`.
      if ('modelRequested' in d) a.modelRequested = d.modelRequested = typeof d.modelRequested === 'string' && d.modelRequested.trim() ? clip(d.modelRequested.trim(), 80) : null
      if ('role' in d) a.role = d.role = typeof d.role === 'string' && ROLE_RE.test(d.role) ? d.role : null
      if ('roleSource' in d) a.roleSource = d.roleSource = ROLE_SOURCES.includes(d.roleSource) ? d.roleSource : null
      if ('profile' in d) a.profile = d.profile = typeof d.profile === 'string' && d.profile.trim() ? clip(d.profile.trim(), 60) : null
      if (typeof d.prompt === 'string' && d.prompt) { a.prompt = clip(d.prompt, SUB_PROMPT_MAX); a.promptTruncated = d.promptTruncated === true || d.prompt.length > SUB_PROMPT_MAX }
      a.running = true; a._ts = ev.ts
      if (s.agents.length > MAX_AGENTS) { const i = s.agents.findIndex((x) => !x.running); s.agents.splice(i >= 0 ? i : 0, 1) }
      break
    }
    // V1-53 (#247): o sub encerrou o turno mas segue preso a tarefa em segundo plano dele: continua vivo, marcado `esperando`
    case 'agent.wait': {
      const id = clip(String(d.agentId || ev.agentId || ''), 80)
      const a = s.agents.find((x) => x.agentId === id)
      if (a && a.running) { a.esperando = true; a._ts = ev.ts }
      break
    }
    case 'session.effort': // V1-57 (#256): effort efetivo da sessão principal (lista fechada; fora dela, ignora)
      if (!sub && typeof d.effort === 'string' && EFFORTS_LANCADOR.includes(d.effort)) s.effort = d.effort
      break
    // V1-53 (#247): quantos comandos próprios do líder rodam em segundo plano (só o número, nunca o texto do comando)
    case 'session.background':
      if (!sub) { const n = Number(d.n); s.segundoPlano = Number.isFinite(n) ? Math.max(0, Math.min(50, Math.trunc(n))) : 0; s.segundoPlanoTs = ev.ts; d.n = s.segundoPlano }
      break
    case 'agent.end': {
      const id = clip(String(d.agentId || ev.agentId || ''), 80)
      const a = s.agents.find((x) => x.agentId === id)
      if (a) { a.running = false; a.endReason = 'end'; delete a.esperando }
      if (s._tools) for (const [k, t] of s._tools) if (t.agentId === id) s._tools.delete(k)
      break
    }
  }
  return s
}

// Fecha sub-agentes que ficaram 'running' (fim perdido): marca running:false e emite agent.end
// sintético (o LiveDriver do escritório remove o sub-agente por ele).
function closeAgents(key, pr, s, pred, reason) {
  let n = 0
  for (const a of s.agents) {
    if (!a.running || !pred(a)) continue
    a.running = false; a.endReason = reason; delete a.esperando; n++
    if (s._tools) for (const [k, t] of s._tools) if (t.agentId === a.agentId) s._tools.delete(k)
    const ev = { id: newId('e'), project: key, session: s.id, type: 'agent.end', ts: Date.now(), agentId: a.agentId, data: { agentId: a.agentId, ok: false, reason } }
    pr.events.push(ev)
    broadcast(key, 'event', ev)
  }
  trimEvents(pr)
  if (n) broadcastSession(key, s)
  return n
}

function forgetSession(key, id) {
  const pr = projects.get(key)
  if (!pr || !pr.sessions.has(id)) return false
  pr.sessions.delete(id)
  if (titleOf(key, id)) setSessionTitle(key, id, '')
  pr.events = pr.events.filter((e) => e.session !== id)
  for (const [qid, q] of pr.questions) if (q.session === id) pr.questions.delete(qid)
  broadcast(key, 'session', { session: { id, forgotten: true } })
  return true
}

// L6 (#145): retomada encadeada. O command.result do /compact (com o instructionId) decide: ok enfileira o `resume` como instrução
// comum para a mesma sessão, UMA vez (um evento repetido não duplica); erro não enfileira nada. O timer do plugin a entrega em ~1 s.
function chainResume(key, pr, ev) {
  const d = ev.data
  const ins = d && typeof d.instructionId === 'string' ? pr.instructions.find((x) => x.id === d.instructionId) : null
  if (!ins || !ins.resume || ins.resumeHandled) return
  ins.resumeHandled = true
  if (d.ok !== true) return
  const next = { id: newId('i'), project: key, session: ev.session || ins.deliveredTo || ins.session, text: ins.resume, kind: 'resume', after: ins.id, status: 'queued', createdAt: Date.now() }
  pr.instructions.push(next)
  broadcast(key, 'instruction', next)
}

// ---------- V1-38 (#215): LT parado ----------
// "LT" = sessão vinculada a um card (/card <N>) que não é o GP nem PO. Parado = ociosa, sem sub-agente vivo, sem ferramenta aberta e sem pergunta/decisão aberta.
// Só marca (selo `paradoDesde`) e avisa o GP uma vez por período parado; nada é arquivado nem encerrado. Sem texto de prompt ou token em log.
function paradoElegivel(key, pr, s, now) {
  if (s.ended || !s.idle || roleOf(key, s.id) !== 'lead') return false
  if (s.agents.some((a) => a.running) || hasOpenTool(s, now) || segundoPlanoDe(s, now) > 0) return false
  for (const q of pr.questions.values()) if (q.session === s.id && q.status === 'pending') return false
  return !!sync.cardOfSession(key, s.id)
}
// Marca ou limpa o `paradoDesde` da sessão; devolve true se mudou. `ts` = instante do turn.end quando a chamada vem de um evento.
function refreshParado(key, pr, s, now, ts) {
  if (PARADO_MS <= 0) return false
  const ok = paradoElegivel(key, pr, s, now)
  if (ok && !s.paradoDesde) { s.paradoDesde = ts || now; s._paradoAvisado = false; return true }
  if (!ok && s.paradoDesde) { s.paradoDesde = null; s._paradoAvisado = false; return true }
  return false
}
const hhmm = (ts) => new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
// Enfileira UMA instrução para o GP com todos os LTs parados vencidos; a janela de agrupamento começa quando o primeiro vence.
function avisarParados(key, pr, now) {
  const due = [...pr.sessions.values()].filter((s) => s.paradoDesde && !s._paradoAvisado && now - s.paradoDesde >= PARADO_MS)
  if (!due.length) return
  const first = Math.min(...due.map((s) => s.paradoDesde))
  if (now - first < PARADO_MS + PARADO_GRUPO_MS) return
  const gpId = roles.get(key)
  const gp = gpId ? pr.sessions.get(gpId) : null
  for (const s of due) s._paradoAvisado = true // uma vez por período, com ou sem GP vivo
  if (!gp || gp.ended || isStale(gp, now)) return
  const nome = (s) => (s.title ? clip(s.title, 60) : s.id.slice(0, 8))
  const desc = (s) => { const c = sync.cardOfSession(key, s.id); return `${nome(s)}${c && c.number ? ` (card #${c.number})` : ''}` }
  due.sort((a, b) => a.paradoDesde - b.paradoDesde)
  const text = due.length === 1
    ? `📋 Escritório: o LT ${desc(due[0])} está parado sem sub-agente desde ${hhmm(due[0].paradoDesde)}. Se o card não tem mais nada a fazer, dispense-o.`
    : `📋 Escritório: ${due.length} LTs estão parados sem sub-agente: ${due.map((s) => `${desc(s)} desde ${hhmm(s.paradoDesde)}`).join('; ')}. Se os cards não têm mais nada a fazer, dispense-os.`
  const ins = { id: newId('i'), project: key, session: gp.id, text: clip(text, 8000), status: 'queued', createdAt: now }
  pr.instructions.push(ins)
  broadcast(key, 'instruction', ins)
}

// ---------- ciclo de vida: stale e auto-encerramento ----------
let idleSince = Date.now()
function lifecycleTick() {
  const now = Date.now()
  let live = false, viewers = 0
  for (const [key, pr] of projects) {
    viewers += pr.clients.size
    for (const s of pr.sessions.values()) {
      const st = isStale(s, now)
      if (st !== s.stale) { s.stale = st; broadcastSession(key, s) }
      // V1-53: sub `esperando` só fecha acima de ESPERA_MAX_MS; os demais seguem AGENT_STALE_MS
      if ((AGENT_STALE_MS > 0 || ESPERA_MAX_MS > 0) && !s.ended && !s.stale) closeAgents(key, pr, s, (a) => { const lim = a.esperando ? ESPERA_MAX_MS : AGENT_STALE_MS; return lim > 0 && now - (a._ts || s.startedAt) > lim && !openToolOf(s, a.agentId, now) }, 'stale')
      if (!s.ended && !s.stale) live = true
      if (refreshParado(key, pr, s, now)) broadcastSession(key, s)
    }
    avisarParados(key, pr, now)
  }
  if (live || viewers > 0) idleSince = now
  else if (IDLE_EXIT_MS > 0 && now - idleSince >= IDLE_EXIT_MS) process.exit(0)
}
const tickMs = Math.max(50, Math.min(10000, (IDLE_EXIT_MS > 0 || STALE_MS > 0 || PARADO_MS > 0 ? Math.min(IDLE_EXIT_MS || Infinity, STALE_MS || Infinity, PARADO_MS || Infinity) : 10000) / 4))
setInterval(lifecycleTick, tickMs).unref()

// ---------- GitHub Projects (quadro Kanban): ver server/github-sync.mjs ----------
const sync = createGithubSync({
  dir: DIR,
  broadcast,
  projectInfo(key) {
    const pr = projects.get(key)
    if (!pr) return { cwds: [], viewers: 0, liveSessions: 0, sessions: [] }
    const now = Date.now()
    const ss = [...pr.sessions.values()].filter((s) => !s.ended)
    return { cwds: ss.map((s) => s.cwd).filter((c) => c && !isSpareCwd(c)), viewers: pr.clients.size, liveSessions: ss.filter((s) => !isStale(s, now)).length, sessions: [...pr.sessions.values()].map((s) => ({ id: s.id, ended: !!s.ended, stale: isStale(s, now) })) }
  },
})

// ---------- lançador de sessões (L1, #124) ----------
// Só a rota POST /api/sessions/launch cria sessão (um clique humano no escritório). Sem agendamento, retry ou evento que dispare.
const LAUNCH_DRYRUN = process.env.ESCRITORIO_LAUNCH_DRYRUN === '1'
// #151 (D3): o lançador (Nova sessão / Forçar encerramento) só existe no Windows. ESCRITORIO_LAUNCH=0 desliga e =1 liga (só para teste); em dry-run (testes) a capacidade é true.
const LAUNCH_CAP = process.env.ESCRITORIO_LAUNCH === '0' ? false : process.env.ESCRITORIO_LAUNCH === '1' ? true : (process.platform === 'win32' || LAUNCH_DRYRUN)
const launched = new Map() // sessionId lançada pelo escritório -> { pid, project, name, at } (para o L3: encerrar à força)
const DRYRUN_FAKE_PID = 4194300 // só para o dry-run calcular `taskkill /T /F /PID <pid>`; nunca é executado
const lastLaunch = new Map() // projeto -> epoch ms do último lançamento (limite de 1 a cada 5 s)
const isDir = (d) => { try { return fs.statSync(d).isDirectory() } catch { return false } }
// Pastas conhecidas de um projeto: cwds das sessões vivas (mais recentes primeiro) e o cwds.json que o servidor persiste. Nunca um caminho vindo do cliente.
function knownCwds(key) {
  const out = []
  const pr = projects.get(key)
  if (pr) for (const s of [...pr.sessions.values()].sort((a, b) => b.lastTs - a.lastTs)) if (!s.ended && s.cwd && !isSpareCwd(s.cwd)) out.push(s.cwd)
  try {
    const j = JSON.parse(fs.readFileSync(path.join(DIR, 'cwds.json'), 'utf8'))
    if (j && Array.isArray(j[key])) for (const c of j[key]) if (typeof c === 'string' && c && !isSpareCwd(c)) out.push(c)
  } catch {}
  return out
}
// L3 (#126): encerrar a sessão lançada. Só vale para sessões do Map `launched` (as que o próprio escritório abriu).
const ENDED_REASON = 'killed'
function markEnded(key, id, reason) {
  const pr = projects.get(key)
  const s = pr ? pr.sessions.get(id) : null
  if (pr) pr.instructions = pr.instructions.filter((x) => !(x.session === id && x.status === 'queued')) // o /exit pendente não tem mais destino
  if (!s) return false
  if (!s.ended) {
    const ev = { id: newId('e'), project: key, session: id, type: 'session.end', ts: Date.now(), agentId: null, data: { reason } }
    applyEvent(pr, ev)
    pr.events.push(ev)
    trimEvents(pr)
    broadcast(key, 'event', ev)
    closeAgents(key, pr, s, () => true, reason)
    closeWaiting(key, pr, id, 'chat')
  }
  broadcastSession(key, s)
  return true
}
const launchCwd = (key) => knownCwds(key).find(isDir) || null
function launchProjects() {
  const keys = new Set(projects.keys())
  try { const j = JSON.parse(fs.readFileSync(path.join(DIR, 'cwds.json'), 'utf8')); if (j && typeof j === 'object') for (const k of Object.keys(j)) keys.add(k) } catch {}
  return [...keys].filter((k) => validKey(k) && launchCwd(k)).sort().map((k) => ({ key: k, folder: path.basename(launchCwd(k)) }))
}

// ---------- helpers HTTP ----------
function send(res, code, obj, extra = {}) {
  const body = JSON.stringify(expandir(obj)) // V1-73 (#291): mensagem do catálogo vira texto + <campo>Code + <campo>Params
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra })
  res.end(body)
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0, over = false
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > MAX_BODY) over = true // continua drenando para o cliente receber o 413
      else chunks.push(c)
    })
    req.on('end', () => {
      if (over) { const m = msg('geral.corpo-grande'); return reject(Object.assign(new Error(m.texto), { code: 413, msg: m })) }
      if (!chunks.length) return resolve({})
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch { const m = msg('geral.json-invalido'); reject(Object.assign(new Error(m.texto), { code: 400, msg: m })) }
    })
    req.on('error', reject)
  })
}

let officeCache = null
function loadOffice() {
  for (const rel of ['../dist/escritorio-agentes.html', '../office/escritorio-agentes.html']) {
    try {
      const f = path.join(HERE, rel)
      const st = fs.statSync(f)
      if (!officeCache || officeCache.f !== f || officeCache.mtime !== st.mtimeMs) officeCache = { f, mtime: st.mtimeMs, html: fs.readFileSync(f, 'utf8') }
      return officeCache.html
    } catch {}
  }
  return null
}

let pocHtml = null // #160: null quando poc.html não existe (pacote de distribuição); GET /poc responde 404
function loadPoc() {
  try { pocHtml = fs.readFileSync(path.join(HERE, 'poc.html'), 'utf8') } catch { pocHtml = null }
}
loadPoc()

// ---------- rotas ----------
async function route(req, res) {
  const url = new URL(req.url, `http://${HOST}:${PORT}`)
  const p = url.pathname
  const m = req.method

  if (!hostOriginOk(req)) return send(res, 403, { error: msg('geral.host-recusado') })

  if (m === 'GET' && p === '/api/health') return send(res, 200, { ok: true, name: 'escritorio-agentes', version: VERSION, port: PORT, launch: LAUNCH_CAP })

  if (m === 'GET' && p === '/poc') {
    if (pocHtml === null) return send(res, 404, { error: msg('geral.nao-encontrado') })
    // A página não contém segredo; o token chega pelo fragmento (#token=) e vai só em cabeçalho.
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'" })
    return res.end(pocHtml)
  }

  if (m === 'GET' && p === '/favicon.ico') { res.writeHead(204); return res.end() }

  if (m === 'GET' && p === '/office') {
    // Sem segredo: o token chega pelo fragmento (#token=) e a página o manda só em cabeçalho.
    const html = loadOffice()
    if (html === null) return send(res, 404, { error: msg('geral.office-nao-encontrado') })
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data: blob:; font-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'" })
    return res.end(html)
  }

  if (m === 'GET' && p.startsWith('/abrir/')) {
    const t = p.slice('/abrir/'.length)
    const v = /^[0-9a-f]{32}$/.test(t) ? usarTicket(t) : null
    if (!v) {
      res.writeHead(410, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
      return res.end(termo('term.pagina-link-usado'))
    }
    // O token vai só no Location (fragmento: nunca chega ao servidor nem a logs). Nada é registrado em log aqui.
    res.writeHead(302, { location: `/office?project=${encodeURIComponent(v.project)}#token=${TOKEN}`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
    return res.end()
  }

  if (!p.startsWith('/api/')) return send(res, 404, { error: msg('geral.nao-encontrado') })
  if (!tokenOk(req)) return send(res, 401, { error: msg('geral.token-invalido') })

  if (m === 'GET' && p === '/api/versao') {
    const registro = versaoRegistrada()
    return send(res, 200, { versao: VERSION, canal: canalDe(HERE), marketplace: marketplaceDe(HERE), registro, divergente: registro !== null && registro !== VERSION })
  }

  // V1-21 (#181): versão nova e atualização (ações de lista fixa; nenhum valor do corpo vira argumento).
  if (m === 'GET' && p === '/api/versao/nova') {
    return send(res, 200, await checarVersao({ atual: VERSION, canal: canalDe(HERE), forcar: url.searchParams.get('forcar') === '1' }))
  }
  if (m === 'POST' && p === '/api/versao/atualizar') {
    const b = await readBody(req)
    let plano
    try { plano = planejar(b && b.acao, { canal: canalDe(HERE), marketplace: marketplaceDe(HERE), pastaPlugin: path.dirname(HERE) }) } catch (e) {
      if (e instanceof AtualizarErro) return send(res, e.code, { error: e.msg, acoes: ACOES })
      throw e
    }
    if (atualizando) return send(res, 409, { error: msg('versao.em-andamento') })
    atualizando = true
    try {
      const r = await executar(plano)
      return send(res, 200, r.ok ? { ok: true, acao: b.acao, saida: r.saida, proximosPassos: PROXIMOS_PASSOS_MSG } : { ok: false, acao: b.acao, error: r.erroMsg, saida: r.saida })
    } finally { atualizando = false }
  }

  // --- eventos sessão -> escritório ---
  if (m === 'POST' && p === '/api/abrir') {
    const b = await readBody(req)
    if (!validKey(b.project)) return send(res, 400, { error: msg('geral.project-invalido') })
    return send(res, 200, { ticket: criarTicket(b.project), expiresInMs: TICKET_TTL_MS })
  }

  if (m === 'POST' && p === '/api/events') {
    const b = await readBody(req)
    if (!validKey(b.project)) return send(res, 400, { error: msg('geral.project-invalido') })
    const pr = proj(b.project)
    let data = b.data && typeof b.data === 'object' && !Array.isArray(b.data) ? b.data : {}
    if (String(b.type) === 'message') { const { agentId: dAg } = data; data = sanitizeMessage(data); if (typeof dAg === 'string') data.agentId = dAg } // V1-34 (#211)
    const agentId = clip(String(b.agentId || data.agentId || ''), 80) || null
    const ev = { id: newId('e'), project: b.project, session: clip(String(b.session || ''), 80), type: clip(String(b.type || 'unknown'), 40), ts: numOrNull(b.ts) && b.ts > 0 ? b.ts : Date.now(), agentId, data }
    // V1-22 (#182): evento de sub-agente desconhecido (reinício) ou encerrado por inatividade: reabre com agent.start sintético.
    if (agentId && ev.session && ev.type !== 'agent.start' && ev.type !== 'agent.end') {
      const s0 = pr.sessions.get(ev.session)
      const old = s0 && s0.agents.find((x) => x.agentId === agentId)
      // V1-53: fechado por `end` só reabre quando volta a agir (tool.start ou agent.wait); outros eventos tardios não
      const voltou = ev.type === 'tool.start' || ev.type === 'agent.wait'
      if (!(s0 && s0.ended) && (!old || (!old.running && (old.endReason === 'stale' || (voltou && old.endReason === 'end'))))) {
        const sd = { agentId, revived: true, subagentType: old ? old.subagentType : '', description: old ? old.description : '', model: old ? old.model : null }
        for (const k of ['role', 'roleSource', 'profile', 'modelRequested']) if (old && old[k] != null) sd[k] = old[k]
        const sev = { id: newId('e'), project: b.project, session: ev.session, type: 'agent.start', ts: ev.ts, agentId, data: sd }
        const ss = applyEvent(pr, sev)
        pr.events.push(sev)
        broadcast(b.project, 'event', sev)
        if (ss) broadcastSession(b.project, ss)
      }
    }
    const sess = applyEvent(pr, ev)
    const roleChanged = sess && ev.type === 'session.start' && !agentId && (data.role === 'manager' || (data.role === 'po' && roleOf(b.project, sess.id) !== 'manager')) ? setRole(b.project, sess.id, data.role) : []
    // Eventos continuam leves: o prompt completo já foi para o estado da sessão.
    if ('full' in data || 'prompt' in data || 'promptTruncated' in data) { const { full: _f, prompt: _p, promptTruncated: _t, ...rest } = data; ev.data = rest }
    pr.events.push(ev)
    trimEvents(pr)
    broadcast(b.project, 'event', ev)
    if (sess && !agentId && ((ev.type === 'prompt' && data.source === 'user') || ev.type === 'session.end')) closeWaiting(b.project, pr, sess.id, 'chat') // V1-18: a pessoa respondeu pelo chat (ou a sessão acabou)
    if (sess) refreshParado(b.project, pr, sess, Date.now(), ev.type === 'turn.end' && !agentId ? ev.ts : 0) // V1-38 (#215)
    if (sess) broadcastSession(b.project, sess)
    if (sess && ev.type === 'session.start' && !agentId && sess.cwd) sync.noteCwd(b.project, sess.cwd)
    if (sess && !agentId) sync.sessionEvent(b.project, { sessionId: sess.id, type: ev.type, cwd: sess.cwd }) // K7: movimento sugerido/automático
    sync.touch(b.project)
    if (ev.type === 'command.result' && !agentId) chainResume(b.project, pr, ev)
    for (const x of roleChanged) if (x !== sess) broadcastSession(b.project, x) // o Gerente anterior, rebaixado
    // Rede de segurança: fim da sessão principal encerra os sub-agentes que ainda constam como rodando.
    if (sess && ev.type === 'session.end' && !agentId) {
      closeAgents(b.project, pr, sess, () => true, 'session.end')
      // L3 (#126): a sessão lançada acabou: esquece o PID. /clear e resume trocam o id e o processo segue vivo: mantém.
      if (data.reason !== 'clear' && data.reason !== 'resume') launched.delete(sess.id)
    }
    return send(res, 200, { ok: true, id: ev.id })
  }

  // --- SSE para o navegador ---
  if (m === 'GET' && p === '/api/stream') {
    const key = url.searchParams.get('project')
    if (!validKey(key)) return send(res, 400, { error: msg('geral.project-invalido') })
    const pr = proj(key)
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' })
    pr.clients.add(res)
    const open = [...pr.questions.values()].filter((q) => q.status === 'pending').map(publicQuestion)
    const snap = { events: snapshotEvents(pr), sessions: [...pr.sessions.values()].map(publicSession), openQuestions: open, questions: [...pr.questions.values()].map(publicQuestion), instructions: pr.instructions.slice(-20), profileRoles: profileRolesObj(), cast: pr.cast, launch: LAUNCH_CAP }
    res.write(`event: snapshot\ndata: ${JSON.stringify(snap)}\n\n`)
    res.write(`event: board\ndata: ${JSON.stringify(sync.snapshot(key))}\n\n`)
    res.write(`event: board.suggest\ndata: {"reset":true}\n\n`) // K7: zera e reenvia as sugestões abertas
    for (const sg of sync.pendingSuggestions(key)) res.write(`event: board.suggest\ndata: ${JSON.stringify(sg)}\n\n`) // K7: sugestões ainda abertas
    sync.viewerChanged(key)
    const hb = setInterval(() => { try { res.write(': hb\n\n') } catch {} }, 15000)
    req.on('close', () => { clearInterval(hb); pr.clients.delete(res); sync.viewerChanged(key) })
    return
  }

  // --- perguntas / permissões ---
  if (m === 'POST' && p === '/api/questions') {
    const b = await readBody(req)
    if (!validKey(b.project)) return send(res, 400, { error: msg('geral.project-invalido') })
    const kind = ['permission', 'decision', 'waiting'].includes(b.kind) ? b.kind : 'ask'
    if (kind !== 'permission' && !Array.isArray(b.questions)) return send(res, 400, { error: msg('pergunta.questions-lista') })
    // V1-18 (#178): decision exige 2 a 4 opções; waiting aceita 0 a 4 (o excedente é cortado).
    const opts0 = kind !== 'permission' && b.questions[0] && Array.isArray(b.questions[0].options) ? b.questions[0].options : []
    if (kind === 'decision' && (opts0.length < 2 || opts0.length > 4)) return send(res, 400, { error: msg('pergunta.decision-opcoes') })
    const questions = kind === 'permission' ? [] : b.questions.slice(0, 4).map((x, i) => (kind === 'waiting' && i === 0 && x && Array.isArray(x.options) ? { ...x, options: x.options.slice(0, 4) } : x))
    const recommended = Number.isInteger(b.recommended) && b.recommended >= 0 && b.recommended < Math.min(opts0.length, 4) ? b.recommended : null
    // expiresAt (epoch ms, opcional): prazo da permissão. Número finito, no futuro e em até 24 h; senão 400.
    let expiresAt = null
    if (b.expiresAt !== undefined && b.expiresAt !== null) {
      const x = b.expiresAt
      if (typeof x !== 'number' || !Number.isFinite(x) || x <= Date.now() || x > Date.now() + MAX_EXPIRES_MS) return send(res, 400, { error: msg('pergunta.expires-invalido') })
      expiresAt = Math.round(x)
    }
    const pr = proj(b.project)
    const q = {
      id: newId('q'), project: b.project, session: clip(String(b.session || ''), 80), agentId: clip(String(b.agentId || ''), 80) || null, kind,
      tool: clip(String(b.tool || (kind === 'ask' ? 'AskUserQuestion' : '')), 60), target: clip(String(b.target || ''), 400), toolUseId: clip(String(b.toolUseId || ''), 80),
      files: Array.isArray(b.files) ? b.files.slice(0, 8) : [],
      title: clip(String(b.title || ''), 400),
      questions,
      options: kind === 'permission' ? ['allow', 'deny'] : undefined,
      recommended, context: typeof b.context === 'string' ? clip(b.context, 1000) : '', allowFreeText: b.allowFreeText === true,
      status: 'pending', answers: null, answeredBy: null, createdAt: Date.now(), answeredAt: null, expiresAt,
      onlyInApp: kind === 'permission' && b.onlyInApp === true, // #189: o app só aceita essa permissão aprovada na tela dele
      // V1-25 (#194): só em permissão. appLink só se for link do app (claude://claude.ai/epitaxy/local_...); novaSessao = abrir sessão (cartão próprio, sem aceite pelo escritório)
      appLink: kind === 'permission' && typeof b.appLink === 'string' && /^claude:\/\/claude\.ai\/epitaxy\/local_[0-9a-f-]{1,64}$/i.test(b.appLink) ? b.appLink : null,
      novaSessao: kind === 'permission' && b.novaSessao === true,
      sessaoTitulo: kind === 'permission' && b.novaSessao === true && typeof b.sessaoTitulo === 'string' ? clip(b.sessaoTitulo, 200) : '',
    }
    if (kind === 'waiting') closeWaiting(b.project, pr, q.session, 'superseded') // uma por sessão
    pr.questions.set(q.id, q)
    questionIndex.set(q.id, { key: b.project, q })
    broadcast(b.project, 'question', publicQuestion(q))
    return send(res, 200, { ok: true, id: q.id, viewers: pr.clients.size })
  }

  const qm = p.match(/^\/api\/questions\/([A-Za-z0-9]+)$/)
  if (m === 'GET' && qm) {
    const ent = questionIndex.get(qm[1])
    if (!ent) return send(res, 404, { error: msg('pergunta.desconhecida') })
    const waitS = Math.min(Math.max(Number(url.searchParams.get('wait') || 0), 0), 25)
    if (ent.q.status === 'pending' && waitS > 0) {
      await new Promise((resolve) => {
        const set = waiters.get(ent.q.id) || new Set()
        waiters.set(ent.q.id, set)
        const done = () => { clearTimeout(t); set.delete(done); resolve() }
        const t = setTimeout(done, waitS * 1000)
        set.add(done)
        req.on('close', done)
      })
    }
    return send(res, 200, publicQuestion(ent.q))
  }

  if (m === 'POST' && p === '/api/answers') {
    const b = await readBody(req)
    const ent = questionIndex.get(String(b.id || ''))
    if (!ent) return send(res, 404, { error: msg('pergunta.desconhecida') })
    const q = ent.q
    const source = b.source === 'chat' ? 'chat' : 'office'
    // A 1a resposta vale: qualquer resposta posterior é recusada com 409.
    if (q.status !== 'pending') return send(res, 409, { ok: false, accepted: false, status: q.status, answeredBy: q.answeredBy, answers: q.answers })
    let answers
    if (q.kind === 'permission') {
      const d = source === 'chat' ? 'chat' : b.decision
      if (d !== 'allow' && d !== 'deny' && d !== 'chat') return send(res, 400, { error: msg('pergunta.decision-invalido') })
      // #189: permissão só no app: o escritório não aprova nem nega (defesa em profundidade; o plugin já nem consulta). O chat fecha o cartão.
      if (q.onlyInApp && source === 'office') return send(res, 409, { error: msg('pergunta.aprove-no-app'), onlyInApp: true })
      // V1-55 (#254): vencido o prazo, o plugin já devolveu o diálogo ao app e não consulta mais o escritório: um allow/deny tardio não teria quem o aplicasse.
      if (source === 'office' && q.expiresAt && q.expiresAt <= Date.now()) return send(res, 409, { error: msg('pergunta.prazo-vencido'), onlyInApp: true })
      answers = { decision: d }
    } else {
      if (!b.answers || typeof b.answers !== 'object' || Array.isArray(b.answers)) return send(res, 400, { error: msg('pergunta.answers-objeto') })
      answers = {}
      for (const [k, v] of Object.entries(b.answers).slice(0, 8)) answers[clip(String(k), 400)] = clip(String(v), 2000)
    }
    // waiting respondido no escritório vira uma instrução para a sessão (mesma de POST /api/instructions).
    let ins = null
    if (q.kind === 'waiting' && source === 'office') {
      const text = Object.values(answers).map((v) => String(v).trim()).find(Boolean)
      if (!text) return send(res, 400, { error: msg('pergunta.resposta-vazia') })
      ins = { id: newId('i'), project: ent.key, session: q.session, text: clip(text, 8000), status: 'queued', createdAt: Date.now() }
    }
    closeQuestion(ent.key, q, source, answers)
    if (ins) { proj(ent.key).instructions.push(ins); broadcast(ent.key, 'instruction', ins) }
    return send(res, 200, { ok: true, accepted: true, status: q.status, answeredBy: source, ...(ins ? { instructionId: ins.id } : {}) })
  }

  // --- instruções escritório -> sessão ---
  if (m === 'POST' && p === '/api/instructions') {
    const b = await readBody(req)
    if (!validKey(b.project)) return send(res, 400, { error: msg('geral.project-invalido') })
    const text = typeof b.text === 'string' ? b.text.trim() : ''
    if (!text) return send(res, 400, { error: msg('sessao.texto-vazio') })
    const ins = { id: newId('i'), project: b.project, session: clip(String(b.session || ''), 80), text: clip(text, 8000), status: 'queued', createdAt: Date.now() }
    // L6 (#145): kind 'handoff' pede à sessão que escreva o handoff (o plugin devolve o handoff.result); resume só vale num /compact:
    // é a instrução de retomada que o servidor enfileira quando o command.result do compact voltar ok.
    if (b.kind === 'handoff') ins.kind = 'handoff'
    const resume = typeof b.resume === 'string' ? b.resume.trim() : ''
    if (resume && /^\/compact(\s|$)/i.test(text)) ins.resume = clip(resume, 8000)
    proj(b.project).instructions.push(ins)
    broadcast(b.project, 'instruction', ins)
    return send(res, 200, { ok: true, id: ins.id })
  }

  if (m === 'GET' && p === '/api/instructions') {
    const session = url.searchParams.get('session') || ''
    const key = url.searchParams.get('project')
    const out = []
    const keys = validKey(key) ? [key] : [...projects.keys()]
    for (const k of keys) {
      for (const ins of proj(k).instructions) {
        // endereçada a esta sessão, ou sem destino (a 1a sessão do projeto que perguntar pega)
        if (ins.status === 'queued' && (ins.session === session || (!ins.session && session))) {
          ins.status = 'delivered'; ins.deliveredAt = Date.now(); ins.deliveredTo = session
          out.push({ id: ins.id, text: ins.text, ...(ins.kind ? { kind: ins.kind } : {}) })
          broadcast(k, 'instruction', ins)
        }
      }
    }
    const known = validKey(key) && session ? projects.get(key)?.sessions.has(session) === true : undefined
    return send(res, 200, known === undefined ? { instructions: out } : { instructions: out, known, role: roleOf(key, session) }) // V1-16: o plugin percebe o rebaixamento feito pelo painel
  }

  const fm = p.match(/^\/api\/sessions\/([^/]{1,80})\/forget$/)
  if (m === 'POST' && fm) {
    const id = decodeURIComponent(fm[1])
    const body = await readBody(req)
    const key = url.searchParams.get('project') || body.project
    let found = false
    for (const k of validKey(key) ? [key] : [...projects.keys()]) if (projects.has(k) && forgetSession(k, id)) found = true
    return found ? send(res, 200, { ok: true }) : send(res, 404, { error: msg('sessao.desconhecida') })
  }

  const rm = p.match(/^\/api\/sessions\/([^/]{1,80})\/role$/)
  if (m === 'POST' && rm) {
    const id = decodeURIComponent(rm[1])
    const body = await readBody(req)
    const key = url.searchParams.get('project') || body.project
    if (body.role !== 'manager' && body.role !== 'po' && body.role !== 'lead') return send(res, 400, { error: msg('sessao.role-invalido') })
    if (!validKey(key)) return send(res, 400, { error: msg('geral.project-invalido') })
    const s = projects.has(key) ? projects.get(key).sessions.get(id) : null
    if (!s) return send(res, 404, { error: msg('sessao.desconhecida') })
    for (const x of setRole(key, id, body.role)) broadcastSession(key, x)
    return send(res, 200, { ok: true, role: roleOf(key, id), session: publicSession(s) })
  }

  // V1-86 (#317): nome da sessão no escritório. POST { project, title }; title vazio ou null limpa (volta ao padrão).
  const tm = p.match(/^\/api\/sessions\/([^/]{1,80})\/title$/)
  if (m === 'POST' && tm) {
    let id; try { id = decodeURIComponent(tm[1]) } catch { return send(res, 400, { error: msg('sessao.id-invalido') }) }
    const body = await readBody(req)
    const key = url.searchParams.get('project') || (body && body.project)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return send(res, 400, { error: msg('geral.corpo-invalido') })
    if (!validKey(key)) return send(res, 400, { error: msg('geral.project-invalido') })
    const limpar = body.title === null || body.title === undefined
    const t = limpar ? '' : cleanTitle(body.title)
    if (t === null) return send(res, 400, { error: msg('sessao.titulo-invalido') })
    const s = projects.has(key) ? projects.get(key).sessions.get(id) : null
    if (!s) return send(res, 404, { error: msg('sessao.desconhecida') })
    const title = setSessionTitle(key, id, t)
    s.title = title || null
    broadcastSession(key, s)
    return send(res, 200, { ok: true, title: title || null, session: publicSession(s) })
  }

  // H7 (#37): papéis fixados pelo usuário. PUT { key, role }: role null/'' remove a entrada.
  if (m === 'GET' && p === '/api/roles') return send(res, 200, { roles: profileRolesObj(), accepted: ACCEPTED_ROLES })
  if (m === 'PUT' && p === '/api/roles') {
    const body = await readBody(req)
    const key = typeof body.key === 'string' ? body.key.trim().toLowerCase() : ''
    if (!PROFILE_ROLE_KEY_RE.test(key)) return send(res, 400, { error: msg('geral.key-invalida') })
    const remove = body.role === null || body.role === ''
    if (!remove && !ACCEPTED_ROLES.includes(body.role)) return send(res, 400, { error: msg('geral.role-invalido'), accepted: ACCEPTED_ROLES })
    if (!remove && !profileRoles.has(key) && profileRoles.size >= MAX_PROFILE_ROLES) return send(res, 400, { error: msg('sessao.tabela-papeis-cheia') })
    const prev = profileRoles.get(key)
    if (remove) profileRoles.delete(key); else profileRoles.set(key, body.role)
    try { saveProfileRoles() } catch (e) {
      if (prev === undefined) profileRoles.delete(key); else profileRoles.set(key, prev)
      return send(res, 500, { error: msg('geral.gravar-profile-roles') })
    }
    for (const k of projects.keys()) broadcast(k, 'profile-roles', { roles: profileRolesObj() })
    return send(res, 200, { ok: true, key, role: remove ? null : body.role, roles: profileRolesObj() })
  }

  // H8 (#38): elenco disponível do projeto. POST { project, cast: [...] } substitui o elenco; GET ?project= devolve.
  if (m === 'POST' && p === '/api/cast') {
    const b = await readBody(req)
    if (!validKey(b.project)) return send(res, 400, { error: msg('geral.project-invalido') })
    if (!Array.isArray(b.cast)) return send(res, 400, { error: msg('geral.cast-lista') })
    const pr = proj(b.project)
    pr.cast = cleanCast(b.cast)
    broadcast(b.project, 'cast', { cast: pr.cast })
    return send(res, 200, { ok: true, count: pr.cast.length })
  }
  if (m === 'GET' && p === '/api/cast') {
    const key = url.searchParams.get('project')
    if (!validKey(key)) return send(res, 400, { error: msg('geral.project-invalido') })
    return send(res, 200, { cast: proj(key).cast })
  }

  if (m === 'GET' && p === '/api/state') {
    const key = url.searchParams.get('project')
    if (!key) return send(res, 200, { projects: [...projects.entries()].map(([k, v]) => ({ key: k, events: v.events.length, sessions: v.sessions.size, viewers: v.clients.size })) })
    if (!validKey(key)) return send(res, 400, { error: msg('geral.project-invalido') })
    const pr = proj(key)
    return send(res, 200, { events: pr.events, questions: [...pr.questions.values()].map(publicQuestion), sessions: [...pr.sessions.values()].map(publicSession), instructions: pr.instructions, viewers: pr.clients.size })
  }

  // --- L1 (#124): lançador de sessão interativa ---
  if (m === 'GET' && p === '/api/launch/projects') return send(res, 200, { projects: launchProjects(), dryRun: LAUNCH_DRYRUN, launch: LAUNCH_CAP })

  if (m === 'POST' && p === '/api/sessions/launch') {
    const b = await readBody(req)
    if (!b || typeof b !== 'object' || Array.isArray(b)) return send(res, 400, { error: msg('geral.corpo-invalido') })
    for (const k of ['cwd', 'path', 'folder', 'dir']) if (k in b) return send(res, 400, { error: msg('lancador.pasta-nao-aceita', { campo: k }) })
    if (!validKey(b.project)) return send(res, 400, { error: msg('geral.project-invalido') })
    const cwd = launchCwd(b.project)
    if (!cwd) return send(res, 400, { error: msg('lancador.projeto-desconhecido') })
    let plan
    try { plan = buildLaunch({ cwd, name: b.name, prompt: b.prompt, claudeBin: resolveClaude(process.env), model: b.model, effort: b.effort }) } catch (e) {
      if (e instanceof LaunchError) return send(res, e.code, { error: e.msg })
      throw e
    }
    if (!LAUNCH_CAP) return send(res, 501, { error: msg('lancador.so-windows') })
    const now = Date.now()
    const last = lastLaunch.get(b.project) || 0
    if (now - last < LAUNCH_COOLDOWN_MS) {
      const wait = Math.ceil((LAUNCH_COOLDOWN_MS - (now - last)) / 1000)
      return send(res, 429, { error: msg('lancador.aguarde', { s: wait }) }, { 'retry-after': String(wait) })
    }
    const env = childEnv(process.env, { effort: plan.effort }) // sem ANTHROPIC_API_KEY nem ANTHROPIC_AUTH_TOKEN (e sem CLAUDE_CODE_EFFORT_LEVEL se houve effort)
    const pedido = { ...(plan.model ? { modelRequested: plan.model } : {}), ...(plan.effort ? { effortRequested: plan.effort } : {}) }
    lastLaunch.set(b.project, now)
    if (plan.name) { const t = cleanTitle(plan.name); if (t) setSessionTitle(b.project, plan.sessionId, t) } // V1-86: o nome do lançador já nasce como título (também em dry-run: é só um arquivo de nomes)
    if (LAUNCH_DRYRUN) {
      launched.set(plan.sessionId, { pid: DRYRUN_FAKE_PID, project: b.project, name: plan.name, at: now, ...pedido }) // PID falso: o kill em dry-run só calcula o comando
      return send(res, 200, { sessionId: plan.sessionId, pid: 0, dryRun: { file: plan.file, args: plan.args, cwd: plan.cwd, envHasApiKey: envHasApiVars(env), envHasEffortLevel: Object.keys(env).some((k) => k.toUpperCase() === 'CLAUDE_CODE_EFFORT_LEVEL'), ...pedido } })
    }
    const child = spawn(plan.file, plan.args, { cwd: plan.cwd, env, detached: true, windowsHide: false, windowsVerbatimArguments: true, stdio: 'ignore' })
    const spawned = await new Promise((resolve) => { child.once('spawn', () => resolve(null)); child.once('error', (e) => resolve(e)) })
    if (spawned) { lastLaunch.delete(b.project); setSessionTitle(b.project, plan.sessionId, ''); return send(res, 500, { error: msg('lancador.terminal-falhou', { detalhe: spawned.message }) }) }
    child.unref()
    launched.set(plan.sessionId, { pid: child.pid, project: b.project, name: plan.name, at: now, ...pedido })
    return send(res, 200, { sessionId: plan.sessionId, pid: child.pid })
  }

  // --- L3 (#126): encerrar a sessão lançada pelo escritório ---
  // /end: pede o encerramento limpo (instrução `/exit` na fila da sessão; o plugin chama $.command.run). /kill: taskkill /T /F do PID guardado.
  const em = p.match(/^\/api\/sessions\/([^/]{1,80})\/(end|kill)$/)
  if (m === 'POST' && em) {
    let id; try { id = decodeURIComponent(em[1]) } catch { return send(res, 400, { error: msg('lancador.id-invalido') }) } // % malformado: 400, não 500
    const action = em[2]
    const body = await readBody(req)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return send(res, 400, { error: msg('geral.corpo-invalido') })
    const L = launched.get(id)
    if (!L) return send(res, 403, { error: msg('lancador.so-lancadas') })
    if (action === 'end') {
      const pr = proj(L.project)
      let ins = pr.instructions.find((x) => x.session === id && x.status === 'queued' && x.text === '/exit') // pedido repetido não empilha
      if (!ins) {
        ins = { id: newId('i'), project: L.project, session: id, text: '/exit', status: 'queued', createdAt: Date.now() }
        pr.instructions.push(ins)
        broadcast(L.project, 'instruction', ins)
      }
      return send(res, 200, { ok: true, id: ins.id, sessionId: id })
    }
    // kill: só com confirmação explícita vinda da UI (defesa em profundidade; o diálogo é o gatilho humano)
    if (body.confirmed !== true) return send(res, 400, { error: msg('lancador.confirmacao-ausente') })
    if (!LAUNCH_CAP) return send(res, 501, { error: msg('lancador.encerrar-so-windows') })
    let plan = null
    if (L.pid > 0) { try { plan = buildKill(L.pid) } catch (e) { return send(res, 500, { error: msg('lancador.pid-guardado-invalido') }) } }
    if (LAUNCH_DRYRUN) {
      launched.delete(id); markEnded(L.project, id, ENDED_REASON)
      return send(res, 200, { ok: true, sessionId: id, dryRun: { file: plan ? plan.file : null, args: plan ? plan.args : null } })
    }
    let r = { status: 'gone' } // sem PID (o terminal nem abriu): só limpa o estado
    if (plan) r = await killTree(L.pid, { run: (f, a) => runFile(f, a, spawn) })
    if (r.status === 'failed') return send(res, 500, { error: msg('lancador.encerrar-falhou', { detalhe: r.errorMsg || detalhe(r.error) }) })
    launched.delete(id); markEnded(L.project, id, ENDED_REASON)
    return send(res, 200, { ok: true, sessionId: id, status: r.status })
  }

  if (m === 'POST' && p === '/api/shutdown') {
    send(res, 200, { ok: true })
    setTimeout(() => process.exit(0), 50)
    return
  }

  if (await sync.route(req, res, url, { send, readBody })) return

  return send(res, 404, { error: msg('geral.nao-encontrado') })
}

const server = http.createServer((req, res) => {
  route(req, res).catch((err) => {
    if (res.headersSent) return res.end()
    send(res, err && err.code === 413 ? 413 : err && err.code === 400 ? 400 : 500, { error: (err && err.msg) || detalhe(String((err && err.message) || err)) })
  })
})
// Porta ocupada: sai com código 2 (não 0) e mensagem clara; o plugin também confere o `name` do /api/health (#150).
server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? termo('term.porta-em-uso', { porta: PORT }) : termo('term.erro', { detalhe: e.message }))
  process.exit(e.code === 'EADDRINUSE' ? 2 : 1)
})
server.listen(PORT, HOST, () => console.log(termo('term.ouvindo', { host: HOST, porta: PORT, arquivo: TOKEN_FILE })))
