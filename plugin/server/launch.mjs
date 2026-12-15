// L1 (#124): lançador de sessão interativa. Funções puras (validação, escape e montagem do comando),
// sem efeito colateral: o servidor decide se executa (spawn) ou só calcula (ESCRITORIO_LAUNCH_DRYRUN=1).
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Msg, msg, bruto } from './mensagens.mjs'

export const PROMPT_MAX = 500
export const NAME_MAX = 60
export const LAUNCH_COOLDOWN_MS = 5000
// V1-57 (#256): listas fechadas de modelo (alias do CLI) e effort. Só estas constantes entram na linha de comando.
export const MODELOS_LANCADOR = Object.freeze(['fable', 'opus', 'sonnet', 'haiku'])
export const EFFORTS_LANCADOR = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max'])
export const EFFORT_ENV = 'CLAUDE_CODE_EFFORT_LEVEL' // vale mais que --effort: sai do ambiente do filho quando há effort escolhido
export const STRIPPED_ENV = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']

// Nome: letras, números, espaço, ponto, sublinhado e hífen (1 a 60). Não começa por hífen ou espaço (nunca vira opção).
const NAME_RE = /^[\p{L}\p{N}._][\p{L}\p{N} ._-]{0,59}$/u

// Quebras de linha (LF, CR, NEL, LS, PS) e demais caracteres de controle, por ponto de código (sem escapes na fonte).
const isBreak = (c) => { const n = c.codePointAt(0); return n === 10 || n === 13 || n === 0x85 || n === 0x2028 || n === 0x2029 }
const isControl = (c) => { const n = c.codePointAt(0); return n < 32 || n === 127 || (n >= 0x80 && n <= 0x9f) || n === 0x2028 || n === 0x2029 }

// V1-73 (#291): `message` é uma mensagem do catálogo (server/mensagens.mjs); `.message` guarda o texto em português e `.msg` a mensagem inteira.
export class LaunchError extends Error {
  constructor(message, code = 400) { const m = message instanceof Msg ? message : bruto(message); super(m.texto); this.msg = m; this.code = code }
}

// Variável de ambiente sem diferenciar maiúsculas (no Windows é `Path`, não `PATH`).
const envGet = (env, name) => { const k = Object.keys(env).find((x) => x.toUpperCase() === name); return k ? env[k] : undefined }
const isAbs = (p) => typeof p === 'string' && p !== '' && path.isAbsolute(p) && (process.platform !== 'win32' || /^([A-Za-z]:[\\/]|\\\\)/.test(p))

// Procura o `claude` só em entradas ABSOLUTAS do PATH (vazias, `.` e relativas são ignoradas: o `cmd` acharia o arquivo da
// pasta do projeto antes do PATH). Extensões do PATHEXT (padrão .COM;.EXE;.BAT;.CMD). `ESCRITORIO_CLAUDE_BIN` vale se for
// um caminho absoluto existente. Pura: o ambiente e o teste de existência entram por parâmetro. Devolve o caminho ou null.
export function resolveClaude(env = process.env, fsExists = fs.existsSync) {
  const bin = envGet(env, 'ESCRITORIO_CLAUDE_BIN')
  if (bin && isAbs(bin) && fsExists(bin)) return bin
  const exts = (envGet(env, 'PATHEXT') || '.COM;.EXE;.BAT;.CMD').split(';').map((e) => e.trim()).filter(Boolean)
  for (const dir of String(envGet(env, 'PATH') || '').split(path.delimiter)) {
    const d = dir.trim().replace(/^"(.*)"$/, '$1')
    if (!isAbs(d)) continue
    for (const ext of exts) {
      const f = path.join(d, 'claude' + ext)
      if (fsExists(f)) return f
    }
  }
  return null
}

// Escape para o `cmd.exe` de um valor que vai ENTRE ASPAS DUPLAS na linha de comando.
// Dentro de aspas o cmd trata & | < > ^ como texto literal, então eles passam intactos.
// Dois caracteres NÃO têm escape seguro e são REJEITADOS (LaunchError, 400):
//   "  fecha as aspas do cmd (aspas escapadas ou dobradas dependem do analisador do programa, não do cmd);
//   %  é expandido pelo cmd (%VAR%) mesmo dentro de aspas, e %% ou ^% não funcionam na linha de comando.
// Também rejeita caracteres de controle (quebra de linha etc.).
// Barras invertidas no FIM do valor são dobradas: antes da aspa de fechamento o analisador de argumentos
// do Windows (CommandLineToArgvW/CRT) leria barra+aspa como aspa literal e engoliria o argumento seguinte.
// O rótulo (nome do campo na mensagem) é uma palavra do produto: os conhecidos viram mensagem, para a tela traduzir.
const ROTULOS = { texto: 'lancador.rotulo-texto', nome: 'lancador.rotulo-nome', prompt: 'lancador.rotulo-prompt', 'caminho do claude': 'lancador.rotulo-caminho-claude', modelo: 'lancador.rotulo-modelo' }
const rotulo = (label) => (Object.hasOwn(ROTULOS, label) ? msg(ROTULOS[label]) : bruto(label))
export function cmdQuote(value, label = 'texto') {
  const s = String(value)
  if (s.includes('"')) throw new LaunchError(msg('lancador.aspas', { rotulo: rotulo(label) }))
  if (s.includes('%')) throw new LaunchError(msg('lancador.percent', { rotulo: rotulo(label) }))
  if ([...s].some(isControl)) throw new LaunchError(msg('lancador.controle', { rotulo: rotulo(label) }))
  return '"' + s.replace(/(\\+)$/, '$1$1') + '"'
}

export function validateName(name) {
  const n = typeof name === 'string' ? name.trim() : ''
  if (!n) throw new LaunchError(msg('lancador.nome-obrigatorio'))
  if (!NAME_RE.test(n)) throw new LaunchError(msg('lancador.nome-invalido', { max: NAME_MAX }))
  return n
}

export function validatePrompt(prompt) {
  const p = typeof prompt === 'string' ? prompt.trim() : ''
  if (!p) throw new LaunchError(msg('lancador.prompt-obrigatorio'))
  if (p.length > PROMPT_MAX) throw new LaunchError(msg('lancador.prompt-longo', { max: PROMPT_MAX }))
  if ([...p].some(isBreak)) throw new LaunchError(msg('lancador.prompt-uma-linha'))
  // Um prompt que começa por "-" seria lido pelo claude como opção (ex.: --dangerously-skip-permissions).
  if (p.startsWith('-')) throw new LaunchError(msg('lancador.prompt-hifen'))
  cmdQuote(p, 'prompt') // rejeita " % e controle
  return p
}

// Valida um item opcional contra a lista fechada: ausente, null ou "" = sem flag (null); fora da lista = LaunchError 400.
// Compara por igualdade exata (sem trim nem caixa) e devolve a CONSTANTE da lista, nunca o texto recebido.
function validateChoice(value, list, label) {
  if (value === undefined || value === null || value === '') return null
  const found = typeof value === 'string' ? list.find((x) => x === value) : undefined
  if (!found) throw new LaunchError(msg('lancador.escolha-invalida', { rotulo: rotulo(label), lista: list.join(', ') }))
  return found
}
export const validateModel = (v) => validateChoice(v, MODELOS_LANCADOR, 'modelo')
export const validateEffort = (v) => validateChoice(v, EFFORTS_LANCADOR, 'effort')

// Cópia do ambiente SEM as variáveis de API (no Windows os nomes não diferenciam maiúsculas).
// Com `effort` escolhido, também sem CLAUDE_CODE_EFFORT_LEVEL (ela vence o --effort); em Padrão (sem effort) não mexe.
export function childEnv(base = process.env, { effort = null } = {}) {
  const strip = new Set(STRIPPED_ENV)
  if (effort) strip.add(EFFORT_ENV)
  const env = {}
  for (const [k, v] of Object.entries(base)) if (!strip.has(k.toUpperCase())) env[k] = v
  return env
}

export const envHasApiVars = (env) => Object.keys(env).some((k) => STRIPPED_ENV.includes(k.toUpperCase()))

// Monta o comando: cmd.exe /d /v:off /s /k "<claude> -n "<nome>" --session-id <uuid> [--model <m>] [--effort <e>] "<prompt>"" (cwd = pasta do projeto).
// Sem `-p` e sem `--bare`: sessão interativa normal. /v:off desliga a expansão atrasada (!). /s: o cmd remove só a primeira e a
// última aspa da linha. A linha vai pronta (windowsVerbatimArguments): o único analisador é o do cmd, e o escape acima o cobre.
export function buildLaunch({ cwd, name, prompt, claudeBin, model, effort, sessionId = crypto.randomUUID() }) {
  const n = validateName(name)
  const p = validatePrompt(prompt)
  const m = validateModel(model)
  const ef = validateEffort(effort)
  if (typeof cwd !== 'string' || !cwd) throw new LaunchError(msg('lancador.pasta-desconhecida'))
  if (typeof claudeBin !== 'string' || !claudeBin) throw new LaunchError(msg('lancador.claude-ausente'), 503)
  let bin
  try { bin = cmdQuote(claudeBin, 'caminho do claude') } catch (e) { throw new LaunchError(msg('lancador.caminho-claude-invalido', { detalhe: e instanceof LaunchError ? e.msg : bruto(e.message) }), 503) }
  // Uma só camada de cmd, sem `start`: a pasta vai em `cwd` do spawn e o `/s` faz o cmd tirar só as aspas externas da linha.
  const tail = [bin, '-n', cmdQuote(n, 'nome'), '--session-id', sessionId, ...(m ? ['--model', m] : []), ...(ef ? ['--effort', ef] : []), cmdQuote(p, 'prompt')].join(' ')
  return { sessionId, name: n, model: m, effort: ef, file: 'cmd.exe', args: ['/d', '/v:off', '/s', '/k', '"' + tail + '"'], cwd }
}

// ---------- L3 (#126): encerrar à força ----------
// Só vale para o PID que o próprio escritório lançou (Map `launched` no servidor). Windows: taskkill /T /F /PID <pid>
// (spawn com argumentos separados, sem shell). O /T leva a árvore (cmd.exe + claude). Funções puras + um executor injetável.
export const KILL_IMAGE = 'cmd.exe' // o PID guardado é o do cmd /k que hospeda o claude
const validPid = (pid) => Number.isSafeInteger(pid) && pid > 0

// Comando calculado (nunca executa). Lança LaunchError(400) se o PID não for um inteiro positivo.
export function buildKill(pid) {
  if (!validPid(pid)) throw new LaunchError(msg('lancador.pid-invalido'))
  return { file: 'taskkill', args: ['/T', '/F', '/PID', String(pid)] }
}
// Consulta que confere se o PID ainda é o processo lançado (o Windows reaproveita PIDs): tasklist /FI "PID eq N" /NH /FO CSV.
export function buildProbe(pid) {
  if (!validPid(pid)) throw new LaunchError(msg('lancador.pid-invalido'))
  return { file: 'tasklist', args: ['/FI', 'PID eq ' + pid, '/NH', '/FO', 'CSV'] }
}

// Executa um comando (file + args, sem shell) e devolve { code, stdout }. Prazo de 10 s.
export function runFile(file, args, spawnFn, timeoutMs = 10000) {
  return new Promise((resolve) => {
    let out = '', done = false
    const fin = (v) => { if (!done) { done = true; clearTimeout(t); resolve(v) } }
    let child
    try { child = spawnFn(file, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], shell: false }) } catch (e) { return resolve({ code: -1, stdout: '', error: e.message }) }
    const t = setTimeout(() => { try { child.kill() } catch {} fin({ code: -1, stdout: out, error: 'prazo' }) }, timeoutMs)
    if (child.stdout) child.stdout.on('data', (d) => { if (out.length < 4096) out += d })
    child.once('error', (e) => fin({ code: -1, stdout: out, error: e.message }))
    child.once('close', (code) => fin({ code: code === null ? -1 : code, stdout: out }))
  })
}

// Mata a árvore do PID. Resultado: { status: 'killed' | 'gone' | 'failed', ... }.
//  - 'gone': o PID já não existe, ou foi reaproveitado por outro programa (não é `expectImage`): nada foi morto.
//  - 'failed': o taskkill falhou (acesso negado etc.): o PID continua guardado para nova tentativa.
// `run(file, args)` e `expectImage` são injetáveis (o teste usa um processo falso, nunca um processo real do usuário).
export async function killTree(pid, { run, expectImage = KILL_IMAGE } = {}) {
  const probe = buildProbe(pid)
  const kill = buildKill(pid)
  const p = await run(probe.file, probe.args)
  if (p.code !== 0) { const m = msg('lancador.consulta-falhou', { codigo: p.code }); return { status: 'failed', error: m.texto, errorMsg: m } }
  const line = String(p.stdout || '').split(/\r?\n/).find((l) => l.trim().startsWith('"'))
  const image = line ? line.split('","')[0].replace(/^"/, '').toLowerCase() : ''
  if (!image) return { status: 'gone' }
  if (expectImage && image !== String(expectImage).toLowerCase()) return { status: 'gone', reused: image }
  const k = await run(kill.file, kill.args)
  if (k.code === 0) return { status: 'killed' }
  if (k.code === 128) return { status: 'gone' } // taskkill: processo não encontrado
  const m = msg('lancador.taskkill-falhou', { codigo: k.code })
  return { status: 'failed', error: m.texto, errorMsg: m }
}
