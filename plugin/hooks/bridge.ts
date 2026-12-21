// Lógica pura do canal de volta (sem `$`): testável com `claude plugin test`.
import { idiomaAtual, tr } from './idioma'

export type Answers = Record<string, string>
export type RaceResult<T> = { from: 'chat'; value: T } | { from: 'office'; answers: Answers }

// A 1a resposta vale. `native` é o diálogo do Claude; `remote` resolve com as respostas do
// escritório, ou com null se nunca houver (servidor fora do ar, cancelado): null nunca vence.
export function raceAnswer<T>(native: Promise<T>, remote: Promise<Answers | null>): Promise<RaceResult<T>> {
  return new Promise((resolve, reject) => {
    let done = false
    native.then(
      value => {
        if (!done) {
          done = true
          resolve({ from: 'chat', value })
        }
      },
      err => {
        if (!done) {
          done = true
          reject(err)
        }
      },
    )
    remote.then(
      answers => {
        if (answers && !done) {
          done = true
          resolve({ from: 'office', answers })
        }
      },
      () => {},
    )
  })
}

export type QuestionState = { status: 'pending' | 'answered'; answeredBy: 'office' | 'chat' | null; answers: Record<string, string> | null }

// Consulta a pergunta no servidor até alguém do escritório responder, `stop()` virar true
// ou `maxMs` acabar. Devolve as respostas só quando quem respondeu foi o escritório.
export async function pollOffice(
  get: () => Promise<QuestionState | null>,
  opts: { stop: () => boolean; maxMs?: number; pauseMs?: number; paceByElapsed?: boolean; now?: () => number; sleep: (ms: number) => Promise<void> },
): Promise<Record<string, string> | null> {
  const now = opts.now ?? Date.now
  const sleep = opts.sleep
  const end = opts.maxMs === undefined ? Infinity : now() + opts.maxMs
  let errors = 0
  while (!opts.stop() && now() < end) {
    const t0 = now()
    let q: QuestionState | null = null
    try {
      q = await get()
      errors = 0
    } catch {
      if (++errors >= 5) return null
    }
    if (q && q.status === 'answered') return q.answeredBy === 'office' ? q.answers : null
    // `paceByElapsed` (#103): o long-poll do servidor já segurou a consulta; só dorme o que faltar da pausa.
    // O `$.clock.sleep` gasta o orçamento do hook (10 s) e o `$.http.fetch` não, então 120 s de espera exigem isto.
    const pause = opts.pauseMs ?? 700
    const wait = opts.paceByElapsed ? Math.max(0, pause - (now() - t0)) : pause
    if (wait > 0) await sleep(wait)
  }
  return null
}

export type DecisionRace<T> = { from: 'chat'; value: T } | { from: 'office'; decision: 'allow' | 'deny' }

// Permissão (#103): o diálogo do chat (`native`, o `next(e)`) corre contra o escritório; a 1a decisão vale.
// `remote` resolve com `{ decision }` do escritório; qualquer outra coisa (null, sem decisão allow/deny,
// vencido, erro) nunca vence, e o diálogo do chat segue valendo. O erro do `native` é repassado.
export function raceDecision<T>(native: Promise<T>, remote: Promise<{ decision?: string } | null>): Promise<DecisionRace<T>> {
  return new Promise((resolve, reject) => {
    let done = false
    native.then(
      value => {
        if (!done) {
          done = true
          resolve({ from: 'chat', value })
        }
      },
      err => {
        if (!done) {
          done = true
          reject(err)
        }
      },
    )
    remote.then(
      got => {
        const d = got?.decision
        if ((d === 'allow' || d === 'deny') && !done) {
          done = true
          resolve({ from: 'office', decision: d })
        }
      },
      () => {},
    )
  })
}

const clip = (s: unknown, n: number): string => {
  const t = typeof s === 'string' ? s : s == null ? '' : JSON.stringify(s)
  return t.length > n ? `${t.slice(0, n)}…` : t
}

// Alvo resumido de uma chamada de ferramenta, para o evento.
export function summarize(tool: string, a: Record<string, unknown>): string {
  const pick = (...keys: string[]): unknown => keys.map(k => a[k]).find(v => typeof v === 'string' && v !== '')
  if (tool === 'Agent' || tool === 'Task') return clip(pick('description', 'prompt'), 120)
  if (tool === 'AskUserQuestion') {
    const q = a.questions
    return clip(Array.isArray(q) && q[0] && typeof q[0] === 'object' ? (q[0] as Record<string, unknown>).question : '', 120)
  }
  return clip(pick('command', 'file_path', 'path', 'pattern', 'url', 'query', 'description', 'prompt', 'skill') ?? '', 120)
}

// Resposta do diálogo nativo -> mapa pergunta->resposta, para avisar o escritório.
export function nativeAnswers(result: unknown): Answers | null {
  const r = result as { result?: { answers?: unknown } } | undefined
  const a = r?.result?.answers
  if (!a || typeof a !== 'object') return null
  const out: Answers = {}
  for (const [k, v] of Object.entries(a)) out[k] = typeof v === 'string' ? v : JSON.stringify(v)
  return out
}

// ---------------------------------------------------------------------------
// Permissão (#10): o escritório só é consultado quando o diálogo nativo realmente aparece.
// ---------------------------------------------------------------------------

// Modos em que um modo/classificador decide sozinho: nunca se publica nada neles.
export const SILENT_MODES: readonly string[] = ['auto', 'bypassPermissions', 'dontAsk']

// Decide se o pedido de permissão (hook classic.PermissionRequest) vai ao escritório.
// `permission_mode` vem do próprio pedido. O evento só dispara quando uma pessoa/diálogo
// responderia; modo ausente (desconhecido) publica, pois o hook ainda cai no diálogo no prazo.
export function shouldPublishPermission(e: { permission_mode?: string; tool_name?: string }): boolean {
  if (e.tool_name === 'AskUserQuestion') return false
  if (e.permission_mode && SILENT_MODES.includes(e.permission_mode)) return false
  return true
}

// Ferramentas "só no app" (#189, #201): o app do Claude só aceita a aprovação dada na tela dele. Uma decisão devolvida
// por hook (o "Permitir" do escritório) é tratada como aprovação remota. Duas ferramentas ficam só no app, com o aviso
// "Aprove no app do Claude", e o hook devolve direto ao diálogo nativo:
// - `mcp__ccd_session__start_session`: recusa real do app (#189) e regra de origem do turno (V1-25, #194);
// - `ExitPlanMode`: um allow sem `updatedInput` é ignorado, segundo a documentação dos hooks.
// As demais `mcp__ccd_*` (ex.: `mcp__ccd_turn__update_plan`, `mcp__ccd_turn__wrap_up`) são decididas pelo escritório
// (V1-28, #201). Lista fixa, comparação exata (maiúsculas e minúsculas contam): incluir uma ferramenta exige evidência
// registrada no card, e mudar a lista exige teste.
export const ONLY_IN_APP_TOOLS: readonly string[] = ['ExitPlanMode', 'mcp__ccd_session__start_session']
export function isOnlyInApp(toolName: string): boolean {
  return typeof toolName === 'string' && ONLY_IN_APP_TOOLS.includes(toolName)
}

// Recusa do app ao `start_session` (V1-25, #194): o app só abre sessão num turno iniciado por texto digitado nele. O texto
// do escritório entra com origem `plugin` (asUser), então o app recusa. Isto só RECONHECE a recusa para avisar o usuário;
// nunca altera o resultado nem tenta contornar a proteção. Casa por trechos estáveis das mensagens reais do app.
export type SessionRefusal = { motivo: 'remote-control' | 'origem' | 'proposta-rc' }
export type SessionOutcome = SessionRefusal | { tipo: 'proposta' }
export const START_SESSION_TOOL = 'mcp__ccd_session__start_session'
function refusalText(out: unknown, depth = 0): string {
  if (out == null || depth > 4) return ''
  if (typeof out === 'string') return out
  if (Array.isArray(out)) return out.map(x => refusalText(x, depth + 1)).join('\n')
  if (typeof out === 'object') {
    const o = out as Record<string, unknown>
    const parts: string[] = []
    if (typeof o.text === 'string') parts.push(o.text)
    if (o.content !== undefined) parts.push(refusalText(o.content, depth + 1))
    if (o.result !== undefined) parts.push(refusalText(o.result, depth + 1))
    return parts.join('\n')
  }
  return ''
}
export function classifySessionRefusal(tool: string, out: unknown): SessionRefusal | null {
  if (tool !== START_SESSION_TOOL) return null
  const t = refusalText(out).replace(/’/g, "'")
  if (!t) return null
  if (t.includes('Nothing was proposed. The user is working over Remote Control')) return { motivo: 'proposta-rc' }
  if (t.includes("Start sessions only on the user's own words")) return { motivo: 'origem' }
  if (t.includes("can't start that session")) return { motivo: 'remote-control' }
  return null
}

// Resultado do start_session: recusa (motivo) ou proposta aceita (`Proposed "..."`: há um cartão esperando o clique no app).
export function classifySessionResult(tool: string, out: unknown): SessionOutcome | null {
  const r = classifySessionRefusal(tool, out)
  if (r) return r
  if (tool !== START_SESSION_TOOL) return null
  return /^\s*Proposed "/.test(refusalText(out)) ? { tipo: 'proposta' } : null
}

// Link que abre a sessão no app desktop do Claude. O id é o `local_<uuid>` da env CLAUDE_CODE_HOST_SESSION_ID
// (não o id do engine). Qualquer outro valor (fora do app desktop) não gera link.
export function appSessionLink(hostId: unknown): string | null {
  if (typeof hostId !== 'string') return null
  const id = hostId.trim()
  return /^local_[0-9a-f-]{36}$/i.test(id) ? `claude://claude.ai/epitaxy/${id}` : null
}

// Título e initiation do input do start_session (tolerante: campos ausentes viram '').
export function startSessionInfo(input: unknown): { title: string; initiation: string } {
  const o = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  const str = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '')
  return { title: str(o.title, 200) || str(o.name, 200) || str(o.session_title, 200), initiation: str(o.initiation, 40) }
}

// Prazo (epoch ms) para o escritório decidir uma permissão (#84): `now + waitMs`. O engine não manda
// prazo no pedido; o único é este, o que o plugin espera antes de devolver ao diálogo do chat.
// Sem espera válida (<= 0, NaN), não há prazo: devolve undefined e o campo não é enviado.
export function permissionExpiresAt(now: number, waitMs: number): number | undefined {
  if (!Number.isFinite(now) || !Number.isFinite(waitMs) || waitMs <= 0) return undefined
  return Math.round(now + waitMs)
}

// ---------------------------------------------------------------------------
// V1-55 (#254): casamento entre o PermissionRequest e a chamada de ferramenta (tool.call).
// O `next(e)` do classic.PermissionRequest só roda os hooks de settings e volta na hora, vazio: isso NÃO é decisão.
// O diálogo do app segue aberto. O sinal real de "decidido no app" é a chamada (tool.call) assentar: o `next(e)` dela só
// resolve depois da decisão e, se permitida, depois de a ferramenta rodar (tool.run dispara logo após o allow).
// O PermissionRequest não traz tool_use_id; casa-se por agente + ferramenta + entrada.
// ---------------------------------------------------------------------------
export type PermSignal = 'call' | 'turn' | 'abort'
export type PermWaiter = { agentId: string; tool: string; call: PendingCall | null; done: Promise<PermSignal>; resolve: (s: PermSignal) => void; settled: boolean }
export type PendingCall = { seq: number; callId: string; agentId: string; tool: string; key: string; claimed: boolean; waiter: PermWaiter | null }
export type CallRegistry = { calls: PendingCall[]; waiters: Set<PermWaiter>; seq: number }

// Espera do escritório pela permissão (V1-55): padrão 120 s; `ESCRITORIO_PERM_WAIT_MS` (50 ms a 10 min) a encurta, para teste.
export function permWaitMs(raw: unknown, padrao: number): number {
  const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN
  return Number.isFinite(n) && n >= 50 && n <= 600000 ? Math.round(n) : padrao
}

export const createCallRegistry = (): CallRegistry => ({ calls: [], waiters: new Set(), seq: 0 })

const CALL_META_KEYS = ['tool', 'tool_use_id', 'agentId', 'requestMeta', 'tool_name', 'tool_input', 'agent_id']
// Chave estável da entrada: JSON com chaves ordenadas, sem os campos de metadados da chamada.
export function stableInputKey(input: unknown): string {
  const norm = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(norm)
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>
      const out: Record<string, unknown> = {}
      for (const k of Object.keys(o).sort()) out[k] = norm(o[k])
      return out
    }
    return v
  }
  const o = input && typeof input === 'object' && !Array.isArray(input) ? { ...(input as Record<string, unknown>) } : { _: input }
  for (const k of CALL_META_KEYS) delete o[k]
  try {
    return JSON.stringify(norm(o))
  } catch {
    return ''
  }
}

// Registra a chamada no início do tool.call (antes da checagem de permissão).
export function registerCall(reg: CallRegistry, callId: string, agentId: string, tool: string, input: unknown): PendingCall {
  const c: PendingCall = { seq: ++reg.seq, callId, agentId, tool, key: stableInputKey(input), claimed: false, waiter: null }
  reg.calls.push(c)
  return c
}

// A chamada assentou (tool.run, ou o fim do tool.call, inclusive por erro): sai do registro e avisa quem a esperava. Idempotente.
export function settleCall(reg: CallRegistry, c: PendingCall | null | undefined): void {
  if (!c) return
  const i = reg.calls.indexOf(c)
  if (i >= 0) reg.calls.splice(i, 1)
  c.waiter?.resolve('call')
}
export function settleCallById(reg: CallRegistry, callId: string): void {
  if (!callId) return
  for (const c of reg.calls.slice()) if (c.callId === callId) settleCall(reg, c)
}

// Casa um pedido de permissão: a mais antiga pendente, não reivindicada, com a mesma chave exata; senão, se houver uma única
// pendente não reivindicada do mesmo agente e ferramenta, ela. Sem casamento: null.
export function claimCall(reg: CallRegistry, agentId: string, tool: string, input: unknown): PendingCall | null {
  const free = reg.calls.filter(c => !c.claimed && c.agentId === agentId && c.tool === tool)
  const key = stableInputKey(input)
  const hit = free.find(c => c.key === key) ?? (free.length === 1 ? free[0] : null)
  if (hit) hit.claimed = true
  return hit
}

// Fica de olho num pedido de permissão: resolve 'call' quando a chamada casada assenta e 'turn' no fim do turno do agente.
export function watchPermission(reg: CallRegistry, agentId: string, tool: string, input: unknown): PermWaiter {
  let resolve!: (s: PermSignal) => void
  const done = new Promise<PermSignal>(r => (resolve = r))
  const w: PermWaiter = { agentId, tool, call: null, done, settled: false, resolve: s => { if (!w.settled) { w.settled = true; resolve(s) } } }
  w.call = claimCall(reg, agentId, tool, input)
  if (w.call) w.call.waiter = w
  reg.waiters.add(w)
  return w
}

// Solta o vigia (e a reivindicação, para outro pedido poder casar com a chamada se ela seguir pendente).
export function unwatchPermission(reg: CallRegistry, w: PermWaiter): void {
  reg.waiters.delete(w)
  if (w.call && w.call.waiter === w) { w.call.waiter = null; w.call.claimed = false }
}

// Fim de turno do agente ('' = sessão principal): quem espera uma permissão dele recebe 'turn'.
export function endTurnFor(reg: CallRegistry, agentId: string): void {
  for (const w of [...reg.waiters]) if (w.agentId === agentId) w.resolve('turn')
}

// ---------------------------------------------------------------------------
// Arquivos alterados (tool.end.file) e diffs de até 40 linhas.
// ---------------------------------------------------------------------------
export type DiffLine = { kind: 'ctx' | 'add' | 'del' | 'hunk'; text: string }
export type FileChange = { path: string; change: 'add' | 'modify' | 'delete'; added: number; removed: number; preview: DiffLine[] }

export const FILE_TOOLS: readonly string[] = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit']
const MAX_PREVIEW = 40
const MAX_LINE = 200

const lines = (s: unknown): string[] => (typeof s === 'string' && s !== '' ? s.replace(/\r\n/g, '\n').split('\n') : [])
const lt = (s: string): string => (s.length > MAX_LINE ? `${s.slice(0, MAX_LINE)}…` : s)

function capPreview(all: DiffLine[]): DiffLine[] {
  if (all.length <= MAX_PREVIEW) return all.map(l => ({ kind: l.kind, text: lt(l.text) }))
  const head = all.slice(0, MAX_PREVIEW - 1).map(l => ({ kind: l.kind, text: lt(l.text) }))
  head.push({ kind: 'hunk', text: tr('… mais {n} linhas', { n: all.length - (MAX_PREVIEW - 1) }) })
  return head
}

function fromPair(oldS: unknown, newS: unknown): { all: DiffLine[]; added: number; removed: number } {
  const del = lines(oldS)
  const add = lines(newS)
  return {
    all: [...del.map(text => ({ kind: 'del' as const, text })), ...add.map(text => ({ kind: 'add' as const, text }))],
    added: add.length,
    removed: del.length,
  }
}

// Diff real da própria ferramenta (structuredPatch), quando o resultado o traz.
function fromPatch(result: unknown): { all: DiffLine[]; added: number; removed: number } | null {
  const sp = (result as { structuredPatch?: unknown } | undefined)?.structuredPatch
  if (!Array.isArray(sp) || sp.length === 0) return null
  const all: DiffLine[] = []
  let added = 0
  let removed = 0
  for (const h of sp as { oldStart?: number; oldLines?: number; newStart?: number; newLines?: number; lines?: unknown }[]) {
    if (!h || !Array.isArray(h.lines)) return null
    all.push({ kind: 'hunk', text: `@@ -${h.oldStart ?? 0},${h.oldLines ?? 0} +${h.newStart ?? 0},${h.newLines ?? 0} @@` })
    for (const l of h.lines as unknown[]) {
      const s = String(l)
      if (s.startsWith('+')) (all.push({ kind: 'add', text: s.slice(1) }), added++)
      else if (s.startsWith('-')) (all.push({ kind: 'del', text: s.slice(1) }), removed++)
      else all.push({ kind: 'ctx', text: s.startsWith(' ') ? s.slice(1) : s })
    }
  }
  return { all, added, removed }
}

// Monta `file` do tool.end a partir do input (e do resultado, quando ele traz o diff).
// `out` é o resultado de tool.call (`{ result, ... }`). Devolve null se não for ferramenta de arquivo.
export function buildFile(tool: string, input: Record<string, unknown>, out?: unknown): FileChange | null {
  const result = (out as { result?: unknown } | undefined)?.result
  const str = (v: unknown): string => (typeof v === 'string' ? v : '')
  if (tool === 'Edit') {
    const path = str(input.file_path)
    if (!path) return null
    const d = fromPatch(result) ?? fromPair(input.old_string, input.new_string)
    return { path, change: str(input.old_string) === '' ? 'add' : 'modify', added: d.added, removed: d.removed, preview: capPreview(d.all) }
  }
  if (tool === 'Write') {
    const path = str(input.file_path)
    if (!path) return null
    const created = (result as { type?: string } | undefined)?.type !== 'update'
    const d = (!created && fromPatch(result)) || fromPair(created ? '' : (result as { originalFile?: unknown } | undefined)?.originalFile, input.content)
    return { path, change: created ? 'add' : 'modify', added: d.added, removed: d.removed, preview: capPreview(d.all) }
  }
  if (tool === 'MultiEdit') {
    const path = str(input.file_path)
    const edits = Array.isArray(input.edits) ? (input.edits as Record<string, unknown>[]) : []
    if (!path) return null
    const all: DiffLine[] = []
    let added = 0
    let removed = 0
    edits.forEach((ed, i) => {
      const d = fromPair(ed?.old_string, ed?.new_string)
      all.push({ kind: 'hunk', text: `@@ ${tr('edição@@trecho do diff')} ${i + 1}/${edits.length} @@` }, ...d.all)
      added += d.added
      removed += d.removed
    })
    return { path, change: edits.length > 0 && str(edits[0]?.old_string) === '' ? 'add' : 'modify', added, removed, preview: capPreview(all) }
  }
  if (tool === 'NotebookEdit') {
    const path = str(input.notebook_path)
    if (!path) return null
    if (input.edit_mode === 'delete') return { path, change: 'modify', added: 0, removed: 1, preview: [{ kind: 'hunk', text: tr('célula removida') }] }
    const d = fromPair('', input.new_source)
    return { path, change: 'modify', added: d.added, removed: 0, preview: capPreview(d.all) }
  }
  return null
}

// Últimos arquivos alterados por chave (sessão ou sub-agente) desde a pergunta anterior.
export function rememberFile(store: Map<string, FileChange[]>, key: string, f: FileChange): void {
  const list = (store.get(key) ?? []).filter(x => x.path !== f.path)
  list.push(f)
  store.set(key, list.slice(-8))
}
export function takeFiles(store: Map<string, FileChange[]>, key: string): FileChange[] {
  const list = store.get(key) ?? []
  store.delete(key)
  return list.slice(-8)
}

// ---- projeto (chave do escritório)
import type { OfficeProject } from '../types'

function hash(s: string): string {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(36)
}

function slug(s: string): string {
  return (
    s
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'projeto'
  )
}


// Raiz canônica: a do repositório principal (git-common-dir sem o ".git"), para que worktrees
// (<repo>/.claude/worktrees/x) caiam no mesmo escritório do checkout principal.
export function canonicalRoot(commonDir: string, topLevel: string): string {
  const clean = (p: string) => p.trim().replace(/\\/g, '/').replace(/\/+$/, '')
  const common = clean(commonDir)
  if (/\/\.git$/i.test(common) || common.toLowerCase() === '.git') {
    const parent = common.slice(0, -4).replace(/\/+$/, '')
    if (parent) return parent
  }
  return clean(topLevel) // repo bare, submódulo ou sem common-dir: comportamento anterior
}

export function projectFromRoot(root: string): OfficeProject {
  const norm = root.replace(/\\/g, '/').replace(/\/+$/, '')
  const name = norm.split('/').pop() || 'Projeto'
  return { name, key: `${slug(name)}-${hash(norm.toLowerCase())}`, root: norm }
}


// K5 (/card N): argumento do comando. "15" ou "#15" vincula; "0", "-", "nenhum", "desvincular", "none" ou "unlink" desvincula; vazio é ajuda (V1-74: none e unlink).
export type CardArg = { kind: 'link'; number: number } | { kind: 'unlink' } | { kind: 'help' } | { kind: 'invalid'; text: string }
export function parseCardArg(args: string): CardArg {
  const t = String(args ?? '').trim()
  if (!t) return { kind: 'help' }
  if (/^(0|-|nenhum|desvincular|none|unlink)$/i.test(t)) return { kind: 'unlink' }
  const m = /^#?(\d{1,7})$/.exec(t)
  if (m) return { kind: 'link', number: Number(m[1]) }
  return { kind: 'invalid', text: t.slice(0, 40) }
}

// V1-75 (#293): erro que o servidor devolve em POST /api/board/link, no idioma do plugin. Em português: o `error` como veio (ou "o servidor
// respondeu {status}"). Em inglês: traduz por `errorCode`/`errorParams` (um parâmetro pode ser outra mensagem { cod, params, texto }); sem código,
// com código desconhecido, parâmetro faltando ou aninhamento fundo demais, cai em "o servidor respondeu {status}" (nunca na frase em português).
// Cada entrada: a MESMA frase e as MESMAS {variaveis} do catálogo do servidor (server/mensagens.mjs); dev/servidor-idioma-test.mjs confere.
// Cobre tudo que a rota pode devolver: 400/401/403/404/409/413/500 genéricos, os erros do corpo e TODAS as mensagens que o quadro (403) pode ter.
type MapaErro = Record<string, (p: Record<string, unknown>) => string>
export const ERROS_SERVIDOR: MapaErro = {
  'geral.host-recusado': (p) => tr('host/origin recusado', p),
  'geral.token-invalido': (p) => tr('token ausente ou inválido', p),
  'geral.corpo-grande': (p) => tr('corpo grande demais', p),
  'geral.json-invalido': (p) => tr('JSON inválido', p),
  'geral.detalhe': (p) => tr('{detalhe}', p),
  'geral.project-invalido': (p) => tr('project inválido', p),
  'sessao.id-invalido': (p) => tr('sessionId inválido', p),
  'sessao.desconhecida-ou-encerrada': (p) => tr('sessão desconhecida ou encerrada', p),
  'sessao.desconhecida': (p) => tr('sessão desconhecida', p),
  'sessao.titulo-invalido': (p) => tr('title deve ser texto', p),
  'kanban.quadro-nao-ligado': (p) => tr('O quadro deste projeto não está ligado ao GitHub.', p),
  'kanban.number-invalido': (p) => tr('number inválido', p),
  'kanban.card-nao-achei': (p) => tr('Não achei o card #{n} neste Project.', p),
  'kanban.informe-key-number': (p) => tr('informe key ou number', p),
  'kanban.card-nao-encontrado': (p) => tr('card não encontrado', p),
  'kanban.somente-leitura': (p) => tr('O token só tem read:project: o quadro fica somente leitura.', p),
  'kanban.limite-quase': (p) => tr('Limite de uso do GitHub quase esgotado; volta às {hora}.', p),
  'kanban.fila-aviso': (p) => tr('{enviadas}.', p),
  'kanban.fila-aviso-falhas': (p) => tr('{enviadas}; {falhas}.', p),
  'kanban.fila-enviada-1': (p) => tr('1 alteração feita offline foi enviada', p),
  'kanban.fila-enviada-n': (p) => tr('{n} alterações feitas offline foram enviadas', p),
  'kanban.fila-falha-1': (p) => tr('1 não pôde ser aplicada', p),
  'kanban.fila-falha-n': (p) => tr('{n} não puderam ser aplicadas', p),
  'kanban.gh-desconectado': (p) => tr('GitHub desconectado: instale o gh e rode gh auth login.', p),
  'kanban.offline': (p) => tr('Sem conexão com o GitHub; mostrando o último estado salvo.', p),
  'kanban.offline-http': (p) => tr('Sem conexão com o GitHub; mostrando o último estado salvo. (GitHub {status})', p),
  'kanban.token-recusado': (p) => tr('O token do gh foi recusado. Rode gh auth login.', p),
  'kanban.limite-uso': (p) => tr('O GitHub pediu para esperar um pouco (limite de uso).', p),
  'kanban.acesso-negado': (p) => tr('O GitHub negou o acesso (403).', p),
  'kanban.falta-escopo': (p) => tr('Falta o escopo project no gh. Rode: gh auth refresh -s project', p),
  'kanban.erro-github': (p) => tr('Erro do GitHub: {detalhe}', p),
  'kanban.project-nao-achado': (p) => tr('Não encontrei o Project no GitHub (ou o token não tem acesso a ele).', p),
  'kanban.repo-nao-achei': (p) => tr('Não achei o repositório no GitHub.', p),
  'kanban.issue-nao-confirmada': (p) => tr('O GitHub não confirmou a criação da issue.', p),
  'kanban.entrada-nao-confirmada': (p) => tr('O GitHub não confirmou a entrada no Project.', p),
  'kanban.rascunho-nao-criado': (p) => tr('O GitHub não criou o rascunho no Project.', p),
  'kanban.item-nao-lido': (p) => tr('Não consegui ler o item criado.', p),
  'kanban.sem-titulo': (p) => tr('(sem título)', p),
}
const ERRO_PROFUNDIDADE_MAX = 4
const ehObjeto = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
function traduzirErro(cod: unknown, params: unknown, prof: number): string | null {
  if (prof > ERRO_PROFUNDIDADE_MAX || typeof cod !== 'string' || !Object.prototype.hasOwnProperty.call(ERROS_SERVIDOR, cod)) return null
  const p: Record<string, unknown> = {}
  if (ehObjeto(params)) {
    for (const k of Object.keys(params)) {
      const v = params[k]
      if (ehObjeto(v)) {
        const t = typeof v.cod === 'string' ? traduzirErro(v.cod, v.params, prof + 1) : typeof v.texto === 'string' ? v.texto : null // sem código: texto de fora, como veio
        if (t === null) return null
        p[k] = t
      } else if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') p[k] = v
    }
  }
  const fn = ERROS_SERVIDOR[cod]
  for (const m of fn({}).matchAll(/\{(\w+)\}/g)) if (!Object.prototype.hasOwnProperty.call(p, m[1])) return null // parâmetro faltando
  const r = fn(p)
  return typeof r === 'string' && r ? r : null
}
export function erroDoServidor(json: unknown, status: number): string {
  const generico = (): string => tr('o servidor respondeu {status}', { status })
  try {
    const j = ehObjeto(json) ? json : null
    if (idiomaAtual() !== 'en') return j && typeof j.error === 'string' ? j.error : generico()
    return (j && traduzirErro(j.errorCode, j.errorParams, 0)) || generico()
  } catch {
    return generico()
  }
}

// Reenvio do session.start quando o servidor reiniciou e não conhece mais a sessão.
// Só `known === false` conta (servidor antigo não manda o campo); no máximo 1 vez a cada 15 s.
export const RESUME_GAP_MS = 15000
export function shouldResume(known: unknown, lastAt: number, now: number): boolean {
  return known === false && (lastAt === 0 || now - lastAt >= RESUME_GAP_MS || now < lastAt)
}

// V1-22 (#182): sub-agentes vivos guardados (sem o prompt) para reenviar o agent.start quando o servidor reinicia.
export const MAX_LIVE_SUBS = 50
export type LiveSub = { payload: Record<string, unknown>; parentAgentId?: string }
export function rememberSub(map: Map<string, LiveSub>, agentId: string, payload: Record<string, unknown>, parentAgentId?: string): void {
  if (!agentId) return
  const { prompt: _p, promptTruncated: _t, ...rest } = payload
  map.delete(agentId)
  map.set(agentId, { payload: rest, ...(parentAgentId ? { parentAgentId } : {}) })
  while (map.size > MAX_LIVE_SUBS) map.delete(map.keys().next().value as string)
}
export function resumeSubs(map: Map<string, LiveSub>): { payload: Record<string, unknown>; parentAgentId?: string }[] {
  return [...map.values()].map((v) => ({ payload: { ...v.payload, resumed: true }, ...(v.parentAgentId ? { parentAgentId: v.parentAgentId } : {}) }))
}

// ---------------------------------------------------------------------------
// #79: projeto pelo cwd REAL da sessão. O app desktop pré-aquece processos em
// ~/.claude/spares/spare-XXXXXX; a sessão só passa para o repo depois. Por isso o projeto
// é cacheado por cwd e redetectado (com migração de chave) quando o cwd muda.
// ---------------------------------------------------------------------------
export const normCwd = (c: string): string => String(c ?? '').trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
export const sameCwd = (a: string, b: string): boolean => normCwd(a) === normCwd(b)
export const isSpareKey = (key: string | null | undefined): boolean => typeof key === 'string' && key.startsWith('spare-')

// Projeto a partir da saída do git (`--show-toplevel` e `--git-common-dir`, vazios se não é repo).
// Sem git, a pasta do cwd é o projeto. Worktree cai na raiz do principal (canonicalRoot).
export function projectFromGit(top: string, common: string, cwd: string): OfficeProject {
  const t = top.trim()
  return projectFromRoot(t ? canonicalRoot(common, t) : cwd)
}

// Precisa detectar de novo? Sim se não há projeto, se o cwd mudou desde a detecção, ou se (cwd de
// detecção desconhecido, ex.: recarga do mod) o projeto em cache tem chave spare-*.
export function needsRedetect(cached: OfficeProject | null, cachedCwd: string, cwd: string): boolean {
  if (!cached) return true
  if (!cwd) return false
  if (!cachedCwd) return isSpareKey(cached.key)
  return !sameCwd(cachedCwd, cwd)
}

// Plano de migração ao trocar o projeto em cache: só migra se a chave mudou e o session.start já
// foi enviado (ou a chave antiga é spare-…). Encerra a sessão na chave antiga e a inicia na nova (nunca nos dois escritórios).
export function planProjectChange(prev: OfficeProject | null, next: OfficeProject, startSent: boolean): { migrate: boolean; endKey: string | null; startKey: string | null } {
  // Recarga do mod (startSent zerado) com sessão já rodando na chave spare-…: migra assim mesmo, para o session.end chegar na chave antiga.
  if (!prev || prev.key === next.key || !(startSent || isSpareKey(prev.key))) return { migrate: false, endKey: null, startKey: null }
  return { migrate: true, endKey: prev.key, startKey: next.key }
}

// ---------------------------------------------------------------------------
// #41: ferramenta PerguntarAoUsuario (sub-agentes perguntam pela sala de vidro e esperam).
// ---------------------------------------------------------------------------
export const PERGUNTAR_NAME = 'PerguntarAoUsuario'
// #255: nome simples, porque a ferramenta entra pelo hook `tool.list` (mcp: false), não por `$.tool.register`.
export const PERGUNTAR_TOOL = PERGUNTAR_NAME
export type FerramentaSpec = { name: string; description: string; inputSchema?: Record<string, unknown>; isDeferred?: boolean }

// #255: acrescenta ao pool (`tool.list`) as ferramentas do plugin que faltam, como entradas `mcp: false`. Cada uma é montada
// à parte (erro numa vai a `aoErrar` e não derruba a outra); nome já no pool não duplica. Nunca lança: em qualquer falha
// devolve a lista original (a mesma referência).
export function adicionarFerramentas<T extends { name: string }>(lista: readonly T[], spec: readonly FerramentaSpec[], aoErrar?: (nome: string, err: unknown) => void): readonly T[] {
  try {
    const nomes = new Set(lista.map(t => t?.name))
    const extra: T[] = []
    for (const t of spec) {
      let nome = '?'
      try {
        nome = t.name
        if (nomes.has(nome)) continue
        extra.push({ name: nome, description: t.description, mcp: false, inputSchema: t.inputSchema, isDeferred: t.isDeferred ?? false } as unknown as T)
        nomes.add(nome)
      } catch (err) {
        try { aoErrar?.(nome, err) } catch { /* sem log */ }
      }
    }
    return extra.length ? [...lista, ...extra] : lista
  } catch (err) {
    try { aoErrar?.('*', err) } catch { /* sem log */ }
    return lista
  }
}

// #255: nomes da spec que não estão no pool lido (`$.tool.list()`); lista ilegível = null (não prova nada, não avisa).
export function ferramentasFaltando(pool: unknown, spec: readonly { name: string }[]): string[] | null {
  const lista = Array.isArray(pool) ? pool : (pool as { value?: unknown } | null)?.value
  if (!Array.isArray(lista)) return null
  const nomes = new Set(lista.map((t: { name?: string } | null) => t?.name))
  return spec.map(t => t.name).filter(n => !nomes.has(n))
}

export const PERGUNTAR_PRAZO_PADRAO_S = 600 // 10 min: abaixo do teto de 20 min de um hook de ferramenta
export const PERGUNTAR_PRAZO_MIN_S = 1
export const PERGUNTAR_PRAZO_MAX_S = 1200

// V1-75 (#293): funções, porque o idioma só é conhecido em tempo de execução (o que o Claude lê sai no idioma do plugin).
export const perguntarSchema = (): Record<string, unknown> => ({
  type: 'object',
  properties: {
    pergunta: { type: 'string', description: tr('A pergunta ao usuário, objetiva e terminando em ponto de interrogação.') },
    opcoes: { type: 'array', items: { type: 'string' }, maxItems: 4, description: tr('De 2 a 4 respostas possíveis (rótulos curtos). Sem opções, o usuário responde em texto livre.') },
    header: { type: 'string', description: tr('Rótulo curto (até 12 caracteres) ao lado da pergunta.') },
    prazoSegundos: { type: 'number', description: tr('Quanto esperar pela resposta, em segundos (padrão {padrao}, máximo {maximo}). Vencido, a ferramenta devolve "sem resposta".', { padrao: PERGUNTAR_PRAZO_PADRAO_S, maximo: PERGUNTAR_PRAZO_MAX_S }) },
  },
  required: ['pergunta'],
})

export const perguntarDescricao = (): string =>
  tr('Pergunta algo ao usuário e ESPERA a resposta. Use quando precisar de uma decisão que só o usuário pode dar (escopo, escolha entre alternativas, permissão de risco), em vez de terminar o trabalho com a dúvida no relatório. A pergunta aparece na sala de vidro do Escritório de Agentes (e no chat do Claude); vale a primeira resposta. Se o prazo vencer, devolve "sem resposta": então siga pela opção mais segura e registre a pendência no relatório final.')

export type Pergunta = { pergunta: string; opcoes: string[]; header: string; prazoMs: number }

// Valida a entrada da ferramenta; devolve a pergunta normalizada ou a mensagem de erro para o modelo.
export function parsePergunta(input: unknown): Pergunta | { erro: string } {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const pergunta = typeof i.pergunta === 'string' ? i.pergunta.trim() : ''
  if (!pergunta) return { erro: tr('Informe "pergunta" (texto não vazio).') }
  const opcoes = (Array.isArray(i.opcoes) ? i.opcoes : [])
    .filter((o): o is string => typeof o === 'string' && o.trim() !== '')
    .map(o => o.trim().slice(0, 120))
    .slice(0, 4)
  const header = typeof i.header === 'string' ? i.header.trim().slice(0, 12) : ''
  const n = typeof i.prazoSegundos === 'number' && Number.isFinite(i.prazoSegundos) ? i.prazoSegundos : PERGUNTAR_PRAZO_PADRAO_S
  const prazoS = Math.min(PERGUNTAR_PRAZO_MAX_S, Math.max(PERGUNTAR_PRAZO_MIN_S, n))
  return { pergunta: pergunta.slice(0, 600), opcoes, header, prazoMs: Math.round(prazoS * 1000) }
}

// `questions[]` do contrato (§1.2) para o servidor/escritório.
export function perguntaQuestions(p: Pergunta): { question: string; header: string; multiSelect: false; options: { label: string; description: string }[] }[] {
  return [{ question: p.pergunta, header: p.header, multiSelect: false, options: p.opcoes.map(label => ({ label, description: '' })) }]
}

export type AskOutcome<T> = { from: 'chat'; value: T } | { from: 'office'; answers: Answers } | { from: 'timeout' } | { from: 'none' }

// A 1a resposta vale, mas sem travar: o diálogo do chat que rejeita (dispensado, modo -p) não derruba a
// espera pelo escritório; `remote` null = escritório sem resposta; 'timeout' ou `timer` = prazo vencido;
// chat rejeitado e escritório sem resposta = 'none' (ninguém para responder).
export function raceAsk<T>(native: Promise<T>, remote: Promise<Answers | null | 'timeout'>, timer: Promise<unknown>): Promise<AskOutcome<T>> {
  return new Promise(resolve => {
    let done = false
    let nativeFailed = false
    let remoteNull = false
    const fin = (o: AskOutcome<T>) => {
      if (!done) {
        done = true
        resolve(o)
      }
    }
    const check = () => {
      if (nativeFailed && remoteNull) fin({ from: 'none' })
    }
    native.then(
      value => fin({ from: 'chat', value }),
      () => {
        nativeFailed = true
        check()
      },
    )
    remote.then(
      r => {
        if (r === 'timeout') fin({ from: 'timeout' })
        else if (r) fin({ from: 'office', answers: r })
        else {
          remoteNull = true
          check()
        }
      },
      () => {
        remoteNull = true
        check()
      },
    )
    timer.then(() => fin({ from: 'timeout' }), () => {})
  })
}

// V1-61 (#270): no terminal puro o `$.ui.ask` não aceita cancelamento, então o seletor nativo ficaria aberto
// depois que o escritório responde. Só nesse caso (superfícies exatamente ['terminal']) usamos um painel do plugin,
// que o código fecha. Desktop, remotas, várias superfícies, lista vazia (-p) ou erro na leitura seguem no `$.ui.ask`.
export function usaPainelNoTerminal(surfaces: unknown): boolean {
  return Array.isArray(surfaces) && surfaces.length === 1 && surfaces[0] === 'terminal'
}

export const PAINEL_ASK_PREFIXO = 'escritorio-ask-'
// Id do painel: letras, dígitos, `_` e `-` (até 64); único por chamada (sub-agentes perguntam em paralelo).
export function idPainelAsk(seq: number, agora: number): string {
  return `${PAINEL_ASK_PREFIXO}${agora.toString(36)}-${seq}`
}
export const ehPainelAsk = (id: unknown): id is string => typeof id === 'string' && id.startsWith(PAINEL_ASK_PREFIXO)

// Linhas pedidas ao painel: pergunta, contexto, uma por opção (mais a descrição), campo de texto e rodapé.
export function linhasDoPainel(pergunta: string, contexto: string | undefined, opcoes: { rotulo: string; descricao?: string }[]): number {
  const quebra = (t: string) => Math.max(1, Math.ceil(t.length / 70))
  const n = quebra(pergunta) + (contexto ? quebra(contexto) + 1 : 0) + opcoes.reduce((a, o) => a + 1 + (o.descricao ? 1 : 0), 0)
  return Math.min(22, n + 4)
}

// Texto devolvido ao sub-agente.
export function respostaTexto(p: Pergunta, o: AskOutcome<string>): string {
  if (o.from === 'chat') return tr('Resposta do usuário (no chat): {valor}', { valor: o.value })
  if (o.from === 'office') {
    const v = o.answers[p.pergunta] ?? Object.values(o.answers)[0] ?? ''
    return tr('Resposta do usuário (no escritório): {valor}', { valor: v })
  }
  const s = Math.round(p.prazoMs / 1000)
  return o.from === 'timeout'
    ? tr('Sem resposta do usuário em {s} s. Siga pela opção mais segura e registre esta pendência no relatório final.', { s })
    : tr('Sem resposta: não há como perguntar ao usuário agora (sem escritório aberto e sem diálogo no chat). Siga pela opção mais segura e registre esta pendência no relatório final.')
}

// ---------------------------------------------------------------------------
// V1-18 (#178): ferramenta PedirDecisao (GP e LTs pedem decisão com opções) e sinais de "esperando o usuário".
// ---------------------------------------------------------------------------
export const PEDIR_NAME = 'PedirDecisao'
export const PEDIR_TOOL = PEDIR_NAME // #255: idem
export const PEDIR_PRAZO_PADRAO_S = 900 // 15 min: abaixo do teto de 20 min de um hook de ferramenta
export const PEDIR_PRAZO_MIN_S = 1
export const PEDIR_PRAZO_MAX_S = 1200

export const pedirSchema = (): Record<string, unknown> => ({
  type: 'object',
  properties: {
    pergunta: { type: 'string', maxLength: 600, description: tr('A decisão pedida ao usuário, objetiva (ex.: "Aprova X ou Y?").') },
    opcoes: {
      type: 'array',
      minItems: 2,
      maxItems: 4,
      description: tr('De 2 a 4 alternativas. Cada uma com um rótulo curto e, se ajudar, uma descrição com o que muda.'),
      items: {
        type: 'object',
        properties: {
          rotulo: { type: 'string', maxLength: 120, description: tr('Rótulo curto da opção.') },
          descricao: { type: 'string', maxLength: 300, description: tr('O que essa opção implica (opcional).') },
        },
        required: ['rotulo'],
      },
    },
    recomendada: { type: 'string', description: tr('O rótulo (exatamente como em "opcoes") da opção que você recomenda (opcional).') },
    contexto: { type: 'string', maxLength: 1000, description: tr('Por que a decisão é necessária e o que está em jogo (opcional).') },
    prazoSegundos: { type: 'number', description: tr('Quanto esperar pela resposta, em segundos (padrão {padrao}, máximo {maximo}). Vencido, a ferramenta devolve "sem resposta".', { padrao: PEDIR_PRAZO_PADRAO_S, maximo: PEDIR_PRAZO_MAX_S }) },
  },
  required: ['pergunta', 'opcoes'],
})

export const pedirDescricao = (): string =>
  tr('Pede uma DECISÃO ao usuário, com 2 a 4 opções (cada uma com descrição) e, se quiser, uma recomendada, e ESPERA a resposta. É a forma de o Gerente de Projeto e os LTs levarem decisões ao usuário: use-a no lugar de perguntar em texto no fim da resposta ("Aprova X ou Y?"). O pedido aparece na sala de vidro do Escritório de Agentes (e no chat do Claude), o usuário escolhe uma opção ou escreve a própria resposta, e vale a primeira resposta. Se o prazo vencer, devolve "sem resposta": então siga pela opção mais segura e registre a pendência no relatório.')

// V1-75 (#293): as duas ferramentas como o hook `tool.list` as entrega ao pool. Função (o texto sai no idioma do plugin, só conhecido
// em tempo de execução: chame depois de `resolverIdioma`). #41: entram no pool de todos os agentes (inclusive sub-agentes em segundo plano); fora do ToolSearch.
export const toolsSpec = () => [
  { name: PERGUNTAR_NAME, description: perguntarDescricao(), inputSchema: perguntarSchema(), isDeferred: false },
  { name: PEDIR_NAME, description: pedirDescricao(), inputSchema: pedirSchema(), isDeferred: false },
]

export type Decisao = { pergunta: string; opcoes: { rotulo: string; descricao: string }[]; recomendada: number | null; contexto: string; prazoMs: number }

// Valida a entrada da ferramenta; devolve a decisão normalizada ou a mensagem de erro para o modelo.
export function parseDecisao(input: unknown): Decisao | { erro: string } {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const pergunta = typeof i.pergunta === 'string' ? i.pergunta.trim() : ''
  if (!pergunta) return { erro: tr('Informe "pergunta" (texto não vazio).') }
  const opcoes: { rotulo: string; descricao: string }[] = []
  for (const o of Array.isArray(i.opcoes) ? i.opcoes : []) {
    const r = typeof o === 'string' ? o : o && typeof o === 'object' && typeof (o as Record<string, unknown>).rotulo === 'string' ? ((o as Record<string, unknown>).rotulo as string) : ''
    const d = o && typeof o === 'object' && typeof (o as Record<string, unknown>).descricao === 'string' ? ((o as Record<string, unknown>).descricao as string) : ''
    if (r.trim()) opcoes.push({ rotulo: r.trim().slice(0, 120), descricao: d.trim().slice(0, 300) })
  }
  if (opcoes.length < 2 || opcoes.length > 4) return { erro: tr('Informe "opcoes" com de 2 a 4 alternativas (vieram {n}), cada uma com "rotulo".', { n: opcoes.length }) }
  const rec = typeof i.recomendada === 'string' ? i.recomendada.trim().toLowerCase() : ''
  const idx = rec ? opcoes.findIndex(o => o.rotulo.toLowerCase() === rec) : -1
  const contexto = typeof i.contexto === 'string' ? i.contexto.trim().slice(0, 1000) : ''
  const n = typeof i.prazoSegundos === 'number' && Number.isFinite(i.prazoSegundos) ? i.prazoSegundos : PEDIR_PRAZO_PADRAO_S
  const prazoS = Math.min(PEDIR_PRAZO_MAX_S, Math.max(PEDIR_PRAZO_MIN_S, n))
  return { pergunta: pergunta.slice(0, 600), opcoes, recomendada: idx >= 0 ? idx : null, contexto, prazoMs: Math.round(prazoS * 1000) }
}

// `questions[]` do contrato (§1.5) para o servidor/escritório.
export function decisaoQuestions(d: Decisao): { question: string; header: string; multiSelect: false; options: { label: string; description: string }[] }[] {
  return [{ question: d.pergunta, header: tr('Decisão'), multiSelect: false, options: d.opcoes.map(o => ({ label: o.rotulo, description: o.descricao })) }]
}

// Texto devolvido ao agente que pediu a decisão.
export function respostaDecisao(d: Decisao, o: AskOutcome<string>): string {
  if (o.from === 'chat') return tr('Decisão do usuário (chat): {valor}', { valor: o.value })
  if (o.from === 'office') return tr('Decisão do usuário (escritório): {valor}', { valor: o.answers[d.pergunta] ?? Object.values(o.answers)[0] ?? '' })
  const s = Math.round(d.prazoMs / 1000)
  return o.from === 'timeout'
    ? tr('Sem resposta do usuário em {s} s. Siga pela opção mais segura (ou pela recomendada) e registre esta pendência no relatório final.', { s })
    : tr('Sem resposta: não há como perguntar ao usuário agora (sem escritório aberto e sem diálogo no chat). Siga pela opção mais segura e registre esta pendência no relatório final.')
}

// "Esperando o usuário" (kind waiting). Sinal 1: caixa de próximo passo do Claude Desktop (`mcp__ccd_turn__wrap_up` com `ask`).
export const WRAP_UP_TOOL = 'mcp__ccd_turn__wrap_up'
export type Waiting = { question: string; options: string[]; context: string }
export function parseWrapUp(input: unknown): Waiting | null {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const question = typeof i.ask === 'string' ? i.ask.trim().slice(0, 600) : ''
  if (!question) return null
  const options = (Array.isArray(i.actions) ? i.actions : [])
    .map(a => (typeof a === 'string' ? a : a && typeof a === 'object' && typeof (a as Record<string, unknown>).label === 'string' ? ((a as Record<string, unknown>).label as string) : ''))
    .map(l => l.trim().slice(0, 120))
    .filter(Boolean)
    .slice(0, 4)
  const context = typeof i.recap === 'string' ? i.recap.trim().slice(0, 1000) : ''
  return { question, options, context }
}

// Sinal 2: o turno terminou com uma pergunta no último parágrafo. Tira o markdown que fecha o texto (`**`, `_`, crase,
// aspas, parênteses) e exige `?` no fim; um bloco de código no fim não conta. Devolve a última frase com `?` e o fim do texto.
const CLOSERS = /[\s*_`~"'”’)\]>]+$/
export function perguntaNoFimDoTurno(text: unknown): Waiting | null {
  const t = typeof text === 'string' ? text.replace(/\r\n/g, '\n').trim() : ''
  if (!t || /```\s*$/.test(t)) return null
  const paragraphs = t.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean)
  const last = paragraphs[paragraphs.length - 1] ?? ''
  const core = last.replace(CLOSERS, '')
  if (!core.endsWith('?')) return null
  const plain = (x: string) => x.replace(/^\s*(?:[-*+>]|\d+[.)])\s+/, '').replace(/[*_`~]+/g, '').replace(/\s+/g, ' ').trim()
  const sentences = plain(core.split(/\r?\n/).pop() ?? '').split(/(?<=[.!?])\s+/).filter(Boolean)
  const question = (sentences[sentences.length - 1] ?? '').slice(0, 600)
  if (!question.endsWith('?')) return null
  return { question, options: [], context: t.slice(-1000).trim() }
}

// --- Instruções /model e /compact do escritório (card #110) ---------------------------------

export type CommandInstruction = { command: 'model'; args: string; invalid?: true } | { command: 'compact'; instructions: string } | { command: 'exit' }

// `/exit` (L3, #126): encerra a sessão lançada pelo escritório; sem argumentos (com argumentos segue como prompt comum).
// `/model <alias|id>` e `/compact [instruções]` vão pelas APIs próprias; o resto segue pelo prompt.submit.
// `/model` sem argumento abriria o seletor interativo: vira erro claro. Hipótese a confirmar na sessão real (#98): o host pode recusar texto com '/' no prompt.submit (só o fake de teste afirma isso; os tipos não).
export function parseCommandInstruction(text: string): CommandInstruction | null {
  const t = String(text ?? '').trim()
  let m = /^\/model(?:\s+([\s\S]*))?$/i.exec(t)
  if (m) {
    const args = (m[1] ?? '').trim()
    return args.length > MODEL_ARGS_MAX || /[\r\n]/.test(args) ? { command: 'model', args: '', invalid: true } : { command: 'model', args }
  }
  m = /^\/compact(?:\s+([\s\S]*))?$/i.exec(t)
  if (m) return { command: 'compact', instructions: (m[1] ?? '').trim() }
  if (/^\/exit$/i.test(t)) return { command: 'exit' }
  return null
}

export const MODEL_ARGS_MAX = 100
const MODEL_FAMILIES = ['opus', 'sonnet', 'haiku']

// O modelo lido equivale ao pedido? 'sonnet' contra 'claude-sonnet-5-5'. `null` = incerto.
export function sameModel(want: string, got: string): boolean | null {
  const w = String(want ?? '').trim().toLowerCase()
  const g = String(got ?? '').trim().toLowerCase()
  if (!w || !g) return null
  if (w === g) return true
  const strip = (s: string) => s.replace(/^claude-/, '').replace(/\[1m\]$/, '').replace(/\s+/g, '')
  if (strip(w) === strip(g)) return true
  if (MODEL_FAMILIES.includes(strip(w))) return g.includes(strip(w)) // alias de família
  if (g.startsWith(w) || w.startsWith(g)) return true // id sem sufixo de data
  return MODEL_FAMILIES.some(f => w.includes(f)) ? false : null
}

export type CommandResult = { command: 'model' | 'compact' | 'exit'; ok: boolean; model?: string; error?: string }

// Decide o resultado do /model com o modelo lido antes e depois. `ok` só se mudou (e não contradiz o pedido) ou se já era o pedido.
export function modelOutcome(want: string, before: string, after: string, text?: string): CommandResult {
  if (!after) return { command: 'model', ok: false, error: tr('não consegui ler o modelo depois do comando') }
  const eq = sameModel(want, after)
  if (after !== before && eq !== false) return { command: 'model', ok: true, model: after }
  if (after === before && eq === true) return { command: 'model', ok: true, model: after }
  const dica = text ? ` (${String(text).replace(/\s+/g, ' ').slice(0, 80)})` : ''
  if (after !== before) return { command: 'model', ok: false, model: after, error: tr('o modelo mudou para {modelo}, não para "{pedido}"', { modelo: after, pedido: want }) }
  return { command: 'model', ok: false, model: after, error: tr('o modelo continua {modelo}{dica}', { modelo: after || tr('o mesmo'), dica }) }
}

// --- Handoff pedido à sessão (L6, #145) ------------------------------------------------------
// O escritório pede ao Claude que escreva o próprio handoff (instrução com kind 'handoff'). O plugin submete o texto como qualquer
// instrução, marca o prompt.submit correspondente e, no PRÓXIMO turn.complete da sessão principal, devolve a resposta num
// `handoff.result { instructionId, answer }`. Nenhuma outra resposta da sessão vai ao escritório.
export const HANDOFF_ANSWER_MAX = 8000
export type WireInstruction = { id: string; text: string; kind?: string }
export const isHandoffInstruction = (ins: { text?: unknown; kind?: unknown } | null | undefined): boolean =>
  !!ins && ins.kind === 'handoff' && typeof ins.text === 'string' && ins.text.trim().length > 0
export function clipHandoffAnswer(answer: unknown): string {
  const t = typeof answer === 'string' ? answer.trim() : ''
  return t.length > HANDOFF_ANSWER_MAX ? t.slice(0, HANDOFF_ANSWER_MAX) : t
}
export type HandoffResult = { instructionId: string; answer: string; aborted?: true }
export type HandoffTracker = {
  submitted(id: string, text: string): void // a instrução foi entregue ao prompt.submit (guarda se já havia um turno em andamento)
  accepted(text: string): boolean // o prompt.submit do plugin foi aceito: se o hook não viu o início do turno, passa a valer mesmo assim
  onPrompt(text: string): boolean // hook prompt.submit: o prompt rodou agora. Era um handoff? (marca como em curso, sem turno a pular)
  noteSubmit(): void // outra instrução foi submetida pelo plugin: a sessão passa a ter um turno em andamento
  onTurnComplete(e: { agentId?: string; answer?: unknown; isAborted?: boolean }): HandoffResult | null // fim de turno da sessão principal
  busy(): boolean
  pending(): number
}
// Um turno que já estava em andamento quando o handoff foi submetido NUNCA é a resposta dele: o handoff guarda `skip` (quantos fins de turno
// da sessão principal ainda pertencem a turnos anteriores) e só o fim de turno seguinte vira o handoff.result. Se o hook prompt.submit vir o
// texto do handoff começar a rodar, o início do turno é exato e nada é pulado.
export function createHandoffTracker(): HandoffTracker {
  const waiting: { id: string; text: string; behind: boolean }[] = [] // submetido, ainda sem saber quando o turno dele começa
  const running: { id: string; skip: number }[] = [] // o handoff já roda (ou roda depois de `skip` fins de turno)
  let mainBusy = false // há um turno da sessão principal em andamento
  const start = (w: { id: string }, skip: number) => { running.push({ id: w.id, skip }) }
  return {
    submitted(id, text) { waiting.push({ id, text, behind: mainBusy }); if (waiting.length > 20) waiting.shift(); mainBusy = true },
    accepted(text) {
      const i = waiting.findIndex(w => w.text === text)
      if (i < 0) return false
      const w = waiting.splice(i, 1)[0]
      start(w, w.behind ? 1 : 0)
      return true
    },
    onPrompt(text) {
      mainBusy = true
      const i = waiting.findIndex(w => w.text === text)
      if (i < 0) return false
      start(waiting.splice(i, 1)[0], 0)
      return true
    },
    noteSubmit() { mainBusy = true },
    onTurnComplete(e) {
      if (e?.agentId) return null // sub-agente nunca responde
      mainBusy = false
      if (!running.length) return null // sem handoff pendente, a resposta não vai ao escritório
      if (running[0].skip > 0) { running[0].skip--; return null } // fim de um turno que já estava em andamento
      const instructionId = (running.shift() as { id: string }).id
      return { instructionId, answer: clipHandoffAnswer(e?.answer), ...(e?.isAborted ? { aborted: true as const } : {}) }
    },
    busy: () => mainBusy,
    pending: () => waiting.length + running.length,
  }
}

export const COMMAND_PRAZO_MS = 30000
export const POLL_PRAZO_MS = 10000 // V1-88 (#319): prazo do GET /api/instructions; sem ele um servidor pendurado prende o poll para sempre
// Compactar chama o modelo e, no caminho do `command.run` (sessão do app), ainda espera o turno em andamento terminar (o host
// enfileira o comando e só resolve depois da compactação). Por isso 5 min: cobre um turno longo + o resumo. Vencido, vira erro sem retomada.
export const COMPACT_PRAZO_MS = 300000

// V1-30 (#206): por onde esta sessão compacta. 'session' = CLI interativo ($.session.compact); 'command' = sessão headless/SDK
// (app), pelo $.command.run({ command: 'compact' }); '' = nenhum caminho (o escritório avisa antes do handoff).
export type CompactVia = 'session' | 'command' | ''
export function compactVia(interactive: boolean, temCommandRun: boolean): CompactVia {
  return interactive ? 'session' : temCommandRun ? 'command' : ''
}

// O engine recusa $.session.compact em sessão headless (-p / SDK) com "not available in a headless ... session yet".
export function isCompactIndisponivel(err: unknown): boolean {
  const m = err instanceof Error ? err.message : typeof err === 'string' ? err : ''
  return /not available|headless|\(-p\b|SDK\) session/i.test(m)
}

// O `command.run` resolve `{}` mesmo quando um hook veta a compactação. O observador de `session.compact` guarda o resultado da
// última compactação manual/do plugin do líder; skip = veto. Sem nenhuma observação não há confirmação: runCompactCommand devolve erro.
export type CompactSeen = { skip: string | null } | null
export function compactVeto(seen: CompactSeen): string | null {
  return seen && seen.skip ? tr('um hook vetou a compactação') + ' (' + seen.skip.slice(0, 60) + ')' : null
}

// Corrida com prazo: nunca deixa a promessa sem tratamento nem a instrução pendurada.
export function raceDeadline<T>(p: Promise<T>, deadline: Promise<void>): Promise<{ ok: true; value: T } | { ok: false; error: string; timeout?: boolean }> {
  return new Promise(resolve => {
    let done = false
    p.then(
      value => { if (!done) { done = true; resolve({ ok: true, value }) } },
      err => { if (!done) { done = true; resolve({ ok: false, error: errText(err) }) } },
    )
    deadline.then(() => { if (!done) { done = true; resolve({ ok: false, error: tr('o comando não terminou no prazo'), timeout: true }) } }, () => {})
  })
}

export function errText(err: unknown): string {
  const m = err instanceof Error ? err.message : typeof err === 'string' ? err : ''
  const t = (m || tr('erro desconhecido')).replace(/\s+/g, ' ')
  return t.length > 300 ? t.slice(0, 300) + '…' : t // V1-30: o erro do engine aparece inteiro (cortava em 160)
}

// H2 (#31): perfil do plugin (agents/office-*.md) -> papel lógico. Cópia de CONFIG.PROFILE_ROLE (src/00-config.js);
// a tabela canônica está em docs/CONTRACT-v2.md §1.1 e há um teste de cada lado que a confere.
export const PROFILE_ROLE: Readonly<Record<string, string>> = {
  'office-pesquisador': 'research',
  'office-arquiteto': 'architect',
  'office-dev-front': 'frontend',
  'office-dev-back': 'backend',
  'office-qa': 'qa',
  'office-devops': 'devops',
}

export type ProfileInfo = { profile: string; role?: string; roleSource?: 'profile' }

// `escritorio-agentes:office-<p>` ou `office-<p>` -> { profile, role, roleSource: 'profile' }. Perfil desconhecido: só o `profile` cru.
// Qualquer outro tipo (Explore, general-purpose...) devolve null e o evento segue sem os campos novos.
export function profileInfo(subagentType: unknown): ProfileInfo | null {
  const m = /^(?:escritorio-agentes:)?(office-[a-z0-9-]{1,40})$/i.exec(String(subagentType ?? '').trim())
  if (!m) return null
  const profile = m[1].toLowerCase()
  const role = PROFILE_ROLE[profile]
  return role ? { profile, role, roleSource: 'profile' } : { profile }
}

// ---------------------------------------------------------------------------
// H8 (#38): elenco disponível (perfis de agentes em .md). Só leitura, só das 3 pastas conhecidas.
// ---------------------------------------------------------------------------
export type CastSource = 'projeto' | 'usuario' | 'plugin'
export type AgentFile = { name: string; description: string; model: string; tools: string[] | null }
export type CastEntry = { name: string; description: string; model: string; tools: string[] | null; source: CastSource; role?: string }

export const CAST_MAX_FILES = 100
export const CAST_MAX_BYTES = 8 * 1024

const unquote = (s: string): string => {
  const t = s.trim()
  return t.length >= 2 && ((t[0] === '"' && t.endsWith('"')) || (t[0] === "'" && t.endsWith("'"))) ? t.slice(1, -1) : t
}
const splitList = (s: string): string[] =>
  s
    .split(',')
    .map(x => unquote(x))
    .filter(Boolean)

// Frontmatter YAML simples de um perfil (`---` ... `---`): name, description, model e tools. `tools` ausente = null (herda tudo).
// Aceita `tools: A, B`, `tools: [A, B]` e lista YAML (`- A` por linha). Sem frontmatter devolve campos vazios.
export function parseAgentFile(texto: unknown): AgentFile {
  const out: AgentFile = { name: '', description: '', model: '', tools: null }
  const src = String(texto ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  if (!src.startsWith('---\n')) return out
  const end = src.indexOf('\n---', 4)
  const lines = (end < 0 ? src.slice(4) : src.slice(4, end)).split('\n')
  for (let i = 0; i < lines.length; i++) {
    const m = /^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(lines[i])
    if (!m) continue
    const key = m[1].toLowerCase()
    let val = m[2].trim()
    // valor em bloco (`>`, `|`) ou lista YAML: junta as linhas indentadas seguintes
    const block: string[] = []
    if (val === '' || /^[>|][+-]?$/.test(val)) {
      while (i + 1 < lines.length && /^(\s+|-\s)/.test(lines[i + 1])) block.push(lines[++i].trim())
    }
    if (key === 'tools') {
      if (val === '' && block.length === 0) out.tools = null // vazio = ausente: herda tudo
      else if (val === '') out.tools = block.map(b => unquote(b.replace(/^-\s*/, ''))).filter(Boolean)
      else out.tools = splitList(val.replace(/^\[/, '').replace(/\]$/, ''))
      if (out.tools && out.tools.length === 0) out.tools = null // lista vazia = ausente: herda tudo
      continue
    }
    if (block.length) val = block.map(b => b.replace(/^-\s*/, '')).join(' ')
    val = unquote(val)
    if (key === 'name') out.name = val
    else if (key === 'description') out.description = val
    else if (key === 'model') out.model = val
  }
  return out
}

export type CastFs = {
  list: (path: string) => Promise<{ name: string; kind: string; isLink?: boolean }[]>
  read: (path: string, options?: { length?: number }) => Promise<string>
  stat: (path: string) => Promise<{ kind: string; isLink?: boolean }>
}

// Lê os `.md` das pastas dadas (só o nível de topo; ignora link, subpasta, ilegível e nome estranho). No máximo
// CAST_MAX_FILES perfis no total, cada um lido só até CAST_MAX_BYTES. Nunca lê fora das pastas dadas.
// Nome de perfil duplicado entre pastas: vale o da primeira (projeto, depois usuário, depois plugin).
export async function listProfiles(fs: CastFs, dirs: { dir: string; source: CastSource }[]): Promise<CastEntry[]> {
  const out: CastEntry[] = []
  const seen = new Set<string>()
  for (const { dir, source } of dirs) {
    if (!dir || out.length >= CAST_MAX_FILES) continue
    let entries: { name: string; kind: string; isLink?: boolean }[]
    try {
      const st = await fs.stat(dir)
      if (st.kind !== 'dir' || st.isLink) continue
      entries = await fs.list(dir)
    } catch {
      continue
    }
    const files = entries
      .filter(e => e && e.kind === 'file' && !e.isLink && /^[A-Za-z0-9][A-Za-z0-9._ -]{0,100}\.md$/.test(String(e.name)))
      .map(e => String(e.name))
      .sort()
    for (const f of files) {
      if (out.length >= CAST_MAX_FILES) break
      let texto: string
      try {
        texto = await fs.read(`${dir.replace(/[\/]+$/, '')}/${f}`, { length: CAST_MAX_BYTES })
      } catch {
        continue
      }
      const a = parseAgentFile(texto)
      const base = (a.name || f.replace(/\.md$/i, '')).trim()
      if (!base) continue
      const name = source === 'plugin' ? `escritorio-agentes:${base}` : base
      if (seen.has(name.toLowerCase())) continue
      seen.add(name.toLowerCase())
      const role = PROFILE_ROLE[base.toLowerCase()]
      const e: CastEntry = { name, description: a.description, model: a.model, tools: a.tools, source }
      if (role) e.role = role
      out.push(e)
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Primeiro uso (#150): requisitos e diagnóstico do servidor local.
// ---------------------------------------------------------------------------
// Node mínimo = o que o servidor realmente usa: `fetch` e `AbortSignal.timeout` globais (github-sync.mjs) vêm no Node 18.
// Única definição: README.md e plugin/README.md citam o mesmo número (plugin/tests/diagnostico.test.tsx confere).
export const NODE_MIN_MAJOR = 18
export const CLAUDE_MIN_VERSION = '2.1.275'
export const NODE_URL = 'https://nodejs.org/'
export const DEFAULT_PORT = 37821
export const SERVER_PORT = DEFAULT_PORT // padrão; a porta efetiva sai de resolvePort

// #159: porta configurável. Mesma regra do servidor (server/index.mjs) e de tools/sync-pos-merge.mjs:
// 1) env ESCRITORIO_PORT, 2) arquivo ~/.escritorio-agentes/porta, 3) 37821. Válida = inteiro de 1024 a 65535.
export function parsePort(v: unknown): number | null {
  const t = String(v ?? '').trim()
  if (!/^\d+$/.test(t)) return null
  const n = Number(t)
  return n >= 1024 && n <= 65535 ? n : null
}
export function resolvePort(envVal: unknown, fileVal: unknown): { port: number; avisos: string[] } {
  const avisos: string[] = []
  const fonte = (v: unknown, nome: string): number | null => {
    if (v === undefined || v === null || String(v).trim() === '') return null
    const n = parsePort(v)
    if (n === null) avisos.push(tr('Porta inválida em {nome} ({valor}): use um inteiro de 1024 a 65535. Ignorada.', { nome, valor: String(v).trim().slice(0, 20) }))
    return n
  }
  const port = fonte(envVal, 'ESCRITORIO_PORT') ?? fonte(fileVal, '~/.escritorio-agentes/porta') ?? DEFAULT_PORT
  return { port, avisos }
}
export const serverUrl = (port: number): string => `http://127.0.0.1:${port}`
export const SERVER_NAME = 'escritorio-agentes'

// Quem responde em 127.0.0.1:<porta>/api/health: o nosso servidor (200 + name) ou outro programa.
export function classifyHealth(status: number, text: string): 'ours' | 'foreign' {
  if (status !== 200) return 'foreign'
  try {
    return JSON.parse(text)?.name === SERVER_NAME ? 'ours' : 'foreign'
  } catch {
    return 'foreign'
  }
}

// Saída de `node --version` ("v24.1.0") -> major. null se não for uma versão.
export function parseNodeMajor(stdout: unknown): number | null {
  const m = /^v?(\d+)\.\d+/.exec(String(stdout ?? '').trim())
  return m ? Number(m[1]) : null
}

export type NodeCheck = 'ok' | 'sem-node' | 'node-antigo'
export function nodeCheck(run: { exitCode?: number; stdout?: unknown } | null): NodeCheck {
  if (!run || run.exitCode !== 0) return 'sem-node'
  const major = parseNodeMajor(run.stdout)
  if (major === null) return 'sem-node'
  return major < NODE_MIN_MAJOR ? 'node-antigo' : 'ok'
}

export type Problem = 'sem-node' | 'node-antigo' | 'porta-ocupada' | 'nao-subiu'
export function problemMessage(p: Problem, port: number = DEFAULT_PORT): string {
  switch (p) {
    case 'sem-node':
      return tr('O Escritório de Agentes precisa do Node.js {min} ou mais novo, que não foi encontrado no PATH. Instale em {url} e abra o Claude Code de novo.', { min: NODE_MIN_MAJOR, url: NODE_URL })
    case 'node-antigo':
      return tr('O Node.js instalado é antigo demais: o Escritório de Agentes precisa do Node.js {min} ou mais novo. Atualize em {url} e abra o Claude Code de novo.', { min: NODE_MIN_MAJOR, url: NODE_URL })
    case 'porta-ocupada':
      return tr('A porta {porta} está em uso por outro programa, então o servidor do escritório não pode subir. Feche esse programa ou escolha outra porta: escreva o número (1024 a 65535) no arquivo ~/.escritorio-agentes/porta ou defina ESCRITORIO_PORT, e abra o Claude Code de novo.', { porta: port })
    default:
      return tr('O servidor do escritório não respondeu em 5 s (porta {porta}). Rode "node <pasta do plugin>/server/index.mjs" num terminal para ver o erro.', { porta: port })
  }
}

// V1-29 (#202): de quem é um prompt que chegou ao hook `prompt.submit`.
export type PromptSource = 'user' | 'instruction' | 'sistema'
export const OFFICE_PLUGIN_NAME = 'escritorio-agentes'
export const INSTRUCTION_TTL_MS = 120_000
// Origens que não são a pessoa digitando (outra sessão, notificação, agendamento, relay, canal, coordenador, observador).
const SYSTEM_ORIGINS: readonly string[] = ['task-notification', 'scheduled-trigger', 'peer', 'peer-send-message', 'projects-relay', 'channel', 'coordinator', 'observer', 'observer-activity', 'auto-continuation']
// Textos de instruções do escritório entregues à sessão (texto -> expira em), só para engine sem `origin`.
export type PendingInstructions = Map<string, number>
export function rememberInstruction(p: PendingInstructions, text: string, now: number): void {
  for (const [t, exp] of p) if (exp <= now) p.delete(t)
  p.set(text, now + INSTRUCTION_TTL_MS)
}
export function forgetInstruction(p: PendingInstructions, text: string): void {
  p.delete(text)
}
// Com `origin`, a origem decide (o texto pendente nunca decide); sem ela (engine antigo), vale a reserva por texto, com prazo.
export function promptSource(origin: { kind?: string; name?: string } | null | undefined, text: string, pend: PendingInstructions, now: number): PromptSource {
  if (origin && typeof origin.kind === 'string' && origin.kind) {
    if (origin.kind === 'plugin') {
      if (origin.name === OFFICE_PLUGIN_NAME) { pend.delete(text); return 'instruction' }
      return 'sistema'
    }
    return SYSTEM_ORIGINS.includes(origin.kind) ? 'sistema' : 'user'
  }
  const exp = pend.get(text)
  if (exp === undefined) return 'user'
  pend.delete(text)
  return exp > now ? 'instruction' : 'user'
}

// ---------------------------------------------------------------------------
// V1-16 (#173): quem abre o escritório vira o Gerente de Projeto (GP).
// ---------------------------------------------------------------------------

export type GpModo = 'abrir' | 'lt' | 'gp' | 'po' | 'link'
// Argumento do /escritorio: vazio abre (e promove, salvo preferência); `lt` abre sem promover e rebaixa; `gp` força a promoção (V1-74, #292: `tl` vale como `lt` e `pm` como `gp`);
// `po` (V1-47, #224) abre e marca a sessão como Product Owner (sem gravar a preferência `semGp`, que é do `lt`).
// `link` (#269) só gera um endereço de uso único para abrir à mão (WSL, Linux sem desktop): não abre nada nem promove a GP.
export function parseGpArg(args: string): GpModo {
  const a = String(args ?? '').trim().toLowerCase()
  if (a === 'lt' || a === 'tl') return 'lt' // V1-74 (#292): tl = Tech Lead e pm = Project Manager, as siglas em inglês de lt e gp
  if (a === 'gp' || a === 'pm') return 'gp'
  if (a === 'po') return 'po'
  if (a === 'link') return 'link'
  return 'abrir'
}

// V1-86 (#317): `/escritorio nome <nome>` (en: `/office name <name>`) dá nome a esta sessão no escritório; sem texto mostra o atual;
// `--limpar` (ou `--clear`) volta ao padrão. Subcomando à parte de lt/gp/po/link: não abre o escritório nem promove a GP.
// Devolve null quando o argumento não é do subcomando `nome`/`name`. O texto do nome vai só ao servidor (que saneia); nunca a um comando.
export type NomeArg = { acao: 'mostrar' } | { acao: 'limpar' } | { acao: 'definir'; nome: string }
export function parseNomeArg(args: string): NomeArg | null {
  const m = /^\s*(nome|name)(?:\s+([\s\S]*))?$/i.exec(String(args ?? ''))
  if (!m) return null
  const resto = String(m[2] ?? '').trim()
  if (!resto) return { acao: 'mostrar' }
  if (/^--(limpar|clear)$/i.test(resto)) return { acao: 'limpar' }
  return { acao: 'definir', nome: resto }
}

// V1-47 (#224): marcador de papel no brief de uma sessão aberta pelo GP. Só vale uma LINHA ISOLADA `[escritorio:papel=po]`
// (em qualquer posição do texto; espaços nas pontas e maiúsculas não importam); citado no meio de uma frase não conta.
// Quem decide se vale (só o primeiro prompt, nunca rebaixar o GP) é o chamador; aqui é só a leitura do texto.
export type PapelMarcador = 'po'
export function parsePapelMarcador(text: string): PapelMarcador | null {
  for (const linha of String(text ?? '').split(/\r?\n/)) if (/^\s*\[escritorio:papel=po\]\s*$/i.test(linha)) return 'po'
  return null
}

export const semGpKey = (projectKey: string): string => `semGp:${projectKey}`

// Gerente vivo do projeto (a partir de GET /api/state). Sessão encerrada não segura o papel.
export function gerenteAtual(sessions: unknown, selfId: string): { id: string | null; self: boolean } {
  if (!Array.isArray(sessions)) return { id: null, self: false }
  const g = sessions.find((s: any) => s && s.role === 'manager' && s.ended !== true)
  if (!g) return { id: null, self: false }
  const id = String((g as any).id ?? '')
  return { id, self: id === selfId }
}

// Textos da pergunta de assumir o papel: funções, porque o idioma só é conhecido em tempo de execução. Quem compara a resposta usa o mesmo texto que exibiu.
export const gpPergunta = (): string => tr('Já existe um Gerente de Projeto neste projeto. Esta sessão assume o papel?')
export const gpSim = (): string => tr('Sim, assumir')
export const gpNao = (): string => tr('Não, ficar como LT')
export const gpCabecalho = (): string => tr('Gerente de Projeto')
export const GP_PRAZO_MS = 90000

export const GP_SECTION_ID = 'escritorio-agentes:gerente'

// Manual do GP (injetado em prompt.compose enquanto a sessão for GP e devolvido como contexto ao promover).
// Genérico: vale para qualquer projeto de quem instalar o plugin.
export function manualGerente(projeto: string, sessionId = ''): string {
  const nome = String(projeto || tr('este projeto')).slice(0, 80)
  return [
    tr('# Manual do Gerente de Projeto (GP) — {nome}', { nome }),
    '',
    tr('Esta sessão é o Gerente de Projeto de "{nome}" no Escritório de Agentes{sessao}. Você orquestra; não implementa.', { nome, sessao: sessionId ? tr(' (id da sessão: {id})', { id: sessionId }) : '' }),
    '',
    tr('## Seu papel'),
    tr('- Orquestre: quebre o trabalho em cards, mantenha o board (ou a lista de cards) em dia e acompanhe cada frente. Não escreva código de feature você mesmo: delegue a um LT.'),
    tr('- Leve as decisões ao usuário pela ferramenta `PedirDecisao` do escritório. Se ela não estiver disponível, pergunte em texto com opções numeradas.'),
    '',
    tr('## Líderes Técnicos (LTs)'),
    tr('- Abra **um LT por feature/card** (atômico): cada LT cuida de um único card.'),
    tr('- No máximo **2 LTs em paralelo**. Só abra o próximo quando houver vaga.'),
    tr('- Cada LT conduz: Dev (sub-agente) → QA (sub-agente) → PR → revisão do LT → merge. O QA é obrigatório em mudança de comportamento.'),
    tr('- Depois do merge, o LT encerra os sub-agentes e avisa "pronto para dispensar"; você o dispensa/arquiva. O próximo card ganha um LT novo, com contexto limpo.'),
    '',
    tr('## Como abrir um LT'),
    tr('- No Claude Desktop, use as ferramentas de sessão do app (`start_session`). O app só abre a sessão direto quando o pedido foi digitado pelo usuário no app. Se o pedido veio do escritório (origem `plugin`) ou de outra sessão, a abertura é recusada: então **proponha a sessão em cartão** (proposta) e avise o usuário de que ele aprova no app (o escritório mostra "Nova sessão: aprove no app"). O `start_session` é aprovado só no app, nunca pelo escritório.'),
    tr('- No CLI, peça ao usuário para abrir a sessão pelo lançador do escritório (botão "Nova sessão"); ele exige o clique dele.'),
    '',
    tr('## Brief do LT (sempre completo)'),
    tr('- Papel (LT) e o card único: número/link, descrição e critérios de aceite.'),
    tr('- Regras do projeto (o CLAUDE.md e o processo de desenvolvimento do repositório).'),
    tr('- Branch a usar e como nomeá-lo.'),
    tr('- Quem é o GP (o id da sua sessão) e a quem avisar a cada marco.'),
    tr('- Pasta ou nota de estado onde o LT registra o andamento.'),
    tr('- O que é "pronto" (testes passando, QA de acordo, PR aberto, revisado e mesclado) e que, ao terminar, o LT avisa "pronto para dispensar".'),
    '',
    tr('## Como abrir um PO (Product Owner)'),
    tr('- Todo pedido novo do usuário (feature, bug ou ajuste) vai para um **PO**, aberto como **sub-sessão** (`start_session`, não sub-agente), com o título "PO: <assunto>". O PO investiga e cria o card; você não escreve o card.'),
    tr('- O brief do PO **precisa conter**, numa linha só dela (em qualquer posição do brief), exatamente: `[escritorio:papel=po]`. O escritório lê essa linha no primeiro prompt da sessão e a mostra como PO (selo, cor, crachá e mesa próprios), não como LT. Citada no meio de uma frase ou em prompts seguintes, ela é ignorada.'),
    tr('- Depois de aberta, o usuário também pode marcar a sessão como PO com `/escritorio po` ou pelo botão "Marcar como PO" no painel do escritório.'),
    '',
    tr('## Nome e desligar o papel'),
    tr('- Se existir a ferramenta do app para renomear a sessão (`set_session_title`), renomeie esta sessão para "Gerente de Projeto · {nome}".', { nome }),
    tr('- O usuário desliga este papel com `/escritorio lt` ou com o botão "Voltar a LT" no painel do escritório.'),
  ].join('\n')
}

// V1-33 (#210): sonda das APIs do engine (/escritorio-sonda, só com o modo dev). Funções puras: o relatório só carrega
// contagens, tamanhos e status; nunca texto de mensagem, de raciocínio, caminho de transcript ou token.
export type SondaStatus = 'ok' | 'negado' | 'erro'
export type SondaResultado = { id: string; titulo: string; status: SondaStatus; detalhe: string }
export type SondaOpts = { fork: boolean }

// Recusa do host (deny, "not available in a headless session"...) conta como negado; o resto é erro.
export function classificarErroSonda(msg: string): SondaStatus {
  return /\bdeny\b|denied|not available|not allowed|not permitted|refus|recus|nega|forbidden|unsupported|not supported/i.test(msg) ? 'negado' : 'erro'
}

// Mensagem de erro do engine para o relatório: sem caminho (inclusive o do transcript) e sem coisa parecida com token.
// Caminho com espaço (V1-48, #227): o segmento do meio pode ter espaço (`Nome Sobrenome\`, `Program Files (x86)\`); só o último
// termina no espaço. Depois de Users/home o nome do usuário vai até o próximo separador; sem separador depois, oculta até o fim
// da linha (não dá para saber onde termina). Limites: arquivo final com espaço e UNC terminando em pasta com espaço podem sobrar.
const SEP_CAM = String.raw`[\\/]`
const SEG_CAM = String.raw`[^\\/\n'"\x60,;]*`
const FIM_CAM = String.raw`[^\s'"\x60)\]]*`
const GEN_CAM = String.raw`(?:${SEG_CAM}${SEP_CAM}+)*${FIM_CAM}`
const USR_CAM = String.raw`(?:Users|home)${SEP_CAM}+[^\\/\n'"\x60]*(?:${SEP_CAM}+${GEN_CAM})?`
const CORPO_CAM = `(?:${USR_CAM}|${GEN_CAM})`
const CAM_ASPAS = new RegExp(String.raw`(["'\x60])((?:[A-Za-z]:[\\/]|\\\\|~?\/)[^\n]*?)\1`, 'g')
const CAM_DRIVE = new RegExp(String.raw`\b[A-Za-z]:${SEP_CAM}+${CORPO_CAM}`, 'gi')
const CAM_UNC = new RegExp(String.raw`\\\\${CORPO_CAM}`, 'gi')
const CAM_UNIX = new RegExp(String.raw`(^|[\s('"\x60=]|:(?!\/\/)|file:\/\/)~?\/(?=[^\s'"\x60)\]])${CORPO_CAM}`, 'gi')
export function limparErroSonda(msg: string): string {
  return String(msg ?? '')
    .replace(CAM_ASPAS, '$1<caminho>$1')
    .replace(CAM_DRIVE, '<caminho>')
    .replace(CAM_UNC, '<caminho>')
    .replace(CAM_UNIX, '$1<caminho>')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, '<oculto>')
    .replace(/[A-Za-z0-9_\-.]{24,}/g, '<oculto>')
    .replace(/\s+/g, ' ')
    .slice(0, 160)
}

export function sondaNegada(r: unknown): boolean {
  return !!r && typeof r === 'object' && !Array.isArray(r) && ('deny' in (r as object))
}

// `$.session.messages` pode devolver a lista ou um objeto com a lista dentro.
export function linhasDe(r: unknown): unknown[] {
  if (Array.isArray(r)) return r
  const o = r as { messages?: unknown; rows?: unknown } | null
  if (o && Array.isArray(o.messages)) return o.messages
  if (o && Array.isArray(o.rows)) return o.rows
  return []
}

export function contarLinhas(rows: unknown[]): { linhas: number; comUuid: number; primeiroUuid: string | null } {
  let comUuid = 0
  let primeiroUuid: string | null = null
  for (const m of rows) {
    const u = (m as { uuid?: unknown } | null)?.uuid
    if (typeof u === 'string' && u) {
      comUuid++
      if (primeiroUuid === null) primeiroUuid = u
    }
  }
  return { linhas: rows.length, comUuid, primeiroUuid }
}

function blocosDe(m: unknown): unknown[] {
  const o = m as { content?: unknown; message?: { content?: unknown } } | null
  const c = o?.content ?? o?.message?.content
  return Array.isArray(c) ? c : []
}

// Conta blocos de raciocínio nas mensagens `as: 'api'`. Só tamanhos (nunca o texto).
export function contarThinking(rows: unknown[]): { thinking: number; comTexto: number; tamanhos: number[]; redacted: number } {
  let thinking = 0
  let comTexto = 0
  let redacted = 0
  const tamanhos: number[] = []
  for (const m of rows) {
    for (const b of blocosDe(m)) {
      const t = (b as { type?: unknown } | null)?.type
      if (t === 'thinking') {
        thinking++
        const txt = (b as { thinking?: unknown }).thinking
        const n = typeof txt === 'string' ? txt.length : 0
        if (n > 0) comTexto++
        if (tamanhos.length < 20) tamanhos.push(n)
      } else if (t === 'redacted_thinking') redacted++
    }
  }
  return { thinking, comTexto, tamanhos, redacted }
}

export function resumirAgentes(list: unknown): { agentes: number; status: Record<string, number>; comCacheTtl: number } {
  const arr = Array.isArray(list) ? list : []
  const status: Record<string, number> = {}
  let comCacheTtl = 0
  for (const a of arr) {
    const o = a as { taskStatus?: unknown; lastRequest?: { cacheTtl?: unknown } } | null
    const s = typeof o?.taskStatus === 'string' ? o.taskStatus.replace(/[^\w.-]/g, '').slice(0, 20) || 'vazio' : 'sem'
    status[s] = (status[s] ?? 0) + 1
    const ttl = o?.lastRequest?.cacheTtl
    if (ttl !== undefined && ttl !== null && ttl !== '') comCacheTtl++
  }
  return { agentes: arr.length, status, comCacheTtl }
}

export function temComando(list: unknown, nome: string): boolean {
  const arr = Array.isArray(list) ? list : []
  return arr.some(c => (typeof c === 'string' ? c : (c as { name?: unknown } | null)?.name) === nome)
}

const numOuNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export function resumirFork(r: unknown): { isAnswered: boolean | null; reason: string; cacheRead: number | null; cacheCreation: number | null; saida: number | null } {
  const o = (r ?? {}) as { isAnswered?: unknown; reason?: unknown; usage?: Record<string, unknown>; response?: { usage?: Record<string, unknown> } }
  const u = o.usage ?? o.response?.usage ?? {}
  return {
    isAnswered: typeof o.isAnswered === 'boolean' ? o.isAnswered : null,
    reason: typeof o.reason === 'string' ? o.reason.replace(/[^\w .:-]/g, '').slice(0, 40) : '',
    cacheRead: numOuNull(u.cache_read_input_tokens),
    cacheCreation: numOuNull(u.cache_creation_input_tokens),
    saida: numOuNull(u.output_tokens),
  }
}

export function formatarSonda(resultados: SondaResultado[], opts: SondaOpts): string {
  const linhas = resultados.map(r => `[${r.status}] ${r.titulo}: ${r.detalhe}`)
  if (!opts.fork) linhas.push('[pulado] model.fork: não chamado (custa tokens; use /escritorio-sonda --fork)')
  const cont = { ok: 0, negado: 0, erro: 0 }
  for (const r of resultados) cont[r.status]++
  linhas.push(`Resumo: ${cont.ok} ok, ${cont.negado} negado(s), ${cont.erro} erro(s).`)
  return 'Sonda das APIs do engine (modo dev)\n' + linhas.join('\n')
}

// ---------------------------------------------------------------------------
// V1-34 (#211): feed de conversa. Narração (texto do assistente entre as ferramentas) e resposta final do turno, lidas com
// `$.session.messages` (leitura local da transcrição, sem chamada ao modelo) e enviadas como evento `message`.
// ---------------------------------------------------------------------------
export const MSG_TEXTO_MAX = 2000
export type MsgKind = 'narracao' | 'resposta' | 'raciocinio'
export type MsgOut = { role: 'assistant'; kind: MsgKind; text: string; truncated?: true }
export type LoopFeed = { anchor?: string; recuperar: boolean; vistos: string[]; textos: string[]; ultimo: string; raciocinios: string[] }
type LeituraArgs = { last: number } | { after: string }

const MSG_VISTOS_MAX = 60
const MSG_TEXTOS_MAX = 20
const MSG_RECUPERA_LINHAS = 5

// Corta o texto no limite (preferindo o fim de uma palavra) e avisa que foi cortado.
export function cortarMensagem(v: unknown, max = MSG_TEXTO_MAX): { text: string; truncated: boolean } {
  const t = typeof v === 'string' ? v.trim() : ''
  if (t.length <= max) return { text: t, truncated: false }
  let cut = t.slice(0, max)
  const sp = cut.search(/\s\S{0,40}$/)
  if (sp > max * 0.8) cut = cut.slice(0, sp)
  return { text: cut.trimEnd(), truncated: true }
}

// Compara texto ignorando espaços e quebras de linha repetidos.
export function igualTexto(a: unknown, b: unknown): boolean {
  const n = (x: unknown) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : '')
  const na = n(a)
  return na !== '' && na === n(b)
}

export function novoLoopFeed(): LoopFeed {
  return { recuperar: false, vistos: [], textos: [], ultimo: '', raciocinios: [] }
}

// Primeira leitura (ou após perder a âncora): só as últimas linhas. Depois: só o que veio depois da âncora.
export function argsLeitura(f: LoopFeed): LeituraArgs {
  if (f.anchor) return { after: f.anchor }
  return { last: f.recuperar ? MSG_RECUPERA_LINHAS : 1 }
}

// Aplica uma leitura ao estado do loop e devolve as mensagens a emitir, em ordem. Nunca lança.
//  - `deny` (âncora apagada por /compact ou rewind, ou loop ilegível): zera a âncora; a próxima leitura recomeça com `last`.
//  - linhas já enviadas (uuid) e, numa recuperação, textos já enviados não se repetem.
//  - `final`: fim do turno. `answer` (ou, sem ele, o último texto) sai como `resposta`, sem duplicar o texto que já foi narrado.
export function aplicarLeitura(f: LoopFeed, r: unknown, opts: { final?: boolean; answer?: unknown } = {}): MsgOut[] {
  const itens: { uuid: string; text: string }[] = []
  if (sondaNegada(r)) {
    f.anchor = undefined
    f.recuperar = true
  } else {
    const rows = linhasDe(r)
    const recup = f.recuperar
    for (const row of rows) {
      const o = row as { role?: unknown; text?: unknown; uuid?: unknown } | null
      const uuid = typeof o?.uuid === 'string' ? o.uuid : ''
      if (uuid) f.anchor = uuid
      if (o?.role !== 'assistant' || typeof o.text !== 'string' || !o.text.trim()) continue
      if (uuid && f.vistos.includes(uuid)) continue
      if (recup && f.textos.some(t => igualTexto(t, o.text))) continue
      itens.push({ uuid, text: o.text })
    }
    if (rows.length) f.recuperar = false
  }
  const kinds: MsgKind[] = itens.map(() => 'narracao')
  const texts = itens.map(i => i.text)
  if (opts.final) {
    const ans = typeof opts.answer === 'string' ? opts.answer : ''
    if (igualTexto(ans, texts[texts.length - 1])) kinds[kinds.length - 1] = 'resposta'
    else if (ans.trim() && !igualTexto(ans, f.ultimo)) {
      itens.push({ uuid: '', text: ans })
      texts.push(ans)
      kinds.push('resposta')
    } else if (!ans.trim() && itens.length) kinds[kinds.length - 1] = 'resposta'
  }
  const out: MsgOut[] = []
  itens.forEach((it, i) => {
    if (it.uuid) {
      f.vistos.push(it.uuid)
      if (f.vistos.length > MSG_VISTOS_MAX) f.vistos.shift()
    }
    f.textos.push(it.text)
    if (f.textos.length > MSG_TEXTOS_MAX) f.textos.shift()
    f.ultimo = it.text
    const c = cortarMensagem(it.text)
    if (!c.text) return
    out.push({ role: 'assistant', kind: kinds[i], text: c.text, ...(c.truncated ? { truncated: true as const } : {}) })
  })
  return out
}

// ---------------------------------------------------------------------------
// V1-35 (#212): raciocínio (thinking). Lido só no fim do turno, de `$.session.messages({ as: 'api', last: 6 })` (leitura local,
// sem chamada ao modelo). Só entram blocos `thinking` com texto; vazios, só com assinatura e `redacted_thinking` são ignorados.
// O texto do raciocínio nunca vai a log.
// ---------------------------------------------------------------------------
export const RACIOCINIO_TEXTO_MAX = 4000
export const RACIOCINIO_POR_TURNO_MAX = 3 // teto do servidor é 150 `message` por projeto; acima de 3 ficam os 3 MAIS RECENTES (os mais antigos são descartados)
const RACIOCINIO_VISTOS_MAX = 60
const RACIOCINIO_LEITURA = { as: 'api', last: 6 }

// Hash FNV-1a de 32 bits (hex): chave curta do bloco, sem guardar o texto.
function hashCurto(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16) + ':' + s.length
}

function blocosApi(m: unknown): unknown[] {
  const c = (m as { content?: unknown } | null)?.content
  if (Array.isArray(c)) return c
  if (typeof c === 'string' && c.trim()) return [{ type: 'text', text: c }]
  return []
}
// Mensagem de usuário "limpa": a que abre o turno (texto do usuário), não a que só devolve `tool_result`.
function usuarioLimpo(m: unknown): boolean {
  if ((m as { role?: unknown } | null)?.role !== 'user') return false
  const b = blocosApi(m)
  return b.length > 0 && !b.some(x => (x as { type?: unknown } | null)?.type === 'tool_result')
}

// Raciocínios novos do turno atual, em ordem, no máximo RACIOCINIO_POR_TURNO_MAX. Atualiza `vistos` (FIFO, teto 60). Nunca lança.
export function extrairRaciocinios(r: unknown, vistos: string[]): MsgOut[] {
  try {
    if (sondaNegada(r)) return []
    const msgs = linhasDe(r)
    let ini = -1
    for (let i = msgs.length - 1; i >= 0; i--) if (usuarioLimpo(msgs[i])) { ini = i; break }
    if (ini < 0) return []
    const novos: { key: string; text: string }[] = []
    for (const m of msgs.slice(ini + 1)) {
      if ((m as { role?: unknown } | null)?.role !== 'assistant') continue
      for (const b of blocosApi(m)) {
        const o = b as { type?: unknown; thinking?: unknown; signature?: unknown } | null
        if (o?.type !== 'thinking' || typeof o.thinking !== 'string' || !o.thinking.trim()) continue
        const key = hashCurto(typeof o.signature === 'string' && o.signature ? 's' + o.signature : 't' + o.thinking)
        if (vistos.includes(key) || novos.some(n => n.key === key)) continue
        novos.push({ key, text: o.thinking })
      }
    }
    for (const n of novos) {
      vistos.push(n.key)
      if (vistos.length > RACIOCINIO_VISTOS_MAX) vistos.shift()
    }
    const out: MsgOut[] = []
    for (const n of novos.slice(-RACIOCINIO_POR_TURNO_MAX)) {
      const c = cortarMensagem(n.text, RACIOCINIO_TEXTO_MAX)
      if (!c.text) continue
      out.push({ role: 'assistant', kind: 'raciocinio', text: c.text, ...(c.truncated ? { truncated: true as const } : {}) })
    }
    return out
  } catch {
    return []
  }
}

export type LeitorConversa = {
  ler: (args: Record<string, unknown>) => Promise<unknown>
  emitir: (m: MsgOut, agentId?: string) => void
}

// Coordena as leituras por loop (sessão principal ou sub-agente). No máximo UMA leitura em andamento por loop:
// um tool.call que chega durante ela não lê de novo (a próxima leitura pega o que faltou, pela âncora).
export function createConversa() {
  const loops = new Map<string, LoopFeed>()
  const andamento = new Map<string, Promise<void>>()
  const feedDe = (k: string) => {
    let f = loops.get(k)
    if (!f) {
      f = novoLoopFeed()
      loops.set(k, f)
      if (loops.size > 100) loops.delete(loops.keys().next().value as string)
    }
    return f
  }
  const ler = async (d: LeitorConversa, agentId: string | undefined, opts: { final?: boolean; answer?: unknown }) => {
    const k = agentId ?? ''
    const f = feedDe(k)
    let r: unknown
    try {
      r = await d.ler({ ...(agentId ? { agentId } : {}), ...argsLeitura(f) })
    } catch {
      if (!opts.final) return
      r = []
    }
    for (const m of aplicarLeitura(f, r, opts)) {
      try { d.emitir(m, agentId) } catch { /* o envio nunca derruba o hook */ }
    }
  }
  const rodar = (d: LeitorConversa, agentId: string | undefined, opts: { final?: boolean; answer?: unknown }) => {
    const k = agentId ?? ''
    const p = ler(d, agentId, opts).catch(() => {}).finally(() => { if (andamento.get(k) === p) andamento.delete(k) })
    andamento.set(k, p)
    return p
  }
  return {
    // Antes do tool.start. Devolve a leitura em andamento (o chamador pode limitar a espera); se já há uma, não lê de novo.
    aoChamarFerramenta(d: LeitorConversa, agentId?: string): Promise<void> {
      if (andamento.has(agentId ?? '')) return Promise.resolve()
      return rodar(d, agentId, {})
    },
    // No turn.complete: espera a leitura em andamento, lê o que faltou e emite a resposta (sem duplicar).
    async aoFimDoTurno(d: LeitorConversa, agentId: string | undefined, answer: unknown): Promise<void> {
      const k = agentId ?? ''
      const atual = andamento.get(k)
      if (atual) await atual.catch(() => {})
      // V1-35 (#212): raciocínio do turno, antes da narração que faltou e da resposta. Falha ou `deny` aqui nunca impede a resposta.
      try {
        const f = feedDe(k)
        const r = await d.ler({ ...(agentId ? { agentId } : {}), ...RACIOCINIO_LEITURA })
        for (const m of extrairRaciocinios(r, f.raciocinios)) {
          try { d.emitir(m, agentId) } catch { /* o envio nunca derruba o hook */ }
        }
      } catch { /* leitura do raciocínio é só informativa */ }
      await rodar(d, agentId, { final: true, answer })
      if (agentId) loops.delete(k) // o sub-agente acabou: esquece o estado dele
    },
  }
}

// ---------------------------------------------------------------------------
// V1-37 (#214): cache aquecido. Enquanto há sub-agente rodando, o plugin renova o cache do prompt da sessão principal com
// `$.model.fork` (lê o cache, sem ferramentas, sem entrar na conversa). A decisão é pura; o timer e o fork ficam no register.tsx.
// ---------------------------------------------------------------------------
export const KEEPALIVE_MIN_PADRAO = 50
export const KEEPALIVE_MAX_PADRAO = 6
export const keepalivePrompt = (): string => tr('Responda só OK, sem pensar e sem ferramentas.')

// ESCRITORIO_KEEPALIVE_MIN: minutos sem request da main até renovar (aceita fração, ex.: 0.05). 0 desliga; vazio ou inválido volta ao padrão.
export function parseKeepaliveMin(v: unknown): number {
  const t = typeof v === 'string' ? v.trim().replace(',', '.') : ''
  if (!t) return KEEPALIVE_MIN_PADRAO
  const n = Number(t)
  if (!Number.isFinite(n)) return KEEPALIVE_MIN_PADRAO
  return n <= 0 ? 0 : Math.min(n, 24 * 60)
}
// ESCRITORIO_KEEPALIVE_MAX: teto de renovações seguidas (inteiro >= 0; 0 = nenhuma). Vazio ou inválido volta ao padrão.
export function parseKeepaliveMax(v: unknown): number {
  const t = typeof v === 'string' ? v.trim() : ''
  if (!t) return KEEPALIVE_MAX_PADRAO
  const n = Number(t)
  if (!Number.isFinite(n)) return KEEPALIVE_MAX_PADRAO
  return n <= 0 ? 0 : Math.min(Math.floor(n), 100)
}

export type KeepaliveEntrada = {
  agora: number
  ultimoRequestMain: number | null // início do último request que usou o cache (da main; depois de uma renovação, a hora dela)
  subVivo: boolean
  renovacoes: number // seguidas, sem request real da main
  minMs: number
  max: number
  forkDisponivel: boolean
}
export type KeepaliveDecisao = { acao: 'renovar' | 'esperar' | 'parar'; motivo: string; aguardarMs?: number }

export function decidirKeepalive(i: KeepaliveEntrada): KeepaliveDecisao {
  if (!(i.minMs > 0)) return { acao: 'parar', motivo: 'desligado' }
  if (!i.forkDisponivel) return { acao: 'parar', motivo: 'sem-fork' }
  if (!(i.max > 0) || i.renovacoes >= i.max) return { acao: 'parar', motivo: 'teto' }
  if (!i.subVivo) return { acao: 'parar', motivo: 'sem-subagente' }
  if (i.ultimoRequestMain == null) return { acao: 'parar', motivo: 'sem-request' }
  const falta = i.minMs - (i.agora - i.ultimoRequestMain)
  if (falta > 0) return { acao: 'esperar', motivo: 'request-recente', aguardarMs: Math.ceil(falta) }
  return { acao: 'renovar', motivo: 'cache-envelhecendo' }
}

// Sub-agente vivo = `taskStatus` running ou pending numa linha de `$.agent.list()`, ou `status` waiting
// (V1-53, #247: o sub que encerrou o turno preso a tarefa em segundo plano é `completed` em `taskStatus`, mas `waiting` em `status`).
export function haSubVivo(lista: unknown): boolean {
  return linhasDe(lista).some(l => {
    const o = l as { taskStatus?: unknown; status?: unknown } | null
    const s = o?.taskStatus
    return s === 'running' || s === 'pending' || o?.status === 'waiting'
  })
}

// V1-53 (#247): a linha de `$.agent.list()` de um agente (a lista usa `id`; aceita `agentId` por segurança).
export function linhaDoAgente(lista: unknown, agentId: string): unknown {
  if (!agentId) return null
  return linhasDe(lista).find(l => {
    const o = l as { id?: unknown; agentId?: unknown } | null
    return o?.id === agentId || o?.agentId === agentId
  }) ?? null
}
// V1-58 (#258): estado terminal de uma linha de `$.agent.list()`. O engine marca o sub parado (stop_task, TaskStop, interrupt do líder)
// como `status: 'killed'` + `taskStatus: 'killed'` (o valor "stopped" não aparece na lista, mas fica no conjunto por segurança).
// `status` manda; sem `status` string vale o `taskStatus`. `waiting` é vivo MESMO com `taskStatus: 'completed'` (#247: sub preso a tarefa em segundo plano).
const STATUS_TERMINAIS = new Set(['completed', 'failed', 'killed', 'stopped', 'cancelled', 'canceled', 'interrupted', 'aborted'])
const STATUS_DE_PARADA = new Set(['killed', 'stopped', 'cancelled', 'canceled', 'interrupted', 'aborted'])
function statusDaLinha(linha: unknown): string | undefined {
  const o = linha as { status?: unknown; taskStatus?: unknown } | null
  if (typeof o?.status === 'string') return o.status.toLowerCase()
  if (typeof o?.taskStatus === 'string') return o.taskStatus.toLowerCase()
  return undefined
}
// A linha está em estado terminal (o sub não vai mais agir)?
export function linhaTerminal(linha: unknown): boolean {
  const st = statusDaLinha(linha)
  return st !== undefined && STATUS_TERMINAIS.has(st)
}
// V1-77 (#299): a linha diz `waiting` (sub que encerrou o turno preso a tarefa em segundo plano)?
export function linhaEsperando(linha: unknown): boolean {
  return statusDaLinha(linha) === 'waiting'
}
// O fim pela linha foi um sucesso? Só `completed` (killed, stopped, failed... = false).
export function linhaFimOk(linha: unknown): boolean {
  return statusDaLinha(linha) === 'completed'
}
// A linha terminal é uma PARADA (killed/stopped/cancelled...)? Vira `motivo: 'parado'` no agent.end.
export function linhaParada(linha: unknown): boolean {
  const st = statusDaLinha(linha)
  return st !== undefined && STATUS_DE_PARADA.has(st)
}
// Fim do turno de um sub-agente (V1-77, #299): `esperando` se a linha de `$.agent.list()` diz `waiting`; `encerrado` se a linha é terminal;
// qualquer outra coisa (linha `running`/`pending`, outro status, sem linha, lista indisponível) vale a reserva: `esperando` se o sub tem
// tarefa PRÓPRIA pendente. Medido no engine 2.1.345: no `turn.complete` a linha ainda é `running` e só vira `waiting` até ~1,6 s depois.
export type FimDoSub = 'esperando' | 'encerrado'
export function fimDoSub(linha: unknown, bgReserva = 0): FimDoSub {
  const st = statusDaLinha(linha)
  if (st === 'waiting') return 'esperando'
  if (st !== undefined && STATUS_TERMINAIS.has(st)) return 'encerrado'
  return bgReserva > 0 ? 'esperando' : 'encerrado'
}
// V1-77 (#299): quantas tarefas PRÓPRIAS (de `background_tasks` do SubagentStop, que é da sessão inteira) o sub tem pendentes.
// Fora: o próprio sub, status terminal, shell de dono conhecido que seja outro (`donoDe` devolve '' para o líder) e subagente que não seja filho dele.
// Dono desconhecido conta como próprio (a reconciliação corrige em ~4 s).
export function reservaPropria(tarefas: unknown, agentId: string, donoDe: (id: string) => string | undefined, ehFilho: (id: string) => boolean): number {
  if (!Array.isArray(tarefas) || !agentId) return 0
  let n = 0
  for (const t of tarefas) {
    const o = t as { id?: unknown; type?: unknown; status?: unknown } | null
    const id = typeof o?.id === 'string' ? o.id : ''
    if (id === agentId) continue
    if (typeof o?.status === 'string' && STATUS_TERMINAIS.has(o.status.toLowerCase())) continue
    if (String(o?.type ?? '').toLowerCase() === 'subagent') { if (id && ehFilho(id)) n++; continue }
    const dono = id ? donoDe(id) : undefined
    if (dono !== undefined && dono !== agentId) continue
    n++
  }
  return Math.min(50, n)
}
// V1-77 (#299): dono de cada tarefa em segundo plano (`result.backgroundTaskId` do retorno de qualquer ferramenta; '' = líder). Mapa limitado.
export const HANDBACK_TOOL = 'SubagentHandback' // ferramenta pela qual o sub entrega o relatório (modo auto)
export const MAX_DONOS_TAREFA = 300
export function idDaTarefaEmSegundoPlano(saida: unknown): string | undefined {
  const id = (saida as { result?: { backgroundTaskId?: unknown } | null } | null | undefined)?.result?.backgroundTaskId
  return typeof id === 'string' && id ? id.slice(0, 120) : undefined
}
export function lembrarDonoDaTarefa(map: Map<string, string>, tarefaId: string, agentId: string): void {
  map.delete(tarefaId)
  map.set(tarefaId, agentId)
  while (map.size > MAX_DONOS_TAREFA) map.delete(map.keys().next().value as string)
}
// V1-77 (#299): o retorno da ferramenta `SubagentHandback` foi um sucesso (`result.success === true`; recusa, deny e erro não contam).
export function handbackEntregue(saida: unknown): boolean {
  const o = saida as { deny?: unknown; isError?: unknown; result?: { success?: unknown } | null } | null | undefined
  return !!o && typeof o === 'object' && o.deny === undefined && o.isError !== true && o.result?.success === true
}
// V1-77 (#299): UMA regra para o `turn.complete` do sub e para o `agent.report`.
//  parado → encerra `parado`; relatório `failed` → encerra ok:false; entregue (SubagentHandback) → encerra; senão `fimDoSub` (linha e reserva).
export type FimSubEntrada = { parado: boolean; falhou?: boolean; ok: boolean; entregue: boolean; linha: unknown; reserva: number }
export type FimSubDecisao = { acao: 'esperar' | 'encerrar'; ok: boolean; parado?: boolean }
export function decidirFimSub(i: FimSubEntrada): FimSubDecisao {
  if (i.parado) return { acao: 'encerrar', ok: false, parado: true }
  if (i.falhou) return { acao: 'encerrar', ok: false }
  if (i.entregue) return { acao: 'encerrar', ok: i.ok }
  return fimDoSub(i.linha, i.reserva) === 'esperando' ? { acao: 'esperar', ok: i.ok } : { acao: 'encerrar', ok: i.ok }
}
// Precisa ler a lista? Só quando nem o estado (parado/falhou/entregue) decide sozinho.
export const fimSubPrecisaDaLista = (i: Pick<FimSubEntrada, 'parado' | 'falhou' | 'entregue'>): boolean => !i.parado && !i.falhou && !i.entregue
// V1-58: decisão da reconciliação de UM sub vivo contra `$.agent.list()`.
//  - lista não-array (falhou, recusada, timeout): mantém tudo;
//  - linha terminal: fecha (ok só se completed; `parado` se killed/stopped/...);
//  - linha presente sem `status` nem `taskStatus` (ou com valor vivo): mantém;
//  - linha AUSENTE numa lista válida: fecha só na 2ª reconciliação seguida ausente (um spawn recém-criado pode ainda não constar).
export type DecisaoSub = { acao: 'manter' | 'fechar'; ausencias: number; ok?: boolean; parado?: boolean }
export function decidirSub(lista: unknown, agentId: string, ausenciasAnteriores = 0): DecisaoSub {
  if (!Array.isArray(lista)) return { acao: 'manter', ausencias: ausenciasAnteriores }
  const linha = linhaDoAgente(lista, agentId)
  if (!linha) {
    const n = ausenciasAnteriores + 1
    return n >= 2 ? { acao: 'fechar', ausencias: n, ok: false } : { acao: 'manter', ausencias: n }
  }
  if (linhaTerminal(linha)) return { acao: 'fechar', ausencias: 0, ok: linhaFimOk(linha), ...(linhaParada(linha) ? { parado: true } : {}) }
  return { acao: 'manter', ausencias: 0 }
}
// Um sub em espera ainda vale? (compatível com o V1-53; usa a regra do V1-58 acima.) `ausenciasAnteriores` = reconciliações seguidas em que a linha já faltou.
export function subEsperaAindaVale(lista: unknown, agentId: string, ausenciasAnteriores = 0): boolean {
  return decidirSub(lista, agentId, ausenciasAnteriores).acao === 'manter'
}
// `background_tasks` de um Stop do líder: quantas tarefas próprias (shell, monitor, workflow...) seguem em segundo plano.
// Sub-agentes ficam de fora (eles já contam pelo `agent.wait`), e V1-77 (#299) também os shells de dono conhecido que seja sub-agente
// (a lista é da sessão inteira); dono desconhecido ou o líder ('') conta. Sem texto de comando.
export function contarSegundoPlano(tarefas: unknown, donoDe?: (id: string) => string | undefined): number {
  if (!Array.isArray(tarefas)) return 0
  return Math.min(50, tarefas.filter(t => {
    const o = t as { id?: unknown; type?: unknown } | null
    if (String(o?.type ?? '').toLowerCase() === 'subagent') return false
    const dono = donoDe && typeof o?.id === 'string' ? donoDe(o.id) : undefined
    return dono === undefined || dono === ''
  }).length)
}
// V1-57 (#256): effort efetivo da sessão principal, lido de `e.effort.level` dos hooks clássicos de contexto de ferramenta
// (classic.PostToolUse, classic.Stop). Sub-agente (com `agent_id`) não conta; ausente, vazio ou fora do formato: null.
export function effortDoHook(e: unknown): string | null {
  const x = e as { agent_id?: unknown; effort?: { level?: unknown } | null } | null
  if (!x || typeof x !== 'object' || x.agent_id) return null
  const lv = x.effort?.level
  return typeof lv === 'string' && /^[a-z]{2,12}$/.test(lv) ? lv : null
}
// Contagem de `$.agent.list()` por `status` (sonda; só rótulos curtos).
export function contarPorStatus(lista: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  for (const l of linhasDe(lista)) {
    const v = (l as { status?: unknown } | null)?.status
    const k = typeof v === 'string' ? v.replace(/[^\w.-]/g, '').slice(0, 20) || 'vazio' : 'sem'
    out[k] = (out[k] ?? 0) + 1
  }
  return out
}

// Dados do evento `cache.renovado` (só contagens e um motivo curto; nunca o texto do fork).
export type CacheRenovado = { ok: boolean; n?: number; max?: number; lidos?: number | null; motivo?: 'sem-fork' | 'falha'; reason?: string }
export function eventoCache(ok: boolean, extra: { n?: number; max?: number; lidos?: number | null; motivo?: 'sem-fork' | 'falha'; reason?: string }): CacheRenovado {
  const d: CacheRenovado = { ok }
  if (extra.n != null) d.n = extra.n
  if (extra.max != null) d.max = extra.max
  if (extra.lidos != null) d.lidos = extra.lidos
  if (extra.motivo) d.motivo = extra.motivo
  if (extra.reason) d.reason = extra.reason.replace(/[^\w .:-]/g, '').slice(0, 40)
  return d
}
// Linha do feed (a mesma regra do src/10-core.js).
export function linhaCacheRenovado(d: CacheRenovado): string {
  if (d.ok) {
    const lidos = typeof d.lidos === 'number' && d.lidos > 0 ? d.lidos : 0
    return lidos ? `♻️ Cache renovado (${Math.max(1, Math.round(lidos / 1000))} mil tokens lidos do cache)` : '♻️ Cache renovado'
  }
  if (d.motivo === 'sem-fork') return 'Este app não oferece o fork do modelo: o cache aquecido fica desligado nesta sessão.'
  return 'Não consegui renovar o cache do prompt' + (d.reason ? ' (' + d.reason + ')' : '') + '. Avisarei só esta vez.'
}


// ---------------------------------------------------------------------------
// #269: abrir o escritório sem navegador acessível ao plugin (WSL, Linux sem xdg-open).
// Funções puras: a escolha dos abridores e os textos. Nenhum texto daqui leva o token; a URL de ticket não o contém.
// ---------------------------------------------------------------------------

// WSL: `WSL_DISTRO_NAME` preenchido ou `/proc/version` com "microsoft" (sem diferenciar maiúsculas).
export function ehWsl(envDistro: string | null | undefined, procVersion: string | null | undefined): boolean {
  if (String(envDistro ?? '').trim() !== '') return true
  return /microsoft/i.test(String(procVersion ?? ''))
}

export type AlvoAbrir = { arquivo: string; url?: string }

// Lista ordenada de argv a tentar para abrir o alvo. `arquivo` é o lançador local; `url` (só no WSL) é o endereço de ticket.
export function abridores(plataforma: string, wsl: boolean, alvo: AlvoAbrir): string[][] {
  if (plataforma === 'windows') return [['explorer.exe', alvo.arquivo.replace(/\//g, '\\')]]
  if (plataforma === 'macos') return [['open', alvo.arquivo]]
  if (!wsl) return [['xdg-open', alvo.arquivo]]
  if (alvo.url) {
    const u = alvo.url
    return [
      ['wslview', u],
      ['cmd.exe', '/c', 'start', u],
      ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', `Start-Process '${u}'`],
      ['xdg-open', u],
    ]
  }
  return [['wslview', alvo.arquivo], ['xdg-open', alvo.arquivo]]
}

// Motivo curto (sem argv, sem token) de nenhum abridor ter funcionado: cita só os programas tentados.
export function motivoSemAbridor(tentativas: string[][]): string {
  const nomes: string[] = []
  for (const a of tentativas) if (a[0] && !nomes.includes(a[0])) nomes.push(a[0])
  if (!nomes.length) return tr('nenhum abridor disponível')
  return tr('nenhum abridor disponível ({nomes} não funcionou)', { nomes: nomes.join(', ') })
}

export const toastSemNavegadorAoVivo = (): string => tr('Não consegui abrir o navegador; o endereço está na resposta do comando')
export const toastSemNavegadorDemo = (): string => tr('Não consegui abrir o navegador; o caminho do arquivo está na resposta do comando')
export const textoWslAbriu = (): string => tr('Se o navegador não abriu, rode /escritorio link e abra o endereço à mão.')

export function textoLink(url: string): string {
  return tr('Abra este endereço no navegador (vale uma vez, por 10 min): {url}', { url })
}

// Nada abriu no modo ao vivo e o servidor deu um ticket novo.
export function textoFalhaAoVivo(url: string): string {
  return tr('Não consegui abrir o navegador automaticamente. Abra este endereço no navegador (vale uma vez, por 10 min): {url}. Se expirar, rode /escritorio link para gerar outro.', { url })
}

// Nada abriu e nem o ticket saiu (servidor antigo ou sem token).
export function textoSemTicket(): string {
  return tr('Não consegui abrir o navegador automaticamente e o servidor não gerou um endereço de uso único. Atualize o plugin e reinicie o servidor do escritório; depois rode /escritorio link e abra o endereço no navegador.')
}

export function textoLinkIndisponivel(): string {
  return tr('Não consegui gerar o endereço: o servidor do escritório está fora do ar ou é uma versão antiga. Atualize o plugin, reinicie o servidor e rode /escritorio link de novo.')
}

// Caminho do Windows para um arquivo dentro do WSL: \\wsl.localhost\<distro>\home\...
export function caminhoWslParaWindows(distro: string, arquivo: string): string {
  return `\\\\wsl.localhost\\${distro}${arquivo.replace(/\//g, '\\')}`
}

// Demo (sem servidor) e nenhum abridor funcionou: mostra onde está o arquivo (sem token: o Demo não tem).
export function textoFalhaDemo(arquivo: string, motivo: string, wsl: boolean, distro?: string): string {
  const base = tr('Não consegui abrir o navegador ({motivo}). Abra o arquivo à mão: {arquivo}', { motivo, arquivo })
  if (wsl && distro) return tr('{base} (no Windows: {caminho})', { base, caminho: caminhoWslParaWindows(distro, arquivo) })
  return base
}
