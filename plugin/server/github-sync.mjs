// Sincronização do quadro Kanban com GitHub Projects (K1 leitura + K2 polling).
// Node puro, sem dependências. Especificação: docs/KANBAN-GITHUB.md.
// O token do GitHub vive só em memória; toda mensagem/log passa por redact().
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { execFile as nodeExecFile } from 'node:child_process'
import { faltasParaMover, mensagemRecusaMsg } from './regra-board.mjs'
import { Msg, msg, detalhe, cortar, expandir, campos, restaurar } from './mensagens.mjs'
import { termo as tl, lista as listar, descrever } from './idioma.mjs'

// Card #79: o app desktop do Claude pré-aquece sessões em ~/.claude/spares/spare-XXXXXX (pasta temporária, nunca um repo).
// Reconhece qualquer separador, ignora maiúsculas no Windows e aceita o caminho sem o homedir (contendo /.claude/spares/).
export function isSpareCwd(cwd, home = os.homedir()) {
  if (typeof cwd !== 'string' || !cwd) return false
  const n = (c) => { const x = String(c).replace(/[\\/]+/g, '/').replace(/\/+$/, ''); return process.platform === 'win32' ? x.toLowerCase() : x }
  const c = n(cwd) + '/'
  if (c.includes('/.claude/spares/')) return true
  const h = home ? n(home) : ''
  return !!h && c.startsWith(h + '/.claude/spares/')
}

const COLUMNS = ['backlog', 'todo', 'in_progress', 'review', 'done']
const ROLES = ['frontend', 'backend', 'techlead', 'qa', 'devops']
const SLUG_BY_NAME = {
  backlog: 'backlog', todo: 'todo', 'to do': 'todo', 'a fazer': 'todo',
  'in progress': 'in_progress', 'em andamento': 'in_progress', doing: 'in_progress',
  review: 'review', 'in review': 'review', 'em revisao': 'review',
  done: 'done', feito: 'done', concluido: 'done',
}
const NAME_BY_ROLE = { backend: 'Backend', frontend: 'Frontend', techlead: 'Líder', qa: 'QA', devops: 'DevOps' }
const CANON = { backlog: 'backlog', todo: 'todo', in_progress: 'in progress', review: 'review', done: 'done' }
const COL_LABEL = { backlog: 'Backlog', todo: 'To Do', in_progress: 'In Progress', review: 'Review', done: 'Done', other: 'Outros' }
const OPID_RE = /^[A-Za-z0-9_-]{1,40}$/
const CONFIRM_MS = 2000
const ROLE_BY_NAME = { backend: 'backend', frontend: 'frontend', lider: 'techlead', qa: 'qa', devops: 'devops' }
const KEY_RE = /^[a-zA-Z0-9._-]{1,120}$/
const MAX_PAGES = 5
const MAX_LOCAL = 500
const RATE_LOW = 200
const RETRY_AUTH_MS = 300000
const BACKOFF_BASE_MS = 30000
const BACKOFF_MAX_MS = 300000
const OUTBOX_MAX = 200 // K6: tamanho máximo da fila offline
const Q_POSITION = 'mutation EscUpdatePosition($projectId:ID!,$itemId:ID!,$afterId:ID){updateProjectV2ItemPosition(input:{projectId:$projectId,itemId:$itemId,afterId:$afterId}){items(first:1){nodes{id}}}}' // K9

// V1-73 (#291): cada mensagem é do catálogo (server/mensagens.mjs): texto em português + código estável para o cliente traduzir.
const MSG = {
  wait: msg('kanban.aguardando-sessao'),
  off: msg('kanban.gh-desligado'),
  localChosen: msg('kanban.local-escolhido'),
  norepo: msg('kanban.sem-repo'),
  noorigin: msg('kanban.sem-origin'),
  notgithub: msg('kanban.origin-nao-github'),
  nogh: msg('kanban.gh-desconectado'),
  none: msg('kanban.sem-project'),
  norepoGh: msg('kanban.repo-nao-achado'),
  choose: msg('kanban.escolher-project'),
  scope: msg('kanban.falta-escopo'),
  rejected: msg('kanban.token-recusado'),
  offline: msg('kanban.offline'),
  readOnly: msg('kanban.somente-leitura'),
  noProject: msg('kanban.project-nao-achado'),
}

// ---------- GraphQL (operationName fixo; o mock despacha por ele) ----------
const RL = 'rateLimit{cost remaining resetAt}'
const Q_REPO = `query EscRepoProjects($owner:String!,$name:String!){repository(owner:$owner,name:$name){projectsV2(first:20){nodes{id number title url closed owner{__typename ... on User{login} ... on Organization{login}}}}}${RL}}`
const Q_BYNUM = {
  user: `query EscProjectByNumber($login:String!,$number:Int!){user(login:$login){projectV2(number:$number){id number title url}}${RL}}`,
  org: `query EscProjectByNumber($login:String!,$number:Int!){organization(login:$login){projectV2(number:$number){id number title url}}${RL}}`,
}
const LABELS = 'labels(first:10){nodes{name color}}'
const ASSIGNEES = 'assignees(first:10){nodes{login}}' // K10
const FV_FIELD = 'field{... on ProjectV2FieldCommon{id name}}'
const ITEM_FIELDS = `id type isArchived fieldValues(first:20){nodes{__typename ... on ProjectV2ItemFieldSingleSelectValue{name optionId ${FV_FIELD}} ... on ProjectV2ItemFieldTextValue{text ${FV_FIELD}}}} content{__typename ... on Issue{id number title url state stateReason repository{nameWithOwner} ${LABELS} ${ASSIGNEES} closedByPullRequestsReferences(first:5,includeClosedPrs:true){nodes{number state merged isDraft url}}} ... on PullRequest{id number title url state merged isDraft repository{nameWithOwner} ${LABELS} ${ASSIGNEES}} ... on DraftIssue{id title}}`
const Q_ITEMS = `query EscProjectItems($id:ID!,$after:String){node(id:$id){... on ProjectV2{id title url fields(first:50){nodes{__typename ... on ProjectV2FieldCommon{id name dataType} ... on ProjectV2SingleSelectField{options{id name}}}} items(first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{${ITEM_FIELDS}}}}}${RL}}`
const Q_ITEM = `query EscItem($id:ID!){node(id:$id){... on ProjectV2Item{${ITEM_FIELDS}}}${RL}}`
// K10: comentários da issue/PR (o de histórico é achado pelo marcador); o K11 estende com body e comentários recentes
const COMMENT_NODES = 'pageInfo{hasNextPage endCursor} nodes{url body createdAt author{login}}'
const Q_COMMENTS = `query EscCardComments($owner:String!,$name:String!,$number:Int!,$after:String){repository(owner:$owner,name:$name){issueOrPullRequest(number:$number){__typename ... on Issue{id url title body updatedAt comments(first:100,after:$after){${COMMENT_NODES}}} ... on PullRequest{id url title body updatedAt comments(first:100,after:$after){${COMMENT_NODES}}}}}}` // K11: + título, corpo e autor/data dos comentários
const Q_ISSUE_READ = 'query EscIssueRead($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){issueOrPullRequest(number:$number){__typename ... on Issue{id title body updatedAt url} ... on PullRequest{id}}}}' // K11
const TITLE_MAX = 256
const BODY_MAX = 65536
const DETAIL_COMMENTS = 5
const ISSUE_OPS_MAX = 200
const CHECK_RE = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/
const nlText = (s) => String(s ?? '').replace(/\r\n/g, '\n')
const HISTORY_MARKER = '<!-- card-log:historico -->'
const DETAIL_TTL_MS = 30000
const DETAIL_MAX_PAGES = 5
const DETAIL_MAX_LINES = 60
const Q_UPDATE = 'mutation EscUpdateField($projectId:ID!,$itemId:ID!,$fieldId:ID!,$value:ProjectV2FieldValue!){updateProjectV2ItemFieldValue(input:{projectId:$projectId,itemId:$itemId,fieldId:$fieldId,value:$value}){projectV2Item{id}}}'
// K8: criar issue (ou rascunho) e pôr no Project
const Q_REPO_ID = 'query EscRepoId($owner:String!,$name:String!){repository(owner:$owner,name:$name){id}}'
const Q_CREATE_ISSUE = 'mutation EscCreateIssue($repositoryId:ID!,$title:String!,$body:String){createIssue(input:{repositoryId:$repositoryId,title:$title,body:$body}){issue{id number url}}}'
const Q_ADD_ITEM = 'mutation EscAddItem($projectId:ID!,$contentId:ID!){addProjectV2ItemById(input:{projectId:$projectId,contentId:$contentId}){item{id}}}'
const Q_ADD_DRAFT = 'mutation EscAddDraft($projectId:ID!,$title:String!,$body:String){addProjectV2DraftIssue(input:{projectId:$projectId,title:$title,body:$body}){projectItem{id}}}'

// ---------- utilitários puros (exportados para teste) ----------
const clip = (v, n) => (typeof v === 'string' ? v.slice(0, n) : v)
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
const validKey = (k) => typeof k === 'string' && KEY_RE.test(k)
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v)

const TOKEN_RE = /gh[opsu]_[A-Za-z0-9_]{10,}|github_pat_[A-Za-z0-9_]{10,}/g
// Troca o token conhecido e qualquer cara de token do GitHub por [redigido].
export function redact(text, tokens = []) {
  let s = String(text ?? '')
  for (const t of tokens) if (t && t.length >= 8) s = s.split(t).join('[redigido]')
  return s.replace(TOKEN_RE, '[redigido]')
}

// Extrai { owner, repo } de um remote do GitHub; qualquer outra coisa vira null.
export function parseGithubRemote(url) {
  const u = String(url ?? '').trim()
  const tail = '([A-Za-z0-9_.-]+)\\/([A-Za-z0-9_.-]+?)(?:\\.git)?\\/?$'
  const pats = [
    new RegExp('^https?:\\/\\/(?:[^@/\\s]+@)?github\\.com(?::\\d+)?\\/' + tail, 'i'),
    new RegExp('^git@github\\.com:' + tail, 'i'),
    new RegExp('^ssh:\\/\\/(?:[^@/\\s]+@)?github\\.com(?::\\d+)?\\/' + tail, 'i'),
  ]
  for (const re of pats) {
    const m = u.match(re)
    if (m && m[1] !== '.' && m[1] !== '..' && m[2] !== '.' && m[2] !== '..') return { owner: m[1], repo: m[2] }
  }
  return null
}

// K9: slug válido = um dos 5 fixos ou `opt:<idDaOpção>` (opção desconhecida do Status, estável porque o id não muda)
const OPT_SLUG_RE = /^opt:[A-Za-z0-9_=-]{1,120}$/
const validSlug = (s) => COLUMNS.includes(s) || (typeof s === 'string' && OPT_SLUG_RE.test(s))
export const slugForName = (name) => SLUG_BY_NAME[norm(name)] || null

// Coluna do card: id da opção (columnMap persistido) vence o nome; sem nada conhecido, 'other'.
export function mapColumn(optionId, optionName, columnMap = {}) {
  if (optionId && validSlug(columnMap[optionId])) return columnMap[optionId]
  return slugForName(optionName) || 'other'
}

// Acrescenta ao columnMap as opções ainda sem entrada que têm nome conhecido.
export function buildColumnMap(options, existing = {}) {
  const map = {}
  const present = new Set((options || []).filter((o) => o && o.id).map((o) => o.id))
  for (const [id, slug] of Object.entries(existing || {})) {
    if (!validSlug(slug)) continue
    if (slug.startsWith('opt:') && !present.has(id)) continue // K9: opção removida do Status some do mapa
    map[id] = slug
  }
  for (const o of options || []) {
    if (!o || !o.id || map[o.id]) continue
    const slug = slugForName(o.name) || (OPT_SLUG_RE.test('opt:' + o.id) ? 'opt:' + o.id : null) // K9: desconhecida vira coluna própria
    if (slug) map[o.id] = slug
  }
  return map
}

export function mapRole(name) {
  if (!name) return { role: null, roleName: null }
  const role = ROLE_BY_NAME[norm(name)] || null
  return { role, roleName: clip(String(name), 60) }
}

export function computeRev(c) {
  const parts = [
    c.statusOptionId ?? null, c.roleName ?? null, c.agent ?? null, c.title ?? '', c.state ?? null,
    (c.labels || []).map((l) => l.name),
    (c.prs || []).map((p) => [p.number, p.state, !!p.merged, !!p.isDraft]),
    !!c.merged, !!c.reopened,
    c.lt ?? null, c.dev ?? null, c.qa ?? null, c.assignees || [], // K10
  ]
  return crypto.createHash('sha1').update(JSON.stringify(parts)).digest('hex').slice(0, 12)
}

// K10: lê o corpo do comentário de histórico (1ª linha = marcador). Cada etapa: `- AAAA-MM-DD · etapa · quem · link ou —[ · nota]`.
// Tolerante: linhas fora do formato são ignoradas; `—` (ou link que não é http/https) vira link null. Devolve null se não for o comentário de histórico.
const HIST_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
export function parseHistory(body) {
  if (typeof body !== 'string') return null
  const lines = body.split(/\r?\n/)
  if (lines[0].trim() !== HISTORY_MARKER) return null
  const out = []
  for (const raw of lines.slice(1)) {
    const line = raw.trim()
    if (!line.startsWith('- ')) continue
    const parts = line.slice(2).split(' · ').map((x) => x.trim())
    if (parts.length < 4 || !HIST_DATE_RE.test(parts[0]) || !parts[1] || !parts[2]) continue
    const link = /^https?:\/\/\S+$/i.test(parts[3]) ? clip(parts[3], 300) : null
    const note = parts.slice(4).join(' · ')
    out.push({ date: parts[0], stage: clip(parts[1], 120), who: clip(parts[2], 120), link, note: note ? clip(note, 300) : null })
    if (out.length >= DETAIL_MAX_LINES) break
  }
  return out
}

// Descobre os campos Status/Papel/Agente do Project a partir de fields.nodes.
function parseFields(nodes) {
  const out = { statusId: null, papelId: null, agenteId: null, ltId: null, devId: null, qaId: null, statusOptions: [], papelOptions: [] }
  for (const f of nodes || []) {
    if (!f || !f.name) continue
    const n = norm(f.name)
    const isSelect = Array.isArray(f.options)
    if (n === 'status' && isSelect) { out.statusId = f.id; out.statusOptions = f.options.map((o) => ({ id: o.id, name: o.name })) }
    else if (n === 'papel' && isSelect) { out.papelId = f.id; out.papelOptions = f.options.map((o) => ({ id: o.id, name: o.name })) }
    else if (n === 'agente' && !isSelect) out.agenteId = f.id
    else if (n === 'lt responsavel' && !isSelect) out.ltId = f.id // K10: rastreio (texto)
    else if (n === 'dev' && !isSelect) out.devId = f.id
    else if (n === 'qa' && !isSelect) out.qaId = f.id
  }
  return out
}

// Opção do Status para uma coluna (inverso de columnMap; várias -> a de nome canônico, senão a primeira).
function optionForColumn(b, slug) {
  const ids = Object.keys(b.columnMap || {}).filter((id) => b.columnMap[id] === slug)
  if (!ids.length) return null
  const opts = (b.statusOptions || []).filter((o) => ids.includes(o.id))
  const canon = opts.find((o) => norm(o.name) === CANON[slug])
  if (canon) return canon
  if (opts.length) return opts[0]
  return { id: ids[0], name: null }
}

// ----- K9: colunas dinâmicas -----
// Colunas do quadro = opções do Status na ordem do Project, com o slug do columnMap (renomear muda só o `name`).
// Duas opções com o mesmo slug (ex.: dois "Done") viram uma coluna só (a primeira).
export function columnsOf(statusOptions, columnMap) {
  const out = [], seen = new Set()
  for (const o of statusOptions || []) {
    const slug = o && columnMap && columnMap[o.id]
    if (!slug || seen.has(slug)) continue
    seen.add(slug)
    out.push({ id: o.id, slug, name: clip(String(o.name), 60) })
  }
  return out
}
const colLabel = (b, slug) => ((columnsOf(b.statusOptions, b.columnMap).find((c) => c.slug === slug) || {}).name) || COL_LABEL[slug] || null

// Cópia do item com o valor de um campo trocado (valueNode null remove).
function patchNode(node, fieldId, valueNode) {
  const nodes = ((node.fieldValues && node.fieldValues.nodes) || []).filter((v) => !(v && v.field && v.field.id === fieldId))
  if (valueNode) nodes.push(valueNode)
  return { ...node, fieldValues: { nodes } }
}

// Item do Project -> WireCard do GitHub (ou null se arquivado/sem acesso).
function itemToCard(item, F, columnMap) {
  if (!item || item.isArchived) return null
  const type = item.type
  if (type !== 'ISSUE' && type !== 'PULL_REQUEST' && type !== 'DRAFT_ISSUE') return null
  const c = item.content || {}
  let status = null, papel = null, agente = null, lt = null, dev = null, qa = null
  for (const v of (item.fieldValues && item.fieldValues.nodes) || []) {
    const fid = v && v.field && v.field.id
    if (!fid) continue
    if (fid === F.statusId && v.optionId) status = { id: v.optionId, name: v.name }
    else if (fid === F.papelId && v.name) papel = v.name
    else if (fid === F.agenteId && typeof v.text === 'string') agente = clip(v.text, 100)
    else if (fid === F.ltId && typeof v.text === 'string') lt = clip(v.text.trim(), 120) || null
    else if (fid === F.devId && typeof v.text === 'string') dev = clip(v.text.trim(), 120) || null
    else if (fid === F.qaId && typeof v.text === 'string') qa = clip(v.text.trim(), 120) || null
  }
  const labels = (((c.labels && c.labels.nodes) || []).slice(0, 10)).map((l) => ({ name: clip(String(l.name), 60), color: String(l.color || '').replace(/^#/, '') }))
  const prs = type === 'ISSUE' ? (((c.closedByPullRequestsReferences && c.closedByPullRequestsReferences.nodes) || []).slice(0, 5)).map((p) => ({ number: p.number, state: p.state, merged: !!p.merged, isDraft: !!p.isDraft, url: p.url || null })) : []
  const state = type === 'DRAFT_ISSUE' ? null : (c.merged ? 'MERGED' : (c.state || null))
  const assignees = (((c.assignees && c.assignees.nodes) || []).slice(0, 10)).map((u) => (u && typeof u.login === 'string' ? clip(u.login, 60) : null)).filter(Boolean) // K10
  const { role, roleName } = mapRole(papel)
  // K4: merged = o PR foi mesclado (ou algum PR que fecha a issue); reopened = issue aberta com PR mesclado
  const merged = type === 'PULL_REQUEST' ? !!c.merged : type === 'ISSUE' ? prs.some((p) => p.merged) : false
  const reopened = type === 'ISSUE' && c.state === 'OPEN' && merged
  const card = {
    key: 'gh:' + item.id, source: 'github',
    title: clip(String(c.title || msg('kanban.sem-titulo').texto), 200), ...(c.title ? {} : { titleCode: 'kanban.sem-titulo' }), description: '', // V1-75 (#293): o texto segue em português; titleCode deixa a tela e o plugin traduzirem
    column: mapColumn(status && status.id, status && status.name, columnMap),
    statusName: status ? clip(String(status.name), 60) : null,
    role, roleName, agent: agente || null, lt, dev, qa, assignees,
    type, number: typeof c.number === 'number' ? c.number : null, url: c.url || null,
    repo: (c.repository && c.repository.nameWithOwner) || null, state,
    stateReason: typeof c.stateReason === 'string' ? c.stateReason : null, // #217: regra do board (not planned)
    labels, prs, merged, reopened, position: null, projectId: null, progress: null, createdAt: null, rev: '',
  }
  card.rev = computeRev({ statusOptionId: status && status.id, roleName, agent: card.agent, title: card.title, state, labels, prs, merged, reopened, lt, dev, qa, assignees })
  return card
}

// Card local vindo do navegador -> card saneado (ou null).
function sanitizeLocal(c) {
  if (!isObj(c)) return null
  const raw = String(c.key || c.id || '').replace(/^local:/, '')
  const id = raw.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80)
  if (!id) return null
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  return {
    key: 'local:' + id, source: 'local',
    title: clip(String(c.title || ''), 200), description: clip(String(c.description || ''), 2000),
    column: COLUMNS.includes(c.column) ? c.column : 'backlog', statusName: null,
    role: ROLES.includes(c.role) ? c.role : null, roleName: null,
    agent: typeof c.agent === 'string' && c.agent ? clip(c.agent, 100) : null,
    type: 'LOCAL', number: null, url: null, repo: null, state: null, labels: [], prs: [], merged: false, reopened: false,
    projectId: typeof c.projectId === 'string' ? clip(c.projectId, 80) : null,
    progress: num(c.progress), createdAt: num(c.createdAt), rev: '',
  }
}

// K5: nome mostrado no Agente: corta em 40, tira o separador, quebras de linha e espaços extras.
export function cleanAgentName(name) {
  const t = String(name ?? '').replace(/[·\r\n\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40).trim()
  return t || 'Líder'
}
// id6 = 6 primeiros hex do id da sessão (sem hífens, minúsculos); null se o id não for hex.
export function sessionId6(sessionId) {
  const h = String(sessionId ?? '').replace(/-/g, '').toLowerCase().slice(0, 6)
  return /^[0-9a-f]{6}$/.test(h) ? h : null
}
export function formatAgentText(name, sessionId) {
  const id6 = sessionId6(sessionId)
  return id6 ? `${cleanAgentName(name)} · ${id6}` : null
}
export function parseAgentText(text) {
  const m = /^(.{1,60}) · ([0-9a-f]{6})$/.exec(String(text ?? ''))
  return m ? { name: m[1], id6: m[2] } : null
}

// `message` é uma mensagem do catálogo; `.message` guarda o texto em português e `.msg` a mensagem inteira (com código).
class GhError extends Error {
  constructor(kind, message, extra) { const m = message instanceof Msg ? message : detalhe(message); super(m.texto); this.kind = kind; this.msg = m; Object.assign(this, extra) }
}

const hhmm = (ms) => { const d = new Date(ms); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') }

// ---------- K7: movimento com a sessão (lógica pura; ver docs/KANBAN-GITHUB.md §17) ----------
export const COL_ORDER = { backlog: 0, todo: 1, in_progress: 2, review: 3, done: 4 } // 'other' fica de fora: nunca é tocado
export const FREEZE_MS = 10 * 60 * 1000
const BRANCH_RE = /^(?:(?:card|feat|fix)\/)?([1-9]\d{0,5})-[A-Za-z][A-Za-z0-9._/-]{0,100}$/

// Número do card pelo nome do branch (`15-slug`, `card/15-slug`, `feat/15-slug`, `fix/15-slug`); null se não bater.
// O slug precisa começar com letra: `2026-11-28`, `v1.2` e `release-1.0` nunca viram card.
export function branchCardNumber(branch) {
  if (typeof branch !== 'string') return null
  const m = BRANCH_RE.exec(branch.trim())
  return m ? Number(m[1]) : null
}

// Máquina de estados da automação (função pura). Devolve { toColumn, reason } ou null (reason = texto em português; o código vem de k7Motivo).
// trigger 'work': a sessão vinculada começou a trabalhar -> In Progress. trigger 'pr': PR aberto, não draft, não mesclado -> Review.
// Nunca regride (ordem backlog < todo < in_progress < review < done); 'other' e coluna desconhecida: null; congelado: null.
// retained: o card saiu de Review para trás (reprovação, devolução à mão); o gatilho 'pr' não o leva de volta a Review.
export function decideAutoMove({ trigger, column, pr = null, now = 0, frozenUntil = 0, linked = true, retained = false } = {}) {
  if (!linked || frozenUntil > now) return null
  if (typeof column !== 'string' || !Object.hasOwn(COL_ORDER, column)) return null
  const cur = COL_ORDER[column]
  if (trigger === 'work') return cur < COL_ORDER.in_progress ? { toColumn: 'in_progress', reason: msg('kanban.k7-sessao-comecou').texto } : null
  if (trigger === 'pr') {
    if (retained) return null
    if (!pr || pr.state !== 'OPEN' || pr.isDraft || pr.merged) return null
    return cur < COL_ORDER.review ? { toColumn: 'review', reason: msg('kanban.k7-pr-aberto', { n: pr.number }).texto } : null
  }
  return null
}

// ---------- fábrica ----------
export function createGithubSync(opts) {
  const { dir, broadcast, projectInfo } = opts
  const env = opts.env || process.env
  const now = opts.now || (() => Date.now())
  const setTimer = opts.setTimer || ((fn, ms) => { const t = setTimeout(fn, ms); if (t.unref) t.unref(); return t })
  const clearTimer = opts.clearTimer || ((t) => clearTimeout(t))
  const fetchFn = opts.fetch || ((...a) => fetch(...a))
  const execFileFn = opts.execFile || nodeExecFile
  const out = opts.log || ((s) => console.log(s))

  const OFF = env.ESCRITORIO_GH_OFF === '1'
  const API = env.ESCRITORIO_GH_API || 'https://api.github.com/graphql'
  const ENV_TOKEN = env.ESCRITORIO_GH_TOKEN || ''
  const GH_BIN = env.ESCRITORIO_GH_BIN || 'gh'
  const GIT_BIN = env.ESCRITORIO_GIT_BIN || 'git'
  const secs = (name, def) => { const n = Number(env[name]); return (Number.isFinite(n) && n > 0 ? n : def) * 1000 }
  const TIMEOUT_MS = (() => { const n = Number(env.ESCRITORIO_GH_TIMEOUT_MS); return Number.isFinite(n) && n > 0 ? n : 15000 })()
  const POLL_MS = secs('ESCRITORIO_GH_POLL_S', 30)
  const IDLE_MS = secs('ESCRITORIO_GH_IDLE_POLL_S', 120)

  const boardsDir = path.join(dir, 'boards')
  const projectsFile = path.join(dir, 'projects.json')
  const cwdsFile = path.join(dir, 'cwds.json')
  const boards = new Map()
  const knownTokens = new Set()
  const detailCache = new Map() // K10: `${board}|${cardKey}` -> { at, data }
  let tokenCache = null
  let tokenMissUntil = 0
  let stopped = false

  const red = (s) => redact(s, [...knownTokens])
  const log = (s) => { try { out(red(s)) } catch {} }
  // V1-73 (#291): tudo que o servidor emite sobre o quadro passa por expandir(): Msg vira texto + <campo>Code + <campo>Params; null limpa o código.
  const bcast = (key, tipo, dados) => broadcast(key, tipo, expandir(dados, { nulos: true }))
  // A mensagem de uma falha, com o mesmo corte de antes (n caracteres): mensagem do catálogo quando cabe, senão texto de fora cortado.
  const detalheDe = (e, n) => (e instanceof GhError && e.msg ? cortar(e.msg, n) : detalhe(red(e && e.message || String(e)).slice(0, n)))
  const info = (key) => { try { return projectInfo(key) || {} } catch { return {} } }

  // ----- disco -----
  function writeAtomic(file, obj) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }) // #153: dados só do usuário (sem efeito no Windows)
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(obj), { mode: 0o600 })
    fs.renameSync(tmp, file)
  }
  const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null } }
  const readProjects = () => { const j = readJson(projectsFile); return isObj(j) ? j : {} }
  function setProjectEntry(key, entry) {
    const all = readProjects()
    const keep = isObj(all[key]) && all[key].autoMove === true // K7: a preferência autoMove sobrevive a trocas de Project
    if (entry === null) { if (keep) all[key] = { autoMove: true }; else delete all[key] } else all[key] = keep ? { ...entry, autoMove: true } : entry
    try { writeAtomic(projectsFile, all) } catch (e) { log(tl('gh.erro-gravar-projects', { key, detalhe: e.message })) }
  }

  // ----- cwds persistidos por chave de projeto (sobrevivem ao reinício do servidor) -----
  const MAX_CWDS = 5
  const cwdNorm = (c) => { const n = String(c).replace(/[\\/]+/g, '/').replace(/\/+$/, ''); return process.platform === 'win32' ? n.toLowerCase() : n }
  function readCwds(key) {
    const j = readJson(cwdsFile)
    const l = isObj(j) && Array.isArray(j[key]) ? j[key] : []
    return l.filter((c) => typeof c === 'string' && c)
  }
  function noteCwd(key, cwd) {
    if (stopped || !validKey(key) || typeof cwd !== 'string') return
    const c = clip(cwd.trim(), 400)
    if (!c || isSpareCwd(c)) return
    const j = readJson(cwdsFile)
    const all = isObj(j) ? j : {}
    const cur = Array.isArray(all[key]) ? all[key].filter((x) => typeof x === 'string' && x) : []
    const next = [c, ...cur.filter((x) => cwdNorm(x) !== cwdNorm(c))].slice(0, MAX_CWDS)
    if (next.length === cur.length && next.every((x, i) => x === cur[i])) return
    all[key] = next
    try { writeAtomic(cwdsFile, all) } catch (e) { log(tl('gh.erro-gravar-cwds', { key, detalhe: red(e.message) })) }
  }

  // K6: offline e ratelimit sobrevivem ao reinício (com o horário em que o servidor pode voltar a chamar o GitHub)
  const savedState = (b) => ((b.status === 'offline' || b.status === 'ratelimit') && bound(b) ? { status: b.status, ...campos('message', b.message || null), resetAt: b.waitUntil || 0 } : null)
  const fileData = (b) => ({ v: 1, key: b.key, binding: b.binding, fields: b.fields, columnMap: b.columnMap, statusOptions: b.statusOptions, papelOptions: b.papelOptions, hidden: b.hidden, lastSyncAt: b.lastSyncAt, cards: b.cards, localCards: b.localCards, sessionCard: b.sessionCard, mergedSeen: b.mergedSeen, retained: b.retained, outbox: b.outbox, state: savedState(b) })
  const sigOf = (b) => JSON.stringify({ ...fileData(b), lastSyncAt: 0 })
  function persist(b) {
    const sig = sigOf(b)
    if (sig === b.persisted) return
    try { writeAtomic(path.join(boardsDir, b.key + '.json'), fileData(b)); b.persisted = sig } catch (e) { log(tl('gh.erro-gravar-quadro', { key: b.key, detalhe: red(e.message) })) }
  }

  function getBoard(key) {
    let b = boards.get(key)
    if (b) return b
    const f = readJson(path.join(boardsDir, key + '.json'))
    const ok = isObj(f) && f.v === 1
    const arr = (v) => (Array.isArray(v) ? v : [])
    const ob = ok ? arr(f.outbox).filter((i) => isObj(i) && typeof i.opId === 'string' && typeof i.key === 'string' && ['column', 'role', 'agent'].includes(i.kind)).slice(0, OUTBOX_MAX) : []
    const st = ok && isObj(f.state) && (f.state.status === 'offline' || f.state.status === 'ratelimit') && Number(f.state.resetAt) > 0 ? f.state : null
    b = {
      outbox: ob, replaying: false, restore: null,
      key, binding: ok && isObj(f.binding) ? f.binding : null, fields: ok && isObj(f.fields) ? f.fields : null,
      columnMap: ok && isObj(f.columnMap) ? f.columnMap : {}, papelOptions: ok ? arr(f.papelOptions) : [], statusOptions: ok ? arr(f.statusOptions) : [], hidden: ok && isObj(f.hidden) ? f.hidden : {},
      lastSyncAt: ok && typeof f.lastSyncAt === 'number' ? f.lastSyncAt : null,
      cards: ok ? arr(f.cards) : [], localCards: ok ? arr(f.localCards) : [],
      sessionCard: ok && isObj(f.sessionCard) ? f.sessionCard : {}, mergedSeen: ok && isObj(f.mergedSeen) ? f.mergedSeen : {},
      retained: ok && isObj(f.retained) ? Object.fromEntries(Object.keys(f.retained).filter((k) => f.retained[k] === true).map((k) => [k, true])) : {}, // K7: cards que saíram de Review para trás
      source: 'local', status: 'syncing', message: null, nextSyncAt: null, readOnly: false, truncated: false,
      choices: [], choiceInfo: [], pendingOps: new Map(), mergeQueue: new Map(), confirmTimer: null,
      timer: null, waitUntil: 0, backoffN: 0, kicked: false, discovered: false, retryDiscover: false, finalLocal: false,
      autoMove: isObj(readProjects()[key]) && readProjects()[key].autoMove === true, freeze: new Map(), sugg: new Map(), declined: new Set(), autoTries: new Map(), selfMoves: new Map(), branchAt: new Map(), sessCwd: new Map(),
      triedCwd: null, lastDiscoverAt: 0, lastForceAt: 0, fullNext: false, chain: Promise.resolve(), persisted: '',
    }
    if (b.binding) b.source = 'github'
    if (b.binding && st) { b.restore = { status: st.status, message: restaurar(st.message, st.messageCode, st.messageParams) }; b.waitUntil = Number(st.resetAt); b.status = st.status; b.message = b.restore.message }
    b.persisted = ok ? sigOf(b) : ''
    boards.set(key, b)
    return b
  }

  const bound = (b) => b.source === 'github' && !!b.binding

  // ----- WireBoard e eventos -----
  const dec = (b, c) => ({ ...c, hidden: !!b.hidden[c.key], queued: b.outbox.some((i) => i.key === c.key) })
  function wireRaw(b) {
    const gh = bound(b) ? { owner: b.binding.owner, repo: b.binding.repo || null, ownerType: b.binding.ownerType, projectNumber: b.binding.projectNumber, projectTitle: b.binding.projectTitle || null, projectUrl: b.binding.projectUrl || null } : null
    return {
      project: b.key, source: b.source, status: b.status, message: b.message, lastSyncAt: b.lastSyncAt, nextSyncAt: b.nextSyncAt,
      readOnly: b.readOnly, github: gh, choices: b.status === 'choose' ? b.choices : [], truncated: b.truncated,
      papelOptions: bound(b) ? b.papelOptions.map((o) => o.name) : [],
      columns: bound(b) ? columnsOf(b.statusOptions, b.columnMap) : [], // K9
      sessionCard: bound(b) ? { ...b.sessionCard } : {}, outbox: b.outbox.length,
      autoMove: !!b.autoMove,
      cards: (b.source === 'github' ? b.cards : b.localCards).map((c) => dec(b, c)),
    }
  }
  const wire = (b) => expandir(wireRaw(b), { nulos: true })
  const statusData = (b, notice) => ({ project: b.key, status: b.status, message: b.message, lastSyncAt: b.lastSyncAt, nextSyncAt: b.nextSyncAt, readOnly: b.readOnly, ...(b.outbox.length || notice ? { outbox: b.outbox.length } : {}), ...(notice ? { notice } : {}) })
  const emitBoard = (b) => { try { bcast(b.key, 'board', wire(b)) } catch {} }
  const emitStatus = (b, notice) => { try { bcast(b.key, 'board.status', statusData(b, notice)) } catch {} }

  // ----- credencial -----
  const run = (bin, args) => new Promise((resolve, reject) => {
    execFileFn(bin, args, { windowsHide: true, timeout: 5000, encoding: 'utf8', maxBuffer: 1 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (e, so) => (e ? reject(e) : resolve(String(so))))
  })

  async function getToken() {
    if (ENV_TOKEN) { knownTokens.add(ENV_TOKEN); return ENV_TOKEN }
    if (tokenCache && tokenCache.exp > now()) return tokenCache.value
    tokenCache = null
    if (tokenMissUntil > now()) return null
    try {
      const t = (await run(GH_BIN, ['auth', 'token', '--hostname', 'github.com'])).trim().split(/\s+/)[0]
      if (t) { knownTokens.add(t); tokenCache = { value: t, exp: now() + 600000 }; return t }
    } catch {}
    tokenMissUntil = now() + 30000
    return null
  }

  // ----- GraphQL -----
  async function gql(op, query, variables) {
    const token = await getToken()
    if (!token) throw new GhError('auth', MSG.nogh)
    let res, text
    try {
      res = await fetchFn(API, {
        method: 'POST',
        headers: { authorization: `bearer ${token}`, 'user-agent': 'escritorio-agentes', 'content-type': 'application/json' },
        body: JSON.stringify({ operationName: op, query, variables }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      text = await res.text()
    } catch { throw new GhError('offline', MSG.offline) }
    const hdr = (n) => (res.headers && res.headers.get ? res.headers.get(n) : null)
    const retry = Number(hdr('retry-after'))
    if (res.status === 401) { tokenCache = null; throw new GhError('auth', MSG.rejected) }
    if (res.status === 403 || res.status === 429) {
      const secondary = /secondary rate limit/i.test(text) || Number.isFinite(retry) && hdr('retry-after') !== null
      if (secondary || res.status === 429 || /rate limit/i.test(text)) throw new GhError('ratelimit', msg('kanban.limite-uso'), { retryS: Number.isFinite(retry) && hdr('retry-after') !== null ? retry : null })
      throw new GhError('auth', msg('kanban.acesso-negado'))
    }
    if (res.status >= 500) throw new GhError('offline', msg('kanban.offline-http', { status: res.status }))
    let json
    try { json = JSON.parse(text) } catch { throw new GhError('offline', MSG.offline) }
    const errs = Array.isArray(json.errors) ? json.errors : []
    if (errs.some((e) => e && e.type === 'INSUFFICIENT_SCOPES')) throw new GhError('auth', MSG.scope)
    if (!json.data) throw new GhError('graphql', msg('kanban.erro-github', { detalhe: red(errs[0] && errs[0].message || `HTTP ${res.status}`).slice(0, 200) }))
    // Escopos vêm do header; fine-grained tokens não o enviam (então não checamos).
    const sc = hdr('x-oauth-scopes')
    let readOnly = false
    if (sc !== null) {
      const list = sc.split(',').map((s) => s.trim()).filter(Boolean)
      if (!list.includes('project')) {
        if (list.includes('read:project')) readOnly = true
        else throw new GhError('auth', MSG.scope)
      }
    }
    return { data: json.data, readOnly }
  }

  // ----- timers / agendamento -----
  function clearBoardTimer(b) { if (b.timer) { try { clearTimer(b.timer) } catch {} b.timer = null } }

  function schedule(b) {
    if (stopped) return
    const i = info(b.key)
    const paused = !(i.viewers > 0) && !(i.liveSessions > 0)
    if (paused || !(bound(b) || b.retryDiscover)) { clearBoardTimer(b); b.nextSyncAt = null; return }
    const interval = i.viewers > 0 ? POLL_MS : IDLE_MS
    const t = now()
    const due = b.waitUntil > t ? b.waitUntil : Math.max(t, (b.lastSyncAt || 0) + interval)
    if (b.timer && b.nextSyncAt === due) return
    clearBoardTimer(b)
    b.nextSyncAt = due
    b.timer = setTimer(() => { b.timer = null; return enqueue(b, () => cycle(b, false)) }, Math.max(0, due - t))
  }

  function enqueue(b, fn) {
    const p = b.chain.then(() => (stopped ? undefined : fn())).catch((e) => log(tl('gh.erro-interno', { key: b.key, detalhe: e && e.message })))
    b.chain = p
    return p
  }

  const kick = (b) => { if (!b.kicked) { b.kicked = true; enqueue(b, () => cycle(b, false)); return true } return false }

  // Um ciclo: (re)descobre se preciso e faz o poll.
  async function cycle(b, force) {
    if (force || !b.discovered || !bound(b)) await discover(b, force)
    if (bound(b) && b.restore) { // K6: estado salvo (offline/ratelimit) ainda vale: nenhuma chamada antes do horário
      if (b.waitUntil > now()) { b.status = b.restore.status; b.message = b.restore.message; schedule(b); return }
      b.restore = null
    }
    if (bound(b)) await poll(b)
    else schedule(b)
  }

  // ----- descoberta -----
  function setLocal(b, message, { status = 'local', final = false } = {}) {
    const had = !!b.binding
    b.source = 'local'; b.status = status; b.message = message; b.finalLocal = final
    b.binding = null; b.fields = null; b.cards = []; b.choices = []; b.choiceInfo = []; b.retained = {}
    b.truncated = false; b.readOnly = false; b.retryDiscover = false; b.waitUntil = 0
    if (had) persist(b)
  }

  function bindGithub(b, binding) {
    const changed = !b.binding || b.binding.projectId !== binding.projectId
    if (changed) { b.cards = []; b.fields = null; b.columnMap = {}; b.fullNext = true; b.lastSyncAt = null; b.sessionCard = {}; b.retained = {} }
    b.binding = binding
    b.source = 'github'; b.status = 'syncing'; b.message = null; b.finalLocal = false
    if (b.restore && b.waitUntil > now()) { b.status = b.restore.status; b.message = b.restore.message }
    b.choices = []; b.choiceInfo = []; b.retryDiscover = false
    persist(b)
  }

  async function gitRemote(cwd) {
    let top
    try { top = (await run(GIT_BIN, ['-C', cwd, 'rev-parse', '--show-toplevel'])).trim() } catch { return { msg: MSG.norepo } }
    let url
    try { url = (await run(GIT_BIN, ['-C', top || cwd, 'remote', 'get-url', 'origin'])).trim() } catch { return { msg: MSG.noorigin } }
    const ref = parseGithubRemote(url)
    return ref ? { ref } : { msg: MSG.notgithub }
  }

  const sameProject = (bd, e) => bd && norm(bd.owner) === norm(e.owner) && bd.ownerType === e.ownerType && bd.projectNumber === e.projectNumber

  async function bindExplicit(b, e) {
    if (sameProject(b.binding, e) && b.binding.projectId) { bindGithub(b, b.binding); return }
    const type = e.ownerType === 'org' ? 'org' : 'user'
    const r = await gql('EscProjectByNumber', Q_BYNUM[type], { login: e.owner, number: e.projectNumber })
    b.readOnly = r.readOnly
    const node = r.data[type === 'org' ? 'organization' : 'user']
    const p = node && node.projectV2
    if (!p) return setLocal(b, MSG.noProject)
    bindGithub(b, { owner: e.owner, repo: e.repo || null, ownerType: type, projectNumber: p.number, projectId: p.id, projectTitle: clip(p.title, 200), projectUrl: p.url })
  }

  async function doDiscover(b, force) {
    if (OFF) return setLocal(b, MSG.off, { final: true })
    const entry = readProjects()[b.key]
    if (entry && entry.local) return setLocal(b, MSG.localChosen, { final: true })
    if (entry && isObj(entry.github)) {
      const g = entry.github
      if (!(sameProject(b.binding, g) && b.binding.projectId) && !(await getToken())) return setLocal(b, MSG.nogh)
      return bindExplicit(b, { owner: String(g.owner), ownerType: g.ownerType === 'org' ? 'org' : 'user', projectNumber: Number(g.projectNumber), repo: g.repo || null })
    }
    if (!force && b.binding) return bindGithub(b, b.binding)

    // cwds vivos primeiro, depois os persistidos (o servidor pode ter reiniciado sem as sessões falarem de novo)
    const seenCwd = new Set()
    const cwds = [...(info(b.key).cwds || []), ...readCwds(b.key)].filter((c) => typeof c === 'string' && c && !isSpareCwd(c) && !seenCwd.has(cwdNorm(c)) && seenCwd.add(cwdNorm(c))).slice(0, MAX_CWDS)
    b.triedCwd = cwds.join('|')
    if (!cwds.length) return b.binding ? bindGithub(b, b.binding) : setLocal(b, MSG.wait)
    let ref = null, reason = null
    for (const cwd of cwds) {
      const r = await gitRemote(cwd)
      if (r.ref) { ref = r.ref; break }
      reason = reason || r.msg
    }
    if (!ref) return setLocal(b, reason)
    if (!(await getToken())) return setLocal(b, MSG.nogh)

    const r = await gql('EscRepoProjects', Q_REPO, { owner: ref.owner, name: ref.repo })
    b.readOnly = r.readOnly
    const repo = r.data.repository
    if (!repo) return setLocal(b, MSG.norepoGh)
    const nodes = ((repo.projectsV2 && repo.projectsV2.nodes) || []).filter((n) => n && !n.closed)
    const list = nodes.map((n) => ({
      owner: (n.owner && n.owner.login) || ref.owner, ownerType: n.owner && n.owner.__typename === 'Organization' ? 'org' : 'user',
      projectNumber: n.number, title: clip(String(n.title || ''), 200), url: n.url || null, id: n.id, repo: ref.repo,
    }))
    if (!list.length) return setLocal(b, MSG.none)
    const toBinding = (c) => ({ owner: c.owner, repo: c.repo, ownerType: c.ownerType, projectNumber: c.projectNumber, projectId: c.id, projectTitle: c.title, projectUrl: c.url })
    if (list.length === 1) return bindGithub(b, toBinding(list[0]))
    const had = !!b.binding
    setLocal(b, MSG.choose, { status: 'choose' })
    b.choiceInfo = list.map(toBinding)
    b.choices = list.map((c) => ({ owner: c.owner, ownerType: c.ownerType, projectNumber: c.projectNumber, title: c.title, url: c.url }))
    if (had) persist(b)
  }

  const discSig = (b) => JSON.stringify([b.source, b.status, b.message, b.binding && b.binding.projectId, b.choices.length])

  async function discover(b, force) {
    const before = b.discovered ? discSig(b) : null
    b.discovered = true
    b.lastDiscoverAt = now()
    try { await doDiscover(b, force) } catch (e) { discoveryFailed(b, e) }
    log(tl('gh.descoberta', { key: b.key, source: b.source, status: b.status }))
    if (before !== discSig(b)) emitBoard(b)
  }

  // Falha transitória na descoberta: mantém o vínculo (se houver) e tenta de novo depois.
  function discoveryFailed(b, e) {
    if (!bound(b)) { b.source = 'local'; b.cards = [] }
    b.retryDiscover = !b.binding
    failure(b, e, false)
  }

  // ----- falhas e estados -----
  function failure(b, e, emit = true) {
    const kind = e instanceof GhError ? e.kind : 'graphql'
    const message = detalheDe(e, 300)
    const t = now()
    const backoff = () => { const ms = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** b.backoffN); b.backoffN++; return ms }
    if (kind === 'auth') { b.status = 'auth'; b.message = message; b.waitUntil = t + RETRY_AUTH_MS; if (!b.binding) b.retryDiscover = true }
    else if (kind === 'ratelimit') { b.status = 'ratelimit'; b.message = message; b.waitUntil = t + (e.retryS != null ? e.retryS * 1000 : backoff()) }
    else { b.status = 'offline'; b.message = message; b.waitUntil = t + backoff() }
    b.restore = null
    log(tl('gh.status-falha', { key: b.key, status: b.status, detalhe: descrever(message) }))
    if (bound(b)) persist(b)
    schedule(b)
    if (emit) emitStatus(b)
  }

  // ----- poll -----
  async function poll(b) {
    if (!bound(b)) return
    let items = [], meta = null, cost = 0, rate = null, readOnly = false, truncated = false, after = null
    try {
      for (let page = 1; ; page++) {
        const r = await gql('EscProjectItems', Q_ITEMS, { id: b.binding.projectId, after })
        readOnly = r.readOnly
        const node = r.data.node
        if (!node || !node.items) throw new GhError('graphql', MSG.noProject)
        meta = meta || node
        items = items.concat(node.items.nodes || [])
        if (r.data.rateLimit) { rate = r.data.rateLimit; cost += Number(rate.cost) || 0 }
        const pi = node.items.pageInfo || {}
        if (!pi.hasNextPage) break
        if (page >= MAX_PAGES) { truncated = true; break }
        after = pi.endCursor
      }
    } catch (e) { return failure(b, e) }
    applyPoll(b, meta, items, truncated, rate, cost, readOnly)
  }

  function applyPoll(b, meta, items, truncated, rate, cost, readOnly) {
    const F = parseFields(meta.fields && meta.fields.nodes)
    b.fields = { statusId: F.statusId, papelId: F.papelId, agenteId: F.agenteId, ltId: F.ltId, devId: F.devId, qaId: F.qaId }
    b.papelOptions = F.papelOptions
    const colsBefore = JSON.stringify(columnsOf(b.statusOptions, b.columnMap)) // K9
    b.statusOptions = F.statusOptions
    b.columnMap = buildColumnMap(F.statusOptions, b.columnMap)
    const colsChanged = colsBefore !== JSON.stringify(columnsOf(b.statusOptions, b.columnMap))
    if (meta.title) b.binding.projectTitle = clip(String(meta.title), 200)
    if (meta.url) b.binding.projectUrl = meta.url
    let next = items.map((i) => itemToCard(i, F, b.columnMap)).filter(Boolean)
    next.forEach((c, i) => { c.position = i }) // K9: ordem do Project (a lista `items` vem na ordem das posições; ver §18)
    const orphanLinks = []
    const prev = new Map(b.cards.map((c) => [c.key, c]))
    const fresh = next // versão lida agora (antes de segurar cards com escrita em voo)
    const mergeOps = detectMerges(b, fresh, prev)
    k7RemoteMoves(b, fresh, prev)
    // escrita em voo: o card fica como está no cache (não pisca nem emite upsert)
    const held = new Set([...b.pendingOps.keys(), ...b.outbox.map((i) => i.key)]) // K6: a fila offline também segura o card
    if (held.size) {
      next = next.map((c) => (held.has(c.key) && prev.has(c.key) ? prev.get(c.key) : c))
      const have = new Set(next.map((c) => c.key))
      for (const k of held) if (!have.has(k) && prev.has(k)) next.push(prev.get(k))
    }
    // K9: a ordem só gera upserts quando muda de verdade (reordenação ou card novo no meio). Remover um card só renumera os seguintes
    // e não precisa de patch: a ordem relativa que o navegador já tem continua certa.
    const commonPrev = byPosition([...prev.values()]).map((c) => c.key).filter((k) => next.some((c) => c.key === k))
    const commonNext = next.filter((c) => prev.has(c.key)).map((c) => c.key)
    const reordered = commonPrev.join('|') !== commonNext.join('|') || next.some((c, i) => !prev.has(c.key) && next.slice(i + 1).some((d) => prev.has(d.key)))
    const upserts = next.filter((c) => { const p = prev.get(c.key); return !p || p.rev !== c.rev || p.column !== c.column || p.statusName !== c.statusName || (reordered && p.position !== c.position) })
    const keys = new Set(next.map((c) => c.key))
    const removes = [...prev.keys()].filter((k) => !keys.has(k))
    for (const c of upserts) detailCache.delete(b.key + '|' + c.key) // K10: card mudou -> o detalhe é relido
    for (const k of removes) detailCache.delete(b.key + '|' + k)

    if (!truncated) {
      for (const k of Object.keys(b.hidden)) if (!keys.has(k)) delete b.hidden[k]
      for (const k of Object.keys(b.mergedSeen)) if (!keys.has(k)) delete b.mergedSeen[k]
      for (const k of Object.keys(b.retained)) if (!keys.has(k)) delete b.retained[k] // K7: card que saiu do quadro deixa de ser retido
      for (const [sid, k] of Object.entries(b.sessionCard)) if (!keys.has(k)) delete b.sessionCard[sid], orphanLinks.push(sid)
    }
    b.cards = next; b.truncated = truncated; b.readOnly = readOnly
    b.lastSyncAt = now(); b.backoffN = 0; b.waitUntil = 0
    b.status = 'ok'; b.message = readOnly ? MSG.readOnly : null
    if (rate && Number(rate.remaining) < RATE_LOW) {
      const reset = Date.parse(rate.resetAt)
      b.status = 'ratelimit'
      b.message = msg('kanban.limite-quase', { hora: Number.isFinite(reset) ? hhmm(reset) : '--:--' })
      if (Number.isFinite(reset) && reset + 1000 > now()) b.waitUntil = reset + 1000
    }
    persist(b) // mergedSeen já está em disco antes de qualquer escrita automática
    for (const sid of orphanLinks) emitLink(b, { sessionId: sid, key: null, by: 'office' })
    schedule(b)
    for (const op of mergeOps) { startOp(b, op); enqueue(b, () => writeStep(b, op)) }
    if (b.status === 'ok' && !b.readOnly) replayOutbox(b)
    k7AfterPoll(b, items)
    log(tl('gh.poll', { key: b.key, status: b.status === 'ok' ? 'ok' : b.status, n: next.length, custo: cost, restante: rate ? rate.remaining : '?' }))
    if (b.fullNext || colsChanged) { b.fullNext = false; emitBoard(b) } // K9: coluna nova/renomeada/removida vai num `board` inteiro
    else if (upserts.length || removes.length) {
      try { bcast(b.key, 'board.patch', { project: b.key, upserts: upserts.map((c) => dec(b, c)), removes, status: b.status, message: b.message, lastSyncAt: b.lastSyncAt, nextSyncAt: b.nextSyncAt }) } catch {}
    } else emitStatus(b)
  }

  // ----- K4: PR mesclado leva o card para Done (só na transição) -----
  const mergeReason = (c) => {
    const pr = c.type === 'PULL_REQUEST' ? c.number : (((c.prs || []).find((p) => p.merged) || {}).number)
    return pr ? msg('kanban.pr-mesclado', { n: pr }) : msg('kanban.pr-mesclado-sem-n')
  }

  // Marca mergedSeen (em memória; o chamador persiste) e devolve as escritas automáticas a enfileirar.
  function detectMerges(b, fresh, prev) {
    const ops = []
    const keys = new Set(fresh.map((c) => c.key))
    for (const k of [...b.mergeQueue.keys()]) if (!keys.has(k)) b.mergeQueue.delete(k)
    for (const c of fresh) {
      if (!c.merged) { b.mergeQueue.delete(c.key); continue }
      const p = prev.get(c.key)
      let entry = b.mergeQueue.get(c.key)
      if (!entry && !b.mergedSeen[c.key]) {
        const transition = !!p && p.merged === false // sem estado anterior (ou cache sem o campo) nunca move
        if (transition && c.column !== 'done' && !c.reopened) {
          entry = { tries: 0, col: c.column, reason: mergeReason(c), inflight: false }
          b.mergeQueue.set(c.key, entry) // mergedSeen só vira true quando a escrita começa (ou é dispensada)
        } else b.mergedSeen[c.key] = true
      }
      if (!entry) continue
      if (c.column === 'done' || c.reopened) { b.mergedSeen[c.key] = true; b.mergeQueue.delete(c.key); continue }
      if (b.pendingOps.has(c.key) || entry.inflight) continue // escrita em voo: tenta no próximo poll
      if (entry.col !== c.column) { b.mergedSeen[c.key] = true; b.mergeQueue.delete(c.key); log(tl('gh.merge-manual', { key: b.key, card: c.key })); continue }
      if (entry.tries >= 3) { b.mergedSeen[c.key] = true; b.mergeQueue.delete(c.key); log(tl('gh.merge-desisti', { key: b.key, card: c.key })); continue }
      const opt = b.fields && b.fields.statusId ? optionForColumn(b, 'done') : null
      if (!opt) { b.mergedSeen[c.key] = true; b.mergeQueue.delete(c.key); log(tl('gh.merge-sem-done', { key: b.key, card: c.key })); continue }
      const faltasDone = faltasParaMover(b.fields, c, 'done') // #217
      if (faltasDone.length) { b.mergedSeen[c.key] = true; b.mergeQueue.delete(c.key); log(tl('gh.merge-faltas', { key: b.key, card: c.key, faltas: listar(faltasDone) })); continue }
      entry.tries++; entry.inflight = true
      b.mergedSeen[c.key] = true
      ops.push({ opId: 'merge-' + crypto.randomBytes(5).toString('hex'), key: c.key, expected: null, field: 'column', toColumn: 'done', optionId: opt.id, optionName: opt.name, origin: 'merge', reason: entry.reason })
      log(tl('gh.merge-movendo', { key: b.key, card: c.key, motivo: descrever(entry.reason), n: entry.tries }))
    }
    return ops
  }

  // ----- K3: escrita (Status, Papel, Agente) -----
  const emitAck = (b, op, extra) => { try { bcast(b.key, 'board.ack', { project: b.key, opId: op.opId, key: op.key, ...(op.origin ? { origin: op.origin, reason: op.reason } : {}), ...(op.origin === 'auto' ? { from: op.from, sessionId: op.sessionId } : {}), ...extra }) } catch {} }

  function startOp(b, op) {
    let set = b.pendingOps.get(op.key)
    if (!set) b.pendingOps.set(op.key, (set = new Set()))
    set.add(op.opId)
  }

  function endOp(b, op) {
    if (op.origin === 'merge') { const e = b.mergeQueue.get(op.key); if (e) e.inflight = false }
    const set = b.pendingOps.get(op.key)
    if (set) { set.delete(op.opId); if (!set.size) b.pendingOps.delete(op.key) }
  }

  function scheduleConfirm(b) {
    if (stopped) return
    if (b.confirmTimer) { try { clearTimer(b.confirmTimer) } catch {} }
    b.confirmTimer = setTimer(() => { b.confirmTimer = null; enqueue(b, () => (bound(b) ? poll(b) : undefined)) }, CONFIRM_MS)
  }

  function ackFailure(b, op, e, backLabel) {
    const kind = e instanceof GhError ? e.kind : 'graphql'
    let error
    if (kind === 'offline') error = op.origin === 'merge' ? msg('kanban.gh-sem-resposta') : backLabel
    else error = detalheDe(e, 300)
    if (kind === 'auth' || kind === 'ratelimit') failure(b, e)
    log(tl('gh.escrita-falhou', { key: b.key, opId: op.opId, kind, erro: descrever(error) }))
    emitAck(b, op, { ok: false, error })
  }

  // ----- K6: outbox (escritas feitas offline, reaplicadas na reconexão) -----
  const itemValue = (op) => (op.field === 'column' ? op.toColumn : op.value)
  const canQueue = (b, op) => b.outbox.length < OUTBOX_MAX || b.outbox.some((i) => i.key === op.key && i.kind === op.field)

  // Entra na fila, compactada por card e campo (a última vence; o `expected` é o do primeiro, o último estado confirmado).
  function queueOp(b, op) {
    const prevIt = b.outbox.find((i) => i.key === op.key && i.kind === op.field)
    if (prevIt) b.outbox.splice(b.outbox.indexOf(prevIt), 1)
    b.outbox.push({ opId: op.opId, key: op.key, kind: op.field, value: itemValue(op), expected: prevIt ? prevIt.expected : (op.expected || null), at: now() })
    const i = b.cards.findIndex((c) => c.key === op.key) // o cache mostra o valor pendente (some só ao reaplicar)
    if (i >= 0) {
      const c = { ...b.cards[i] }
      if (op.field === 'column') { c.column = op.toColumn; c.statusName = op.optionName } else if (op.field === 'role') { c.role = mapRole(op.value); c.roleName = op.value } else c.agent = op.value
      b.cards[i] = c
    }
    persist(b)
    emitAck(b, op, { ok: true, queued: true })
    const c2 = b.cards[i]
    if (c2) { try { bcast(b.key, 'board.patch', { project: b.key, upserts: [dec(b, c2)], removes: [], status: b.status, message: b.message, lastSyncAt: b.lastSyncAt, nextSyncAt: b.nextSyncAt }) } catch {} }
    emitStatus(b)
    log(tl('gh.fila-offline', { key: b.key, opId: op.opId, n: b.outbox.length }))
  }

  function opFromItem(b, it) {
    const op = { opId: it.opId, key: it.key, field: it.kind, expected: it.expected || null, replay: true }
    if (it.kind === 'column') { const o = optionForColumn(b, it.value); if (!o) return null; Object.assign(op, { toColumn: it.value, optionId: o.id, optionName: o.name }) }
    else if (it.kind === 'role') { const o = b.papelOptions.find((x) => x.name === it.value); if (!o) return null; Object.assign(op, { value: o.name, optionId: o.id, optionName: o.name }) }
    else op.value = it.value
    return op
  }

  // Reaplica a fila na ordem (cada item com a regra de sobrescrita do K3). Para no primeiro erro de rede/auth/limite e mantém o resto.
  function replayOutbox(b) {
    if (b.replaying || !b.outbox.length || !bound(b)) return
    b.replaying = true
    enqueue(b, async () => {
      let sent = 0, failed = 0
      try {
        while (b.outbox.length && !stopped && bound(b) && b.status !== 'offline' && b.status !== 'auth' && b.status !== 'ratelimit') {
          const it = b.outbox[0]
          const op = opFromItem(b, it)
          let result = 'fail'
          if (op) { startOp(b, op); await writeStep(b, op); result = op.result || 'fail' }
          else emitAck(b, { opId: it.opId, key: it.key }, { ok: false, error: msg('kanban.opcao-sumiu') })
          if (result === 'retry') break
          const idx = b.outbox.indexOf(it)
          if (idx >= 0) b.outbox.splice(idx, 1)
          persist(b)
          if (result === 'ok') sent++; else failed++
        }
      } finally { b.replaying = false }
      if (sent || failed) {
        const enviadas = sent === 1 ? msg('kanban.fila-enviada-1') : msg('kanban.fila-enviada-n', { n: sent })
        b.message = failed ? msg('kanban.fila-aviso-falhas', { enviadas, falhas: failed === 1 ? msg('kanban.fila-falha-1') : msg('kanban.fila-falha-n', { n: failed }) }) : msg('kanban.fila-aviso', { enviadas })
        emitStatus(b, b.message)
        scheduleConfirm(b)
      } else if (bound(b)) emitStatus(b)
    })
  }

  async function writeStep(b, op) {
    op.result = 'fail'
    const cached = b.cards.find((c) => c.key === op.key)
    const slugAnt = cached ? cached.column : 'other'
    const colAnt = op.field === 'column' ? (slugAnt === 'other' ? msg('kanban.coluna-outros') : colLabel(b, slugAnt)) : null
    const backLabel = op.field === 'column'
      ? (colAnt ? msg('kanban.gh-sem-resposta-coluna', { coluna: colAnt }) : msg('kanban.gh-sem-resposta-coluna-anterior'))
      : op.field === 'role' ? msg('kanban.gh-sem-resposta-papel') : msg('kanban.gh-sem-resposta-agente')
    try {
      if (stopped) return
      if (!bound(b) || !b.fields || !cached) return emitAck(b, op, { ok: false, error: msg('kanban.card-fora-quadro') })
      const F = b.fields
      const fieldId = op.field === 'column' ? F.statusId : op.field === 'role' ? F.papelId : F.agenteId
      if (!fieldId) return emitAck(b, op, { ok: false, error: msg('kanban.sem-campo') })
      const itemId = op.key.slice(3)
      // (1) relê o item
      const r1 = await gql('EscItem', Q_ITEM, { id: itemId })
      if (!r1.data.node || r1.data.node.isArchived) return emitAck(b, op, { ok: false, error: msg('kanban.item-fora-project') })
      const cur = itemToCard(r1.data.node, F, b.columnMap)
      if (!cur) return emitAck(b, op, { ok: false, error: msg('kanban.item-fora-project') })
      // (2) detecta sobrescrita (última escrita vence)
      let overwrote
      const ex = isObj(op.expected) ? op.expected : null
      if (op.field === 'column') {
        if (ex && typeof ex.column === 'string' && cur.column !== ex.column && cur.column !== op.toColumn) overwrote = { field: 'column', from: cur.column, fromLabel: cur.statusName || colLabel(b, cur.column) || null }
      } else if (op.field === 'role') {
        const want = ex ? (ex.role !== undefined ? ex.role : ex.value) : undefined
        if (want !== undefined) {
          const wantName = NAME_BY_ROLE[want] || want
          if (norm(cur.roleName) !== norm(wantName) && norm(cur.roleName) !== norm(op.value)) overwrote = { field: 'role', from: cur.roleName, fromLabel: cur.roleName }
        }
      } else {
        const want = ex ? (ex.agent !== undefined ? ex.agent : ex.value) : undefined
        if (want !== undefined && (cur.agent || '') !== (want || '') && (cur.agent || '') !== op.value) overwrote = { field: 'agent', from: cur.agent, fromLabel: cur.agent }
      }
      if (op.origin === 'merge' && (cur.column === 'done' || cur.reopened)) { // alguém já resolveu (ex.: workflow nativo do Project)
        b.mergeQueue.delete(op.key)
        const i0 = b.cards.findIndex((c) => c.key === op.key)
        if (i0 >= 0) { b.cards[i0] = cur; persist(b) }
        unlinkCard(b, op.key, 'merge')
        return emitAck(b, op, { ok: true, card: dec(b, cur) })
      }
      if (op.origin === 'link') { // K5: só escreve se o vínculo ainda vale; o Papel só se estiver vazio; o Agente só se mudou
        if (b.sessionCard[op.sessionId] !== op.key) return
        if (op.field === 'role' && cur.roleName) return
        if (op.field === 'agent' && cur.agent === op.value) return
      }
      if (op.origin === 'auto') { // K7: nunca regride, nunca toca 'other'; automática pura respeita o congelamento e a retenção
        const co = Object.hasOwn(COL_ORDER, cur.column) ? COL_ORDER[cur.column] : null
        if (co === null || (op.toColumn === 'review' && b.retained[op.key]) || co >= COL_ORDER[op.toColumn] || (!op.accepted && (b.freeze.get(op.key) || 0) > now())) { log(tl('gh.auto-dispensado', { key: b.key, card: op.key, coluna: cur.column })); return }
      }
      // (3) a única mutation: updateProjectV2ItemFieldValue
      const value = op.field === 'agent' ? { text: op.value } : { singleSelectOptionId: op.optionId }
      await gql('EscUpdateField', Q_UPDATE, { projectId: b.binding.projectId, itemId, fieldId, value })
      // (4) atualiza cache/rev, persiste, ack
      const fv = op.field === 'agent'
        ? { __typename: 'ProjectV2ItemFieldTextValue', text: op.value, field: { id: fieldId } }
        : { __typename: 'ProjectV2ItemFieldSingleSelectValue', name: op.optionName, optionId: op.optionId, field: { id: fieldId } }
      const card = itemToCard(patchNode(r1.data.node, fieldId, fv), F, b.columnMap)
      const i = b.cards.findIndex((c) => c.key === op.key)
      if (i >= 0) { card.position = b.cards[i].position; b.cards[i] = card }
      if (op.field === 'column') { // K7: saída de Review (movimento gravado com sucesso) retém; chegada em Review ou Done solta
        if (cur.column === 'review' && card.column !== 'review' && card.column !== 'done') k7Retain(b, op.key)
        else if (card.column === 'review' || card.column === 'done') delete b.retained[op.key]
      }
      persist(b)
      if (op.origin === 'merge') { b.mergeQueue.delete(op.key); log(tl('gh.merge-movido', { key: b.key, card: op.key, motivo: descrever(op.reason) })) }
      if (op.origin === 'auto') { b.selfMoves.set(op.key, op.toColumn); log(tl('gh.auto-movido', { key: b.key, card: op.key, motivo: descrever(op.reason), coluna: op.toColumn })) }
      if (op.origin === 'merge') unlinkCard(b, op.key, 'merge')
      op.result = 'ok'
      if (op.replay) { const qi = b.outbox.findIndex((x) => x.opId === op.opId); if (qi >= 0) b.outbox.splice(qi, 1); persist(b) } // o ack já sai sem `queued`
      emitAck(b, op, overwrote ? { ok: true, card: dec(b, card), overwrote } : { ok: true, card: dec(b, card) })
      // (5) poll de confirmação (debounce 2 s)
      scheduleConfirm(b)
    } catch (e) {
      const kind = e instanceof GhError ? e.kind : 'graphql'
      if (op.replay && (kind === 'offline' || kind === 'auth' || kind === 'ratelimit')) { op.result = 'retry'; failure(b, e) } // mantém a fila
      else if (kind === 'offline' && !op.origin && !op.replay && canQueue(b, op)) { queueOp(b, op); failure(b, e) }
      else ackFailure(b, op, e, backLabel)
    }
    finally { endOp(b, op) }
  }

  // ----- K8: criar issue pelo escritório -----
  // Um único passo da fila: (EscRepoId + EscCreateIssue + EscAddItem) ou EscAddDraft, depois Status=To Do e Papel, depois relê o item.
  // Falha parcial (issue criada, mas algo depois falhou): ack ok:false citando o #N, sem nunca tentar criar de novo.
  async function createStep(b, op) {
    let issue = null, itemId = null
    const partial = (e) => {
      const motivo = e instanceof GhError && e.kind === 'offline' ? msg('kanban.motivo-gh-sem-resposta') : detalheDe(e, 200)
      return issue
        ? (itemId ? msg('kanban.issue-parcial-project', { n: issue.number, motivo }) : msg('kanban.issue-parcial-fora', { n: issue.number, motivo }))
        : (e instanceof GhError && e.kind === 'offline' ? msg('kanban.gh-sem-resposta-nada-criado') : detalheDe(e, 300))
    }
    try {
      if (stopped) return
      if (!bound(b) || !b.fields) return emitAck(b, op, { ok: false, key: null, error: msg('kanban.quadro-nao-pronto') })
      const projectId = b.binding.projectId
      if (op.repo) {
        const r0 = await gql('EscRepoId', Q_REPO_ID, { owner: b.binding.owner, name: b.binding.repo })
        const repoId = r0.data.repository && r0.data.repository.id
        if (!repoId) throw new GhError('graphql', msg('kanban.repo-nao-achei'))
        const r1 = await gql('EscCreateIssue', Q_CREATE_ISSUE, { repositoryId: repoId, title: op.title, body: op.body })
        const iss = r1.data.createIssue && r1.data.createIssue.issue
        if (!iss || !iss.id) throw new GhError('graphql', msg('kanban.issue-nao-confirmada'))
        issue = { id: iss.id, number: iss.number }
        const r2 = await gql('EscAddItem', Q_ADD_ITEM, { projectId, contentId: iss.id })
        itemId = r2.data.addProjectV2ItemById && r2.data.addProjectV2ItemById.item && r2.data.addProjectV2ItemById.item.id
        if (!itemId) throw new GhError('graphql', msg('kanban.entrada-nao-confirmada'))
      } else {
        const r1 = await gql('EscAddDraft', Q_ADD_DRAFT, { projectId, title: op.title, body: op.body })
        itemId = r1.data.addProjectV2DraftIssue && r1.data.addProjectV2DraftIssue.projectItem && r1.data.addProjectV2DraftIssue.projectItem.id
        if (!itemId) throw new GhError('graphql', msg('kanban.rascunho-nao-criado'))
      }
      await gql('EscUpdateField', Q_UPDATE, { projectId, itemId, fieldId: b.fields.statusId, value: { singleSelectOptionId: op.statusOptionId } })
      if (op.papelOptionId) await gql('EscUpdateField', Q_UPDATE, { projectId, itemId, fieldId: b.fields.papelId, value: { singleSelectOptionId: op.papelOptionId } })
      const r3 = await gql('EscItem', Q_ITEM, { id: itemId })
      const card = itemToCard(r3.data.node, b.fields, b.columnMap)
      if (!card) throw new GhError('graphql', msg('kanban.item-nao-lido'))
      const i = b.cards.findIndex((c) => c.key === card.key)
      if (i >= 0) { card.position = b.cards[i].position; b.cards[i] = card } else { card.position = b.cards.length; b.cards.push(card) }
      persist(b)
      log(issue ? tl('gh.criado-issue', { key: b.key, opId: op.opId, n: issue.number }) : tl('gh.criado-rascunho', { key: b.key, opId: op.opId }))
      emitAck(b, op, { ok: true, key: card.key, card: dec(b, card) })
      scheduleConfirm(b)
    } catch (e) {
      const kind = e instanceof GhError ? e.kind : 'graphql'
      if (kind === 'auth' || kind === 'ratelimit') failure(b, e)
      const error = partial(e)
      log(tl('gh.criacao-falhou', { key: b.key, opId: op.opId, kind, erro: descrever(error) }))
      emitAck(b, op, { ok: false, key: null, error })
      if (itemId) scheduleConfirm(b)
    }
  }

  // Valida (síncrono) e enfileira a criação. Devolve { code, error } ou { op }.
  function acceptCreate(body) {
    const key = validKey(body.project) ? body.project : null
    if (!key) return { code: 400, error: msg('geral.project-invalido') }
    if (typeof body.opId !== 'string' || !OPID_RE.test(body.opId)) return { code: 400, error: msg('geral.opid-invalido') }
    if (body.confirm !== true) return { code: 400, error: msg('kanban.confirmar-criacao') }
    const title = typeof body.title === 'string' ? body.title.trim() : ''
    if (!title || title.length > 200) return { code: 400, error: msg('kanban.titulo-obrigatorio') }
    if (body.body !== undefined && body.body !== null && (typeof body.body !== 'string' || body.body.length > 2000)) return { code: 400, error: msg('kanban.descricao-invalida') }
    const b = getBoard(key)
    if (!bound(b)) return { code: 409, error: msg('kanban.quadro-nao-github') }
    if (b.readOnly) return { code: 409, error: b.message || MSG.readOnly }
    if (!b.fields || !b.fields.statusId) return { code: 409, error: msg('kanban.sem-campo-status') }
    const todo = optionForColumn(b, 'todo')
    if (!todo) return { code: 409, error: msg('kanban.sem-opcao-todo') }
    let papelOptionId = null
    if (body.role !== undefined && body.role !== null && body.role !== '') {
      if (typeof body.role !== 'string') return { code: 400, error: msg('kanban.papel-invalido') }
      if (!b.fields.papelId) return { code: 409, error: msg('kanban.sem-campo-papel') }
      const name = NAME_BY_ROLE[body.role] || body.role
      const opt = b.papelOptions.find((o) => o.name === name)
      if (!opt) return { code: 400, error: msg('kanban.papel-inexistente') }
      papelOptionId = opt.id
    }
    const op = { opId: body.opId, key: null, title, body: typeof body.body === 'string' && body.body ? body.body : undefined, repo: !!b.binding.repo, statusOptionId: todo.id, papelOptionId }
    enqueue(b, () => createStep(b, op))
    return { op }
  }

  // ----- K5: vínculo card <-> sessão (manual) -----
  const emitLink = (b, d) => { try { bcast(b.key, 'board.link', { project: b.key, prevKey: null, prevSessionId: null, by: 'office', ...d }) } catch {} }

  // Desvincula a sessão ligada a um card (usado pelo merge do K4).
  function unlinkCard(b, key, by) {
    const sid = Object.keys(b.sessionCard).find((s) => b.sessionCard[s] === key)
    if (!sid) return
    delete b.sessionCard[sid]
    persist(b)
    emitLink(b, { sessionId: sid, key: null, prevKey: key, by })
  }

  // Valida e aplica. Devolve { code, error } ou { ok, key, number, title }.
  function acceptLink(body) {
    const pk = validKey(body.project) ? body.project : null
    if (!pk) return { code: 400, error: msg('geral.project-invalido') }
    const sid = body.sessionId
    if (typeof sid !== 'string' || !/^[A-Za-z0-9._:-]{1,120}$/.test(sid)) return { code: 400, error: msg('sessao.id-invalido') }
    const b = getBoard(pk)
    if (!bound(b)) return { code: 409, error: msg('kanban.quadro-nao-ligado') }
    if (b.readOnly) return { code: 403, error: b.message || MSG.readOnly }
    const by = body.by === 'command' ? 'command' : 'office'
    const sess = ((info(pk).sessions) || []).find((x) => x.id === sid)
    const unlink = body.key === null
    if (unlink && Object.hasOwn(b.sessionCard, sid)) { /* desvincular vale mesmo com a sessão já encerrada (órfão) */ }
    else if (!sess || sess.ended) return { code: 404, error: msg('sessao.desconhecida-ou-encerrada') }
    let card = null
    if (!unlink) {
      if (typeof body.key === 'string') card = b.cards.find((c) => c.key === body.key)
      else if (body.number !== undefined && body.number !== null) {
        const n = Number(body.number)
        if (!Number.isInteger(n) || n < 1) return { code: 400, error: msg('kanban.number-invalido') }
        const repo = b.binding.repo ? `${b.binding.owner}/${b.binding.repo}`.toLowerCase() : null
        const hit = b.cards.filter((c) => c.number === n && (!repo || !c.repo || c.repo.toLowerCase() === repo))
        card = hit.find((c) => c.type === 'ISSUE') || hit.find((c) => c.type === 'PULL_REQUEST') || null
        if (!card) return { code: 404, error: msg('kanban.card-nao-achei', { n }) }
      } else return { code: 400, error: msg('kanban.informe-key-number') }
      if (!card) return { code: 404, error: msg('kanban.card-nao-encontrado') }
    }
    const prevKey = (Object.hasOwn(b.sessionCard, sid) && b.sessionCard[sid]) || null
    if (unlink) {
      if (prevKey) { delete b.sessionCard[sid]; persist(b); emitLink(b, { sessionId: sid, key: null, prevKey, by }) }
      return { ok: true, key: null }
    }
    // o último vence: quem tinha este card perde o vínculo
    let prevSessionId = null
    for (const [s2, k2] of Object.entries(b.sessionCard)) if (k2 === card.key && s2 !== sid) { prevSessionId = s2; delete b.sessionCard[s2] }
    const changed = prevKey !== card.key || !!prevSessionId
    b.sessionCard[sid] = card.key
    persist(b)
    if (changed) emitLink(b, { sessionId: sid, key: card.key, prevKey: prevKey === card.key ? null : prevKey, prevSessionId, by })
    // espelho no GitHub: Agente "<Nome> · <id6>"; Papel Líder só se vazio (pelo passo de escrita do K3)
    const text = formatAgentText(body.name, sid)
    if (text && b.fields && b.fields.agenteId) queueLinkWrite(b, { key: card.key, field: 'agent', value: text, sessionId: sid })
    const lider = b.papelOptions.find((o) => norm(o.name) === 'lider')
    if (lider && b.fields && b.fields.papelId && !card.roleName) queueLinkWrite(b, { key: card.key, field: 'role', value: lider.name, optionId: lider.id, optionName: lider.name, sessionId: sid })
    return { ok: true, key: card.key, number: card.number, title: card.title, ...(card.titleCode ? { titleCode: card.titleCode } : {}) }
  }
  function queueLinkWrite(b, part) {
    const op = { opId: 'link-' + crypto.randomBytes(5).toString('hex'), expected: null, origin: 'link', ...part }
    startOp(b, op)
    enqueue(b, () => writeStep(b, op))
  }

  // Valida (síncrono) e enfileira. Devolve { code, error } ou { op }.
  function acceptWrite(body, kind) {
    const key = validKey(body.project) ? body.project : null
    if (!key) return { code: 400, error: msg('geral.project-invalido') }
    if (typeof body.opId !== 'string' || !OPID_RE.test(body.opId)) return { code: 400, error: msg('geral.opid-invalido') }
    const b = getBoard(key)
    if (!bound(b)) return { code: 409, error: msg('kanban.quadro-nao-github') }
    if (b.readOnly) return { code: 403, error: b.message || MSG.readOnly }
    if (typeof body.key !== 'string' || !b.cards.some((c) => c.key === body.key)) return { code: 404, error: msg('kanban.card-nao-encontrado') }
    const op = { opId: body.opId, key: body.key, expected: isObj(body.expected) ? body.expected : null }
    if (kind === 'moves') {
      if (!(typeof body.toColumn === 'string' && (COLUMNS.includes(body.toColumn) || columnsOf(b.statusOptions, b.columnMap).some((c) => c.slug === body.toColumn)))) return { code: 400, error: msg('kanban.coluna-invalida') } // K9: qualquer coluna do Project
      if (!b.fields || !b.fields.statusId) return { code: 409, error: msg('kanban.sem-campo-status') }
      const opt = optionForColumn(b, body.toColumn)
      if (!opt) return { code: 409, error: msg('kanban.sem-opcao-coluna') }
      const faltas = faltasParaMover(b.fields, b.cards.find((c) => c.key === body.key), body.toColumn) // #217: recusa antes de gravar e antes da fila offline
      if (faltas.length) return { code: 422, error: mensagemRecusaMsg(b.cards.find((c) => c.key === body.key), body.toColumn, faltas), regra: 'board', falta: faltas }
      Object.assign(op, { field: 'column', toColumn: body.toColumn, optionId: opt.id, optionName: opt.name })
      k7Freeze(b, body.key) // K7: movimento manual do usuário congela a automação do card por 10 min
    } else if (body.field === 'role') {
      if (typeof body.value !== 'string') return { code: 400, error: msg('kanban.papel-invalido') }
      if (!b.fields || !b.fields.papelId) return { code: 409, error: msg('kanban.sem-campo-papel') }
      const opt = b.papelOptions.find((o) => o.name === body.value)
      if (!opt) return { code: 400, error: msg('kanban.papel-inexistente') }
      Object.assign(op, { field: 'role', value: opt.name, optionId: opt.id, optionName: opt.name })
    } else if (body.field === 'agent') {
      if (typeof body.value !== 'string' || body.value.length > 100 || /[\r\n]/.test(body.value)) return { code: 400, error: msg('kanban.agente-invalido') }
      if (!b.fields || !b.fields.agenteId) return { code: 409, error: msg('kanban.sem-campo-agente') }
      Object.assign(op, { field: 'agent', value: body.value })
    } else return { code: 400, error: msg('kanban.field-invalido') }
    if (b.status === 'offline' || (b.outbox.length && b.status !== 'ok')) { // K6: sem rede, a escrita vai direto para a fila
      if (!canQueue(b, op)) return { code: 409, error: msg('kanban.fila-cheia', { max: OUTBOX_MAX }) }
      queueOp(b, op)
      return { op, queued: true }
    }
    startOp(b, op)
    enqueue(b, () => writeStep(b, op))
    return { op }
  }

  // ----- K9: ordem dentro da coluna (updateProjectV2ItemPosition) -----
  // Ordem atual do cache pela posição (cards sem posição ficam no fim, na ordem em que estão).
  const byPosition = (cards) => cards.map((c, i) => [c, i]).sort((x, y) => ((x[0].position ?? 1e9) - (y[0].position ?? 1e9)) || (x[1] - y[1])).map((x) => x[0])

  async function positionStep(b, op) {
    try {
      if (stopped) return
      const ordered = byPosition(b.cards)
      const cur = ordered.find((c) => c.key === op.key)
      if (!bound(b) || !cur) return emitAck(b, op, { ok: false, error: msg('kanban.card-fora-quadro') })
      const after = op.afterKey ? ordered.find((c) => c.key === op.afterKey) : null
      if (op.afterKey && (!after || after.column !== cur.column)) return emitAck(b, op, { ok: false, error: msg('kanban.ordem-mudou') })
      await gql('EscUpdatePosition', Q_POSITION, { projectId: b.binding.projectId, itemId: op.key.slice(3), afterId: after ? after.key.slice(3) : null })
      // atualiza o cache: tira o card e o põe depois de `after` (ou no topo) e renumera
      const rest = ordered.filter((c) => c.key !== op.key)
      const at = after ? rest.findIndex((c) => c.key === after.key) + 1 : 0
      rest.splice(at, 0, cur)
      const moved = []
      b.cards = rest.map((c, i) => { if (c.position === i) return c; const n = { ...c, position: i }; moved.push(n); return n })
      persist(b)
      const card = b.cards.find((c) => c.key === op.key)
      emitAck(b, op, { ok: true, card: dec(b, card) })
      if (moved.length) { try { bcast(b.key, 'board.patch', { project: b.key, upserts: moved.map((c) => dec(b, c)), removes: [], status: b.status, message: b.message, lastSyncAt: b.lastSyncAt, nextSyncAt: b.nextSyncAt }) } catch {} }
      scheduleConfirm(b)
    } catch (e) { ackFailure(b, op, e, msg('kanban.gh-sem-resposta-posicao')) }
  }

  // Valida (síncrono) e enfileira. Devolve { code, error } ou { op }.
  function acceptPosition(body) {
    const key = validKey(body.project) ? body.project : null
    if (!key) return { code: 400, error: msg('geral.project-invalido') }
    if (typeof body.opId !== 'string' || !OPID_RE.test(body.opId)) return { code: 400, error: msg('geral.opid-invalido') }
    const b = getBoard(key)
    if (!bound(b)) return { code: 409, error: msg('kanban.quadro-nao-github') }
    if (b.readOnly) return { code: 403, error: b.message || MSG.readOnly }
    const card = typeof body.key === 'string' ? b.cards.find((c) => c.key === body.key) : null
    if (!card) return { code: 404, error: msg('kanban.card-nao-encontrado') }
    if (card.column === 'other') return { code: 400, error: msg('kanban.reordenar-outros') }
    const afterKey = body.afterKey === undefined ? null : body.afterKey
    if (afterKey !== null) {
      const a = typeof afterKey === 'string' ? b.cards.find((c) => c.key === afterKey) : null
      if (!a) return { code: 404, error: msg('kanban.afterkey-nao-encontrado') }
      if (a.key === card.key) return { code: 400, error: msg('kanban.afterkey-proprio') }
      if (a.column !== card.column) return { code: 400, error: msg('kanban.afterkey-outra-coluna') }
    }
    if (b.status === 'offline') return { code: 409, error: msg('kanban.reordenar-offline') }
    const op = { opId: body.opId, key: card.key, afterKey }
    enqueue(b, () => positionStep(b, op))
    return { op }
  }

  // ----- K7: movimento sugerido/automático com a sessão (KANBAN-GITHUB.md §17) -----
  const FREEZE_WIN = secs('ESCRITORIO_GH_FREEZE_S', FREEZE_MS / 1000)
  const BRANCH_EVERY_MS = 60000
  const MAX_AUTO_TRIES = 3
  const sigOfSugg = (s) => [s.kind, s.key, s.toColumn || '', s.sessionId].join('|')
  const emitSuggest = (b, d) => { try { bcast(b.key, 'board.suggest', { project: b.key, ...d }) } catch {} }
  const liveSession = (b, sid) => { const s = ((info(b.key).sessions) || []).find((x) => x.id === sid); return !!s && !s.ended }

  function setAutoMove(key, on) {
    const all = readProjects()
    const e = isObj(all[key]) ? { ...all[key] } : {}
    if (on) e.autoMove = true; else delete e.autoMove
    if (Object.keys(e).length) all[key] = e; else delete all[key]
    try { writeAtomic(projectsFile, all) } catch (e2) { log(tl('gh.erro-gravar-projects', { key, detalhe: red(e2.message) })) }
  }

  function k7Withdraw(b, s) {
    if (!b.sugg.delete(s.id)) return
    emitSuggest(b, { id: s.id, gone: true })
  }

  // Movimento manual (do escritório ou remoto) congela a automação daquele card; sugestões de movimento pendentes caem.
  function k7Freeze(b, key) {
    b.freeze.set(key, now() + FREEZE_WIN)
    for (const [k, t] of b.freeze) if (t <= now()) b.freeze.delete(k)
    for (const s of [...b.sugg.values()]) if (s.kind === 'move' && s.key === key) k7Withdraw(b, s)
  }

  // K7: card que saiu de Review para outra coluna que não seja Done fica retido para o gatilho 'pr' (persistido com o quadro)
  // até ser visto de novo em Review ou Done. Sugestões abertas para Review daquele card caem.
  function k7Retain(b, key) {
    b.retained[key] = true
    for (const s of [...b.sugg.values()]) if (s.kind === 'move' && s.key === key && s.toColumn === 'review') k7Withdraw(b, s)
  }

  // Movimento do Status visto no poll que não foi feito pela automação = movimento manual (no github.com ou em outro cliente).
  function k7RemoteMoves(b, fresh, prev) {
    for (const c of fresh) {
      const p = prev.get(c.key)
      if (b.pendingOps.has(c.key)) continue
      if (c.column === 'review' || c.column === 'done') delete b.retained[c.key]
      else if (p && p.column === 'review' && c.column !== p.column) k7Retain(b, c.key)
      if (!p || p.column === c.column) continue
      if (b.selfMoves.get(c.key) === c.column) { b.selfMoves.delete(c.key); continue }
      k7Freeze(b, c.key)
    }
  }

  function k7Offer(b, d) {
    const sig = sigOfSugg(d)
    if (b.declined.has(sig)) return
    for (const s of b.sugg.values()) if (sigOfSugg(s) === sig) return
    const s = { id: 'sg-' + crypto.randomBytes(5).toString('hex'), ...d }
    b.sugg.set(s.id, s)
    emitSuggest(b, s)
  }

  // Enfileira a escrita do Status pelo caminho do K3 (origin 'auto'); o ack leva origem, motivo e coluna anterior.
  function k7Move(b, card, toColumn, why, sessionId, accepted) {
    const opt = b.fields && b.fields.statusId ? optionForColumn(b, toColumn) : null
    if (!opt) return false
    const faltas = faltasParaMover(b.fields, card, toColumn) // #217
    if (faltas.length) { log(tl('gh.auto-nao-move', { key: b.key, card: card.key, coluna: toColumn, faltas: listar(faltas) })); return false }
    const op = {
      opId: 'auto-' + crypto.randomBytes(5).toString('hex'), key: card.key, expected: { column: card.column }, field: 'column', toColumn,
      optionId: opt.id, optionName: opt.name, origin: 'auto', reason: msg(accepted ? 'kanban.k7-sugestao-aceita' : 'kanban.k7-automatico', { motivo: why }), from: card.column, sessionId, accepted: !!accepted,
    }
    startOp(b, op)
    enqueue(b, () => writeStep(b, op))
    return true
  }

  // A mensagem do motivo de decideAutoMove (que segue devolvendo texto): 'sessão começou' ou 'PR #N aberto'.
  const k7Motivo = (d, card, pr) => (d.toColumn === 'review' ? msg('kanban.k7-pr-aberto', { n: pr && pr.number != null ? pr.number : card.number }) : msg('kanban.k7-sessao-comecou'))

  // Avalia a máquina de estados para um card vinculado; sugere ou move (autoMove).
  function k7Evaluate(b, card, trigger, pr, sessionId) {
    if (b.readOnly || !b.fields || !b.fields.statusId || b.pendingOps.has(card.key)) return
    const d = decideAutoMove({ trigger, column: card.column, pr, now: now(), frozenUntil: b.freeze.get(card.key) || 0, linked: true, retained: !!b.retained[card.key] })
    if (!d || !optionForColumn(b, d.toColumn)) return
    if (faltasParaMover(b.fields, card, d.toColumn).length) return // #217: nem move nem sugere sem LT/Dev
    const sig = sigOfSugg({ kind: 'move', key: card.key, toColumn: d.toColumn, sessionId })
    if (b.declined.has(sig)) return
    if (b.autoMove) {
      const n = b.autoTries.get(sig) || 0
      if (n >= MAX_AUTO_TRIES) return
      b.autoTries.set(sig, n + 1)
      k7Move(b, card, d.toColumn, k7Motivo(d, card, pr), sessionId, false)
    } else k7Offer(b, { kind: 'move', key: card.key, number: card.number, toColumn: d.toColumn, sessionId, reason: k7Motivo(d, card, pr) })
  }

  // Depois de cada poll: retira sugestões velhas e procura PR aberto (não draft) nos cards vinculados.
  function k7AfterPoll(b, items) {
    if (!b.sugg.size && !Object.keys(b.sessionCard).length) return
    const draft = new Set((items || []).filter((i) => i && i.type === 'PULL_REQUEST' && i.content && i.content.isDraft).map((i) => 'gh:' + i.id))
    for (const s of [...b.sugg.values()]) {
      const card = b.cards.find((c) => c.key === s.key)
      if (s.kind === 'link') { if (!card || b.sessionCard[s.sessionId] || !liveSession(b, s.sessionId)) k7Withdraw(b, s); continue }
      const co = card && Object.hasOwn(COL_ORDER, card.column) ? COL_ORDER[card.column] : null
      if (co === null || co >= COL_ORDER[s.toColumn] || b.sessionCard[s.sessionId] !== s.key || !liveSession(b, s.sessionId)) k7Withdraw(b, s)
    }
    for (const [sid, key] of Object.entries(b.sessionCard)) {
      const card = b.cards.find((c) => c.key === key)
      if (!card || card.merged || !liveSession(b, sid)) continue
      let pr = null
      if (card.type === 'PULL_REQUEST') pr = { number: card.number, state: card.state, isDraft: draft.has(card.key), merged: card.merged }
      else if (card.type === 'ISSUE') pr = (card.prs || []).find((p) => p.state === 'OPEN' && !p.isDraft && !p.merged) || null
      if (pr) k7Evaluate(b, card, 'pr', pr, sid)
    }
  }

  // Branch da sessão -> "Vincular esta sessão ao card #N?" (nunca vincula sozinho). Só lê o branch (git rev-parse), no máx. 1x/60 s por sessão.
  async function k7Branch(b, sid, force) {
    try {
      const cwd = b.sessCwd.get(sid)
      if (!cwd || isSpareCwd(cwd) || b.sessionCard[sid] || !b.cards.length) return
      if (!force && now() - (b.branchAt.get(sid) || -Infinity) < BRANCH_EVERY_MS) return
      b.branchAt.set(sid, now())
      const branch = (await run(GIT_BIN, ['-C', cwd, 'rev-parse', '--abbrev-ref', 'HEAD'])).trim()
      const n = branchCardNumber(branch)
      if (!n || stopped || b.sessionCard[sid] || !liveSession(b, sid)) return
      const repo = b.binding && b.binding.repo ? `${b.binding.owner}/${b.binding.repo}`.toLowerCase() : null
      const hit = b.cards.filter((c) => c.number === n && (!repo || !c.repo || c.repo.toLowerCase() === repo))
      const card = hit.find((c) => c.type === 'ISSUE') || hit.find((c) => c.type === 'PULL_REQUEST')
      if (!card || Object.values(b.sessionCard).includes(card.key)) return // só no quadro em cache; card já vinculado a outra sessão não é roubado
      k7Offer(b, { kind: 'link', key: card.key, number: card.number, sessionId: sid, reason: msg('kanban.k7-branch', { branch }) })
    } catch { /* sem git, sem pasta, detached: nada a sugerir */ }
  }

  // Evento da sessão líder vindo do servidor (index.mjs): { sessionId, type, agentId?, cwd? }
  function sessionEvent(key, e) {
    if (stopped || !validKey(key) || !e || typeof e.sessionId !== 'string' || e.agentId) return
    const b = getBoard(key)
    if (!bound(b) || b.readOnly) return
    const sid = e.sessionId
    if (e.type === 'session.end') {
      for (const s of [...b.sugg.values()]) if (s.sessionId === sid) k7Withdraw(b, s)
      b.branchAt.delete(sid); b.sessCwd.delete(sid)
      return
    }
    if (typeof e.cwd === 'string' && e.cwd) b.sessCwd.set(sid, clip(e.cwd, 400))
    if (e.type === 'session.start') { k7Branch(b, sid, true); return }
    if (e.type !== 'prompt' && e.type !== 'tool.start') return
    const ck = b.sessionCard[sid]
    const card = ck ? b.cards.find((c) => c.key === ck) : null
    if (card) k7Evaluate(b, card, 'work', null, sid)
    else k7Branch(b, sid, false)
  }

  const pendingSuggestions = (key) => (validKey(key) ? [...getBoard(key).sugg.values()].map((s) => expandir({ project: key, ...s })) : [])

  // POST /api/board/suggest { project, id, accept }: recusar lembra a recusa (mesmo card, coluna e sessão); aceitar usa o caminho do K3 (move) ou do K5 (link)
  function acceptSuggest(body) {
    const pk = validKey(body.project) ? body.project : null
    if (!pk) return { code: 400, error: msg('geral.project-invalido') }
    if (typeof body.id !== 'string' || typeof body.accept !== 'boolean') return { code: 400, error: msg('kanban.suggest-corpo') }
    const b = getBoard(pk)
    const s = b.sugg.get(body.id)
    if (!s) return { code: 404, error: msg('kanban.sugestao-sumiu') }
    k7Withdraw(b, s)
    if (!body.accept) { b.declined.add(sigOfSugg(s)); return { ok: true, accepted: false } }
    if (!bound(b)) return { code: 409, error: msg('kanban.quadro-nao-ligado') }
    if (b.readOnly) return { code: 403, error: b.message || MSG.readOnly }
    const card = b.cards.find((c) => c.key === s.key)
    if (!card) return { code: 404, error: msg('kanban.card-fora-quadro-curto') }
    if (s.kind === 'link') {
      const r = acceptLink({ project: pk, sessionId: s.sessionId, key: s.key, by: 'office' })
      return r.error ? r : { ok: true, accepted: true, key: r.key }
    }
    if (b.sessionCard[s.sessionId] !== s.key) return { code: 409, error: msg('kanban.sessao-desvinculada') }
    const co = Object.hasOwn(COL_ORDER, card.column) ? COL_ORDER[card.column] : null
    if (co === null || co >= COL_ORDER[s.toColumn]) return { code: 409, error: COL_LABEL[card.column] ? msg('kanban.card-ja-em', { coluna: COL_LABEL[card.column] }) : msg('kanban.card-ja-em-outra') }
    if (b.pendingOps.has(card.key)) return { code: 409, error: msg('kanban.card-sincronizando') }
    if (!k7Move(b, card, s.toColumn, s.reason, s.sessionId, true)) return { code: 409, error: msg('kanban.sem-opcao-coluna') }
    return { ok: true, accepted: true }
  }


  // ----- API pública -----
  const refresh = (key, { force = false } = {}) => { const b = getBoard(key); b.kicked = true; return enqueue(b, () => cycle(b, force)) }

  function touch(key) {
    if (stopped || !validKey(key)) return
    const b = getBoard(key)
    if (kick(b)) return
    const i = info(key)
    if (!bound(b) && !b.finalLocal && b.status !== 'choose' && b.discovered && ((i.cwds || []).filter(Boolean).slice(0, 5).join('|') !== b.triedCwd || now() - b.lastDiscoverAt > 60000)) {
      enqueue(b, () => cycle(b, false)); return
    }
    schedule(b)
  }

  function viewerChanged(key) {
    if (stopped || !validKey(key)) return
    const b = getBoard(key)
    if (kick(b)) return
    const i = info(key)
    if (i.viewers > 0 && bound(b) && now() - (b.lastSyncAt || 0) > POLL_MS && b.waitUntil <= now()) { enqueue(b, () => poll(b)); return }
    schedule(b)
  }

  function snapshot(key) { return wire(getBoard(key)) }
  function whenIdle(key) { return getBoard(key).chain }
  function stop() { stopped = true; for (const b of boards.values()) { clearBoardTimer(b); if (b.confirmTimer) { try { clearTimer(b.confirmTimer) } catch {} b.confirmTimer = null } } }

  // ----- K10: detalhe do card (rastreio + histórico); K11: + título, corpo (Markdown cru), updatedAt e os últimos comentários -----
  async function fetchDetail(b, card) {
    const data = {
      key: card.key, number: typeof card.number === 'number' ? card.number : null, url: card.url || null,
      assignees: Array.isArray(card.assignees) ? card.assignees : [], lt: card.lt || null, dev: card.dev || null, qa: card.qa || null,
      history: [], historyUrl: null,
      title: card.title || null, body: null, updatedAt: null, comments: [], editable: false,
    }
    const m = /^([^/\s]+)\/([^/\s]+)$/.exec(card.repo || '')
    if (b.source !== 'github' || card.type === 'DRAFT_ISSUE' || data.number == null || !m) return data
    data.editable = card.type === 'ISSUE'
    let after = null
    const recent = []
    for (let page = 1; page <= DETAIL_MAX_PAGES; page++) {
      const r = await gql('EscCardComments', Q_COMMENTS, { owner: m[1], name: m[2], number: data.number, after })
      const node = r.data.repository && r.data.repository.issueOrPullRequest
      const cs = node && node.comments
      if (!cs) break
      if (page === 1) {
        if (typeof node.title === 'string') data.title = clip(node.title, TITLE_MAX)
        data.body = typeof node.body === 'string' ? clip(node.body, BODY_MAX) : ''
        data.updatedAt = typeof node.updatedAt === 'string' ? node.updatedAt : null
      }
      for (const c of cs.nodes || []) {
        if (!c) continue
        if (parseHistory(c.body)) {
          if (!data.history.length) {
            data.history = parseHistory(c.body)
            data.historyUrl = typeof c.url === 'string' && /^https:\/\/github\.com\//i.test(c.url) ? clip(c.url, 300) : null
          }
          continue
        }
        recent.push({
          author: c.author && typeof c.author.login === 'string' ? clip(c.author.login, 60) : null,
          createdAt: typeof c.createdAt === 'string' ? c.createdAt : null,
          body: clip(String(c.body ?? ''), 4000),
          url: typeof c.url === 'string' && /^https:\/\/github\.com\//i.test(c.url) ? clip(c.url, 300) : null,
        })
        if (recent.length > DETAIL_COMMENTS) recent.shift()
      }
      const pi = cs.pageInfo || {}
      if (!pi.hasNextPage) break
      after = pi.endCursor
    }
    data.comments = recent
    return data
  }

  async function cardDetail(b, card) {
    const ck = b.key + '|' + card.key
    const hit = detailCache.get(ck)
    if (hit && now() - hit.at < DETAIL_TTL_MS) return hit.data
    const data = await fetchDetail(b, card)
    detailCache.set(ck, { at: now(), data })
    if (detailCache.size > 300) detailCache.delete(detailCache.keys().next().value)
    return data
  }

  // ----- K11: editar título/descrição e marcar checklist (POST /api/board/issue) -----
  // Conflito: relê a issue no GitHub antes de gravar. `edit` compara o title/body atuais com `base` (o que o usuário viu ao começar a editar);
  // `check` confere se a linha ainda é a esperada. Divergiu -> 409 com a versão atual e NADA é gravado.
  const issueOps = new Map() // opId -> resposta (idempotência: repetir o mesmo opId devolve a mesma resposta, sem gravar de novo)
  const rememberOp = (opId, r) => { issueOps.set(opId, r); if (issueOps.size > ISSUE_OPS_MAX) issueOps.delete(issueOps.keys().next().value); return r }
  const MSG_CONFLICT = msg('kanban.issue-conflito')

  async function issueStep(b, card, body) {
    const m = /^([^/\s]+)\/([^/\s]+)$/.exec(card.repo || '')
    if (!m || card.number == null) return { code: 409, json: { error: msg('kanban.sem-issue') } }
    const r = await gql('EscIssueRead', Q_ISSUE_READ, { owner: m[1], name: m[2], number: card.number })
    const node = r.data.repository && r.data.repository.issueOrPullRequest
    if (!node) return { code: 404, json: { error: msg('kanban.issue-nao-achada') } }
    if (node.__typename !== 'Issue') return { code: 409, json: { error: msg('kanban.so-issues') } }
    const cur = { title: String(node.title ?? ''), body: String(node.body ?? ''), updatedAt: node.updatedAt || null }
    const conflict = () => ({ code: 409, json: { error: MSG_CONFLICT, current: { title: cur.title, body: cur.body, updatedAt: cur.updatedAt } } })
    let newTitle, newBody
    if (body.op === 'edit') {
      if (body.title !== undefined && cur.title !== body.base.title) return conflict()
      if (body.body !== undefined && nlText(cur.body) !== nlText(body.base.body)) return conflict()
      if (body.title !== undefined && body.title !== cur.title) newTitle = body.title
      if (body.body !== undefined && nlText(body.body) !== nlText(cur.body)) newBody = body.body
    } else {
      const lines = cur.body.split('\n')
      if (body.line >= lines.length) return conflict()
      const raw = lines[body.line], eol = raw.endsWith('\r') ? '\r' : ''
      if (raw.replace(/\r$/, '') !== nlText(body.expectedLine)) return conflict()
      const cm = CHECK_RE.exec(raw)
      if (!cm) return conflict()
      const mark = body.checked ? 'x' : ' '
      if ((cm[2] !== ' ') !== body.checked) {
        lines[body.line] = raw.replace(CHECK_RE, (_, a, _b, c) => a + mark + c)
        if (eol && !lines[body.line].endsWith('\r')) lines[body.line] += eol
        newBody = lines.join('\n')
      }
    }
    if (newTitle !== undefined || newBody !== undefined) {
      const parts = [], vars = { id: node.id }, decl = ['$id:ID!']
      if (newTitle !== undefined) { parts.push('title:$title'); decl.push('$title:String!'); vars.title = newTitle }
      if (newBody !== undefined) { parts.push('body:$body'); decl.push('$body:String!'); vars.body = newBody }
      const q = `mutation EscUpdateIssue(${decl.join(',')}){updateIssue(input:{id:$id,${parts.join(',')}}){issue{id title body updatedAt}}}`
      const w = await gql('EscUpdateIssue', q, vars)
      const iss = w.data.updateIssue && w.data.updateIssue.issue
      if (iss) { cur.title = String(iss.title ?? cur.title); cur.body = String(iss.body ?? cur.body); cur.updatedAt = iss.updatedAt || cur.updatedAt }
      log(tl('gh.issue-editada', { key: b.key, n: card.number, op: body.op }))
    }
    // o cache do detalhe cai e o item é relido (o quadro reflete o título novo pelo patch/SSE)
    detailCache.delete(b.key + '|' + card.key)
    let fresh = card
    try {
      const r1 = await gql('EscItem', Q_ITEM, { id: card.key.slice(3) })
      const nc = b.fields && r1.data.node ? itemToCard(r1.data.node, b.fields, b.columnMap) : null
      const i = b.cards.findIndex((c) => c.key === card.key)
      if (nc && i >= 0) {
        nc.position = b.cards[i].position
        if (nc.rev !== b.cards[i].rev) {
          b.cards[i] = nc; fresh = nc; persist(b)
          try { bcast(b.key, 'board.patch', { project: b.key, upserts: [dec(b, nc)], removes: [], status: b.status, message: b.message, lastSyncAt: b.lastSyncAt, nextSyncAt: b.nextSyncAt }) } catch {}
        }
      }
    } catch (e) { log(tl('gh.releitura-falhou', { key: b.key, detalhe: e && e.message })) }
    let detail
    try { detail = await cardDetail(b, fresh) } catch { detail = { key: card.key, number: card.number, url: card.url || null, title: cur.title, body: cur.body, updatedAt: cur.updatedAt, comments: [], history: [], historyUrl: null, assignees: [], lt: null, dev: null, qa: null, editable: true } }
    return { code: 200, json: detail }
  }

  async function acceptIssue(body) {
    const key = validKey(body.project) ? body.project : null
    if (!key) return { code: 400, json: { error: msg('geral.project-invalido') } }
    if (typeof body.opId !== 'string' || !OPID_RE.test(body.opId)) return { code: 400, json: { error: msg('geral.opid-invalido') } }
    const b = getBoard(key)
    const done = issueOps.get(key + '|' + body.opId)
    if (done) return done
    if (typeof body.key !== 'string' || body.key.length > 200) return { code: 400, json: { error: msg('geral.key-invalida') } }
    if (b.source !== 'github' || !bound(b)) return { code: 409, json: { error: msg('kanban.quadro-nao-github') } }
    if (b.readOnly) return { code: 403, json: { error: b.message || MSG.readOnly } }
    const card = b.cards.find((c) => c.key === body.key)
    if (!card) return { code: 404, json: { error: msg('kanban.card-nao-encontrado') } }
    if (body.op !== 'edit' && body.op !== 'check') return { code: 400, json: { error: msg('kanban.op-invalida') } }
    if (card.type === 'DRAFT_ISSUE') return { code: 409, json: { error: msg('kanban.rascunho-nao-editavel') } }
    if (card.type !== 'ISSUE') return { code: 409, json: { error: msg('kanban.so-issues') } }
    if (body.op === 'edit') {
      if (body.title === undefined && body.body === undefined) return { code: 400, json: { error: msg('kanban.nada-salvar') } }
      if (body.title !== undefined) {
        if (typeof body.title !== 'string' || !body.title.trim() || body.title.length > TITLE_MAX || /[\r\n]/.test(body.title)) return { code: 400, json: { error: msg('kanban.titulo-invalido', { max: TITLE_MAX }) } }
      }
      if (body.body !== undefined && (typeof body.body !== 'string' || body.body.length > BODY_MAX)) return { code: 400, json: { error: msg('kanban.descricao-longa', { max: BODY_MAX }) } }
      if (!isObj(body.base) || (body.title !== undefined && typeof body.base.title !== 'string') || (body.body !== undefined && typeof body.base.body !== 'string')) return { code: 400, json: { error: msg('kanban.base-invalida') } }
    } else {
      if (!Number.isInteger(body.line) || body.line < 0 || body.line > 100000) return { code: 400, json: { error: msg('kanban.line-invalida') } }
      if (typeof body.checked !== 'boolean') return { code: 400, json: { error: msg('kanban.checked-invalido') } }
      if (typeof body.expectedLine !== 'string' || body.expectedLine.length > 5000) return { code: 400, json: { error: msg('kanban.expectedline-invalida') } }
    }
    const res = await new Promise((resolve) => {
      enqueue(b, async () => {
        try { resolve(await issueStep(b, card, body)) } catch (e) {
          resolve({ code: 502, json: { error: msg('kanban.gravar-falhou', { detalhe: detalheDe(e, 300) }) } })
        }
      })
    })
    if (res.code === 200) rememberOp(key + '|' + body.opId, res)
    return res
  }

  // ----- rotas /api/board* -----
  async function route(req, res, url, { send: send0, readBody }) {
    const send = (r, code, obj, extra) => send0(r, code, expandir(obj), extra)
    const p = url.pathname
    if (p !== '/api/board' && !p.startsWith('/api/board/')) return false
    const m = req.method
    const keyOf = (v) => (validKey(v) ? v : null)

    if (p === '/api/board' && m === 'GET') {
      const key = keyOf(url.searchParams.get('project'))
      if (!key) { send(res, 400, { error: msg('geral.project-invalido') }); return true }
      const b = getBoard(key)
      kick(b)
      send(res, 200, wire(b)); return true
    }

    if (p === '/api/board/detail' && m === 'GET') { // K10
      const key = keyOf(url.searchParams.get('project'))
      const ck = url.searchParams.get('key')
      if (!key) { send(res, 400, { error: msg('geral.project-invalido') }); return true }
      if (!ck || ck.length > 200) { send(res, 400, { error: msg('geral.key-invalida') }); return true }
      const b = getBoard(key)
      const card = (b.source === 'github' ? b.cards : b.localCards).find((c) => c.key === ck)
      if (!card) { send(res, 404, { error: msg('kanban.card-nao-encontrado') }); return true }
      if (b.source !== 'github') { send(res, 200, { key: card.key, number: null, url: null, assignees: [], lt: null, dev: null, qa: null, history: [], historyUrl: null }); return true }
      try { send(res, 200, await cardDetail(b, card)) } catch (e) {
        send(res, 502, { error: msg('kanban.historico-falhou', { detalhe: detalheDe(e, 300) }) })
      }
      return true
    }

    if (p === '/api/board/issue' && m === 'POST') { // K11
      const r = await acceptIssue(await readBody(req))
      send(res, r.code, r.json); return true
    }

    if (p === '/api/board/sync' && m === 'POST') {
      const key = keyOf((await readBody(req)).project)
      if (!key) { send(res, 400, { error: msg('geral.project-invalido') }); return true }
      const b = getBoard(key)
      if (now() - b.lastForceAt >= 2000) { b.lastForceAt = now(); refresh(key, { force: true }) }
      send(res, 202, { ok: true }); return true
    }

    if (p === '/api/board/project' && m === 'POST') {
      const body = await readBody(req)
      const key = keyOf(body.project)
      if (!key) { send(res, 400, { error: msg('geral.project-invalido') }); return true }
      const b = getBoard(key)
      if (body.local === true) {
        setProjectEntry(key, { local: true })
        setLocal(b, MSG.localChosen, { final: true }); b.discovered = true; b.kicked = true
        schedule(b); emitBoard(b)
        send(res, 200, wire(b)); return true
      }
      if (body.auto === true) { // volta ao modo automático (apaga a escolha salva)
        setProjectEntry(key, null); b.lastForceAt = now()
        await refresh(key, { force: true })
        send(res, 200, wire(b)); return true
      }
      const idx = b.status === 'choose' ? b.choices.findIndex((c) => norm(c.owner) === norm(body.owner) && c.ownerType === body.ownerType && c.projectNumber === Number(body.projectNumber)) : -1
      if (idx < 0) { send(res, 400, { error: msg('kanban.escolha-invalida') }); return true }
      const chosen = b.choiceInfo[idx]
      setProjectEntry(key, { github: { owner: chosen.owner, ownerType: chosen.ownerType, projectNumber: chosen.projectNumber, repo: chosen.repo } })
      bindGithub(b, chosen)
      b.discovered = true; b.kicked = true
      emitBoard(b)
      enqueue(b, () => poll(b))
      send(res, 200, wire(b)); return true
    }

    if (p === '/api/board/local' && m === 'PUT') {
      const body = await readBody(req)
      const key = keyOf(body.project)
      if (!key) { send(res, 400, { error: msg('geral.project-invalido') }); return true }
      if (!Array.isArray(body.cards)) { send(res, 400, { error: msg('kanban.cards-lista') }); return true }
      const b = getBoard(key)
      if (b.source !== 'local') { send(res, 409, { error: msg('kanban.quadro-e-github') }); return true }
      const seen = new Set()
      b.localCards = body.cards.slice(0, MAX_LOCAL).map(sanitizeLocal).filter((c) => c && !seen.has(c.key) && seen.add(c.key))
      persist(b)
      send(res, 200, { ok: true, count: b.localCards.length }); return true
    }

    if ((p === '/api/board/moves' || p === '/api/board/fields') && m === 'POST') {
      const r = acceptWrite(await readBody(req), p.endsWith('moves') ? 'moves' : 'fields')
      if (r.op) send(res, 202, r.queued ? { ok: true, opId: r.op.opId, queued: true } : { ok: true, opId: r.op.opId }); else send(res, r.code, { error: r.error, ...(r.regra ? { regra: r.regra, falta: r.falta } : {}) })
      return true
    }

    if (p === '/api/board/position' && m === 'POST') { // K9
      const r = acceptPosition(await readBody(req))
      if (r.op) send(res, 202, { ok: true, opId: r.op.opId }); else send(res, r.code, { error: r.error })
      return true
    }

    if (p === '/api/board/issues' && m === 'POST') {
      const r = acceptCreate(await readBody(req))
      if (r.op) send(res, 202, { ok: true, opId: r.op.opId }); else send(res, r.code, { error: r.error })
      return true
    }

    if (p === '/api/board/unlink' && m === 'POST') { // K6: volta ao modo local, mantendo os cards locais e descartando a fila
      const key = keyOf((await readBody(req)).project)
      if (!key) { send(res, 400, { error: msg('geral.project-invalido') }); return true }
      const b = getBoard(key)
      const dropped = b.outbox.length
      b.outbox = []; b.sessionCard = {}; b.restore = null
      for (const s of [...b.sugg.values()]) k7Withdraw(b, s) // K7: sugestões abertas deixam de valer
      setProjectEntry(key, { local: true })
      setLocal(b, dropped ? (dropped === 1 ? msg('kanban.local-descartada-1') : msg('kanban.local-descartadas-n', { n: dropped })) : MSG.localChosen, { final: true })
      b.discovered = true; b.kicked = true
      persist(b); schedule(b); emitBoard(b)
      send(res, 200, wire(b)); return true
    }

    if (p === '/api/board/link' && m === 'POST') {
      const r = acceptLink(await readBody(req))
      if (r.error) send(res, r.code, { error: r.error }); else send(res, 200, r)
      return true
    }

    if (p === '/api/board/suggest' && m === 'POST') { // K7
      const r = acceptSuggest(await readBody(req))
      if (r.error) send(res, r.code, { error: r.error }); else send(res, 200, r)
      return true
    }

    if (p === '/api/board/automove' && m === 'POST') { // K7
      const body = await readBody(req)
      const key = keyOf(body.project)
      if (!key) { send(res, 400, { error: msg('geral.project-invalido') }); return true }
      if (typeof body.autoMove !== 'boolean') { send(res, 400, { error: msg('kanban.automove-booleano') }); return true }
      const b = getBoard(key)
      setAutoMove(key, body.autoMove); b.autoMove = body.autoMove
      emitBoard(b)
      send(res, 200, { ok: true, autoMove: b.autoMove }); return true
    }

    if (p === '/api/board/hide' && m === 'POST') {
      const body = await readBody(req)
      const key = keyOf(body.project)
      if (!key) { send(res, 400, { error: msg('geral.project-invalido') }); return true }
      if (typeof body.hidden !== 'boolean') { send(res, 400, { error: msg('kanban.hidden-booleano') }); return true }
      const b = getBoard(key)
      const card = (b.source === 'github' ? b.cards : b.localCards).find((c) => c.key === body.key)
      if (typeof body.key !== 'string' || !card) { send(res, 404, { error: msg('kanban.card-nao-encontrado') }); return true }
      if (body.hidden) b.hidden[card.key] = true; else delete b.hidden[card.key]
      persist(b)
      try { bcast(b.key, 'board.patch', { project: b.key, upserts: [dec(b, card)], removes: [], status: b.status, message: b.message, lastSyncAt: b.lastSyncAt, nextSyncAt: b.nextSyncAt }) } catch {}
      send(res, 200, { ok: true }); return true
    }

    send(res, 404, { error: msg('geral.nao-encontrado') })
    return true
  }

  // V1-38 (#215): card vinculado à sessão (/card <N>), ou null. Só leitura; sem GitHub e sem criar quadro novo no disco.
  function cardOfSession(key, sid) {
    if (!validKey(key) || typeof sid !== 'string') return null
    const b = getBoard(key)
    if (!bound(b) || !Object.hasOwn(b.sessionCard, sid)) return null
    const ck = b.sessionCard[sid]
    const card = b.cards.find((c) => c.key === ck)
    return { key: ck, number: card && Number.isInteger(card.number) ? card.number : null }
  }

  return { snapshot, touch, noteCwd, viewerChanged, refresh, whenIdle, route, stop, sessionEvent, pendingSuggestions, cardOfSession }
}
