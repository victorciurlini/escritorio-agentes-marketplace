import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { OfficeProject, PainelAsk } from '../types'
import { adicionarFerramentas, ferramentasFaltando, createCallRegistry, permWaitMs, endTurnFor, registerCall, settleCall, settleCallById, unwatchPermission, watchPermission, type PendingCall, type PermWaiter, PEDIR_NAME, PEDIR_TOOL, toolsSpec, WRAP_UP_TOOL, decisaoQuestions, parseDecisao, parseWrapUp, perguntaNoFimDoTurno, respostaDecisao, FILE_TOOLS, PERGUNTAR_NAME, PERGUNTAR_TOOL, buildFile, parsePergunta, perguntaQuestions, raceAsk, respostaTexto, needsRedetect, parseCardArg, planProjectChange, projectFromGit, nativeAnswers, shouldResume, pollOffice, raceAnswer, raceDecision, rememberFile, shouldPublishPermission, isOnlyInApp, classifySessionRefusal, classifySessionResult, appSessionLink, startSessionInfo, START_SESSION_TOOL, permissionExpiresAt, summarize, takeFiles, COMMAND_PRAZO_MS, POLL_PRAZO_MS, COMPACT_PRAZO_MS, compactVia, compactVeto, isCompactIndisponivel, type CompactSeen, createHandoffTracker, isHandoffInstruction, errText, modelOutcome, parseCommandInstruction, raceDeadline, profileInfo, listProfiles, classifyHealth, nodeCheck, problemMessage, resolvePort, serverUrl, rememberSub, resumeSubs, parseGpArg, parseNomeArg, type NomeArg, ehWsl, abridores, motivoSemAbridor, toastSemNavegadorAoVivo, toastSemNavegadorDemo, textoWslAbriu, textoLink, textoFalhaAoVivo, textoSemTicket, textoLinkIndisponivel, textoFalhaDemo, parsePapelMarcador, semGpKey, gerenteAtual, manualGerente, gpPergunta, gpSim, gpNao, gpCabecalho, GP_PRAZO_MS, GP_SECTION_ID, classificarErroSonda, limparErroSonda, sondaNegada, linhasDe, contarLinhas, contarThinking, resumirAgentes, temComando, resumirFork, formatarSonda, createConversa, parseKeepaliveMin, parseKeepaliveMax, decidirKeepalive, haSubVivo, linhaDoAgente, decidirFimSub, fimSubPrecisaDaLista, HANDBACK_TOOL, handbackEntregue, idDaTarefaEmSegundoPlano, lembrarDonoDaTarefa, linhaEsperando, reservaPropria, decidirSub, contarSegundoPlano, contarPorStatus, eventoCache, keepalivePrompt, erroDoServidor, type LeitorConversa, type SondaResultado, type GpModo, type LiveSub } from './bridge'
import { effortDoHook, forgetInstruction, promptSource, rememberInstruction, type PendingInstructions } from './bridge'
import type { CastSource } from './bridge'
import type { Problem } from './bridge'
import type { CommandInstruction, CommandResult } from './bridge'
import type { AskOutcome, FileChange, QuestionState, Waiting } from './bridge'
import { ehPainelAsk, idPainelAsk, linhasDoPainel, usaPainelNoTerminal } from './bridge'
import { definirIdioma, detectarIdioma, ehEtiqueta, tr, type Idioma } from './idioma'

// V1-74 (#292): idioma do que o usuário lê vindo do plugin. Regra: ESCRITORIO_LANG > arquivo ~/.escritorio-agentes/idioma > sistema
// (detectarIdioma, em idioma.ts). Resolvido UMA vez por carga do módulo; o hot reload zera o módulo, por isso todo caminho que pode
// rodar antes do session.start aguarda `resolverIdioma` (ui.render, command.run, tool.call, classic.PermissionRequest e o ensureServer).
// Nunca lança e só faz leituras locais e rápidas (env, um arquivo pequeno, session.info). ATENÇÃO: `$.env.get` só aceita nome LITERAL.
async function lerIdioma($: EngineInterface): Promise<Idioma> {
  let env: unknown
  try { env = await $.env.get('ESCRITORIO_LANG') } catch { env = undefined }
  if (ehEtiqueta(env)) return detectarIdioma({ env })
  let arquivo: unknown
  try {
    const home = (await $.env.get('USERPROFILE')) || (await $.env.get('HOME')) || ''
    if (home) arquivo = await $.fs.read(`${String(home).replace(/\\/g, '/')}/.escritorio-agentes/idioma`)
  } catch {
    arquivo = undefined // sem arquivo: segue para o sistema
  }
  if (ehEtiqueta(arquivo)) return detectarIdioma({ arquivo })
  let plataforma: string | undefined
  try { plataforma = String((await $.session.info())?.platform ?? '') } catch { plataforma = undefined }
  let intl: unknown
  try { intl = typeof Intl !== 'undefined' ? new Intl.DateTimeFormat().resolvedOptions().locale : undefined } catch { intl = undefined }
  let lcAll: unknown
  let lcMessages: unknown
  let lang: unknown
  try { lcAll = await $.env.get('LC_ALL') } catch { lcAll = undefined }
  try { lcMessages = await $.env.get('LC_MESSAGES') } catch { lcMessages = undefined }
  try { lang = await $.env.get('LANG') } catch { lang = undefined }
  return detectarIdioma({ plataforma, intl, lcAll, lcMessages, lang })
}
let idiomaP: Promise<void> | null = null
function resolverIdioma($: EngineInterface): Promise<void> {
  if (!idiomaP) idiomaP = lerIdioma($).then(definirIdioma, () => {}) // nunca rejeita: sem leitura, fica o padrão ('pt')
  return idiomaP
}

// Projeto desta sessão (raiz git ou pasta atual). Um escritório por projeto.
const project = atom({ plugin: 'escritorio-agentes', key: 'project' } as const, null, {
  shape: 'project-1',
})

// cwd com que o projeto em cache foi detectado, se a sessão já enviou session.start e a detecção em curso.
let projCwd = ''
let startSent = false
let detecting: Promise<OfficeProject> | null = null

// cwd real da sessão: `$.session.cwd()`, senão o do session.start.
async function currentCwd($: EngineInterface): Promise<string> {
  try {
    const c = await $.session.cwd()
    if (c) return c
  } catch {
    // sem leitura: cai no cwd do session.start
  }
  return startCwd
}

// Detecta o projeto rodando `git -C <cwd>` (e não na pasta do processo, que pode ser a spare-*).
async function detectProject($: EngineInterface, cwd: string): Promise<OfficeProject> {
  let top = ''
  let common = ''
  const git = (args: string[]) => $.process.run(cwd ? ['git', '-C', cwd, ...args] : ['git', ...args], { timeoutMs: 5000 })
  try {
    const r = await git(['rev-parse', '--show-toplevel'])
    if (r.exitCode === 0) top = r.stdout.trim()
  } catch {
    // sem git: usa a pasta da sessão
  }
  if (top) {
    try {
      const r = await git(['rev-parse', '--path-format=absolute', '--git-common-dir'])
      if (r.exitCode === 0) common = r.stdout.trim()
    } catch {
      common = '' // git antigo (sem --path-format): fica a raiz do checkout atual
    }
  }
  let root = cwd
  if (!top && !root) {
    try {
      const st = await $.fs.stat('.', { resolve: true })
      root = st.realPath || ''
    } catch {
      root = ''
    }
  }
  return projectFromGit(top, common, root)
}

// Projeto da sessão, com cache por cwd. Se o cwd mudou (spare-* -> repo) detecta de novo e,
// se a chave mudou e a sessão já tinha começado, migra: session.end na chave antiga e
// session.start na nova (sem duplicar a sessão nos dois escritórios).
async function ensureProject($: EngineInterface): Promise<OfficeProject> {
  const cur = await read($, project)
  const cwd = await currentCwd($)
  if (!needsRedetect(cur, projCwd, cwd)) {
    if (!projCwd) projCwd = cwd
    return cur as OfficeProject
  }
  if (!detecting) {
    detecting = (async () => {
      const p = await detectProject($, cwd)
      const plan = planProjectChange(cur, p, startSent)
      projCwd = cwd
      await update($, project, () => p)
      if (plan.migrate) await migrateSession($, cur as OfficeProject, p)
      return p
    })().finally(() => {
      detecting = null
    })
  }
  return detecting
}

// Sessão iniciada com a chave antiga: encerra nela e reinicia na nova (direto pela API, fora da fila de eventos).
async function migrateSession($: EngineInterface, from: OfficeProject, to: OfficeProject): Promise<void> {
  try {
    if (!(await ready($))) return
    const session = await sessionId($)
    await api($, 'POST', '/api/events', { project: from.key, session, type: 'session.end', ts: Date.now(), data: { reason: 'migrated' } })
    let model = ''
    try {
      model = await $.session.model()
    } catch {
      model = ''
    }
    await api($, 'POST', '/api/events', { project: to.key, session, type: 'session.start', ts: Date.now(), data: { model, cwd: projCwd || startCwd, interactive: startInteractive, compactVia: compactViaNow($), project: to.name, resumed: true, migratedFrom: from.key } })
  } catch {
    // sem servidor: o próximo reenvio (known:false) reinicia a sessão na chave nova
  }
}

// #269: abre o alvo no navegador, tentando em ordem os abridores da plataforma (veja `abridores`). No Linux detecta o WSL pela env
// `WSL_DISTRO_NAME` ou por `/proc/version`. Sucesso = o processo iniciou (e, fora o explorer.exe, que costuma sair com 1 mesmo
// abrindo, saiu com 0). O `motivo` é curto e nunca leva argv (o argv pode conter a URL do ticket) nem token.
type Abertura = { ok: true; wsl: boolean } | { ok: false; motivo: string; wsl: boolean; distro: string; nativo: string }
async function detectarWsl($: EngineInterface, plataforma: string): Promise<{ wsl: boolean; distro: string }> {
  if (plataforma !== 'linux') return { wsl: false, distro: '' }
  let distro = ''
  try {
    distro = String((await $.env.get('WSL_DISTRO_NAME')) ?? '').trim()
  } catch {
    distro = ''
  }
  let ver = ''
  if (!distro) {
    try {
      ver = String(await $.fs.read('/proc/version'))
    } catch {
      ver = ''
    }
  }
  return { wsl: ehWsl(distro, ver), distro }
}

async function abrirNoNavegador($: EngineInterface, alvo: { arquivo: string; url?: string }): Promise<Abertura> {
  const info = await $.session.info()
  const { wsl, distro } = await detectarWsl($, info.platform)
  const lista = abridores(info.platform, wsl, alvo)
  for (const argv of lista) {
    try {
      const r: any = await $.process.run(argv, { timeoutMs: 15000 })
      if (argv[0] === 'explorer.exe' || typeof r?.exitCode !== 'number' || r.exitCode === 0) return { ok: true, wsl }
    } catch {
      // este abridor não existe ou não iniciou: tenta o próximo
    }
  }
  return { ok: false, motivo: motivoSemAbridor(lista), wsl, distro, nativo: info.platform === 'windows' ? alvo.arquivo.replace(/\//g, '\\') : alvo.arquivo }
}

// #269: pede ao servidor um ticket de abertura (uso único, 10 min) e devolve a URL `/abrir/<ticket>`, ou null (servidor antigo, sem token...).
async function pedirTicket($: EngineInterface, key: string): Promise<string | null> {
  try {
    const r = await api($, 'POST', '/api/abrir', { project: key })
    const t = r.ok ? r.json?.ticket : null
    if (typeof t !== 'string' || !/^[0-9a-f]{32}$/.test(t)) return null
    return `${await baseUrl($)}/abrir/${t}`
  } catch {
    return null
  }
}

// Abre o escritório do projeto no navegador padrão. O HTML único fica em office/;
// um lançador por projeto (offices/<key>.html) redireciona com #project=&key=.
async function openOfficeLocal($: EngineInterface): Promise<string> {
  const p = await ensureProject($)
  const base = String($.plugin.root).replace(/\\/g, '/')
  const hashPart = `#project=${encodeURIComponent(p.name)}&key=${encodeURIComponent(p.key)}`
  const launcher = `${base}/offices/${p.key}.html`
  const html =
    tituloLancador() +
    `<script>location.replace('../office/escritorio-agentes.html${hashPart.replace(/'/g, '%27')}')</script>`
  await $.fs.write(launcher, html)

  const ab = await abrirNoNavegador($, { arquivo: launcher })
  if (!ab.ok) {
    $.ui.toast(toastSemNavegadorDemo())
    return textoFalhaDemo(ab.nativo, ab.motivo, ab.wsl, ab.distro)
  }
  $.ui.toast(tr('Escritório de {nome} aberto no navegador', { nome: p.name }))
  return tr('Escritório de Agentes de {nome} aberto no navegador.', { nome: p.name })
}

// Contrato v2 §1.4: abre o escritório servido pelo servidor local (modo ao vivo), com o token só no
// fragmento (#token=). Se o servidor não sobe (ou é versão antiga sem /office), cai no HTML local (Demo).
async function openOffice($: EngineInterface): Promise<string> {
  failUntil = 0 // quem pede o escritório de propósito merece uma nova checagem (o Node pode ter sido instalado agora)
  problem = null
  try {
    const live = await openOfficeLive($)
    if (live) return live
  } catch {
    // falha aberta: cai no Demo
  }
  const demo = await openOfficeLocal($)
  return problem ? `${problemMessage(problem, currentPort)}

${demo}` : demo
}

// V1-16 (#173): quem abre o escritório vira o Gerente de Projeto (GP). `souGerente` vale enquanto o servidor tiver esta sessão como
// GP (o poll de instruções traz o `role` e corrige se o painel rebaixar); alimenta o manual do GP em prompt.compose.
let souGerente = false
// V1-47 (#224): o mesmo vale para o PO (Product Owner). Quem é PO não é promovido a GP por `/escritorio` nem pelo botão.
let souPo = false
// O marcador `[escritorio:papel=po]` só vale no primeiro prompt da sessão; os seguintes não o releem.
let primeiroPromptVisto = false

// `tentativas`: a sessão pode ainda não ter chegado ao servidor (404). O marcador do PO tenta mais vezes, em segundo plano.
async function setRoleComRetry($: EngineInterface, p: OfficeProject, sid: string, role: 'manager' | 'lead' | 'po', tentativas = 3): Promise<boolean> {
  for (let i = 0; i < tentativas; i++) {
    const r = await api($, 'POST', `/api/sessions/${encodeURIComponent(sid)}/role`, { project: p.key, role })
    if (r.ok) return true
    if (r.status !== 404) return false
    try {
      await $.clock.sleep(600) // a sessão ainda não chegou ao servidor (session.start em segundo plano)
    } catch {
      return false
    }
  }
  return false
}

// Promove ou rebaixa a sessão conforme o modo. Nunca lança: sem servidor/Demo não faz nada e devolve null.
async function promoverGp($: EngineInterface, modo: GpModo): Promise<{ text: string; context?: string[] } | null> {
  try {
    const p = await ensureProject($)
    const sid = await sessionId($)
    const key = semGpKey(p.key)
    if (modo === 'lt') {
      try {
        await $.store.set(key, true)
      } catch {
        // sem armazenamento: só rebaixa agora
      }
      if (await ready($)) {
        const g = gerenteAtual((await api($, 'GET', `/api/state?project=${encodeURIComponent(p.key)}`)).json?.sessions, sid)
        if (g.self) await setRoleComRetry($, p, sid, 'lead')
      }
      souGerente = false
      souPo = false
      return { text: tr('Esta sessão ficou como LT em {nome}; o escritório não vai mais promovê-la (use /escritorio gp para voltar a ser o Gerente de Projeto).', { nome: p.name }) }
    }
    if (modo === 'po') {
      if (!(await ready($))) return null
      if (!(await setRoleComRetry($, p, sid, 'po'))) return { text: tr('Não consegui marcar esta sessão como PO agora; use o botão "Marcar como PO" no painel do escritório.') }
      souPo = true
      souGerente = false
      $.ui.toast(tr('Esta sessão agora é o PO de {nome}', { nome: p.name }))
      return { text: tr('Esta sessão agora é o PO (Product Owner) de {nome}. Para voltar a LT: botão "Voltar a LT" no painel do escritório.', { nome: p.name }) }
    }
    if (modo === 'abrir') {
      if (souPo) return null // sessão PO que roda /escritorio ou clica em "Abrir escritório" não vira GP
      let sem = false
      try {
        sem = (await $.store.get(key)) === true
      } catch {
        sem = false
      }
      if (sem) return null
    } else {
      try {
        await $.store.delete(key)
      } catch {
        // sem armazenamento: a promoção segue
      }
    }
    if (!(await ready($))) return null
    const st = await api($, 'GET', `/api/state?project=${encodeURIComponent(p.key)}`)
    if (!st.ok) return null
    if (modo === 'abrir' && Array.isArray(st.json?.sessions) && st.json.sessions.some((x: any) => x && String(x.id) === sid && x.role === 'po')) { souPo = true; return null } // o servidor já a tem como PO
    const g = gerenteAtual(st.json?.sessions, sid)
    if (g.id && !g.self) {
      let resp = ''
      const sim = gpSim() // o mesmo texto que foi exibido é o que se compara com a resposta
      try {
        const r = await withDeadline($, Promise.resolve($.ui.ask(gpPergunta(), { options: [sim, gpNao()], header: gpCabecalho() })), GP_PRAZO_MS)
        resp = r.ok ? String(r.value) : ''
      } catch {
        resp = ''
      }
      if (resp !== sim) return { text: tr('Já existe um Gerente de Projeto em {nome}; esta sessão continua como LT.', { nome: p.name }) }
    }
    if (g.self) {
      souGerente = true
    } else if (!(await setRoleComRetry($, p, sid, 'manager'))) {
      return { text: tr('Não consegui tornar esta sessão o Gerente de Projeto agora; use o botão "Tornar Gerente" no painel do escritório.') }
    }
    souGerente = true
    souPo = false
    $.ui.toast(tr('Esta sessão agora é o Gerente de Projeto de {nome}', { nome: p.name }))
    return { text: tr('Esta sessão agora é o Gerente de Projeto de {nome}. Para desligar: /escritorio lt.', { nome: p.name }), context: [manualGerente(p.name, sid)] }
  } catch {
    return null
  }
}

// V1-47 (#224): aplica o marcador do brief. A sessão pode não existir ainda no servidor (404): tenta de novo. Nunca lança.
async function marcarPoPeloMarcador($: EngineInterface): Promise<void> {
  souPo = true
  try {
    const p = await ensureProject($)
    const sid = await sessionId($)
    if (!(await ready($))) { souPo = false; return }
    if (souGerente) { souPo = false; return } // virou GP enquanto isso: não rebaixa
    if (await setRoleComRetry($, p, sid, 'po', 8)) $.ui.toast(tr('Esta sessão entrou como PO em {nome}', { nome: p.name }))
    else souPo = false // servidor antigo (400) ou fora do ar: ignora sem erro
  } catch {
    souPo = false
  }
}

// /escritorio e o botão: abre o escritório e, salvo preferência em contrário, promove a sessão a GP.
async function abrirEPromover($: EngineInterface, args: string): Promise<{ text: string; context?: string[] }> {
  const nomeArg = parseNomeArg(args)
  if (nomeArg) return { text: await nomeDaSessao($, nomeArg) } // V1-86 (#317): não abre o escritório nem promove a GP
  const modo = parseGpArg(args)
  if (modo === 'link') return { text: await linkDoEscritorio($) }
  const text = await openOffice($)
  const gp = await promoverGp($, modo)
  return gp ? { text: `${text}

${gp.text}`, ...(gp.context ? { context: gp.context } : {}) } : { text }
}

// V1-86 (#317): `/escritorio nome <nome>`: mostra, define ou limpa o nome desta sessão no escritório. Nunca lança; o nome vai só no corpo da chamada ao servidor.
async function nomeDaSessao($: EngineInterface, a: NomeArg): Promise<string> {
  const indisponivel = tr('Não consegui falar com o escritório agora; tente /escritorio nome de novo em instantes.')
  try {
    failUntil = 0
    problem = null
    const p = await ensureProject($)
    const sid = await sessionId($)
    if (!(await ready($))) return problem ? problemMessage(problem, currentPort) : indisponivel
    if (a.acao === 'mostrar') {
      const st = await api($, 'GET', `/api/state?project=${encodeURIComponent(p.key)}`)
      if (!st.ok) return st.status === 0 ? indisponivel : tr('Não consegui ler o nome: {erro}', { erro: erroDoServidor(st.json, st.status) })
      const s = Array.isArray(st.json?.sessions) ? st.json.sessions.find((x: any) => x && String(x.id) === sid) : null
      const atual = s && typeof s.title === 'string' ? s.title.trim() : ''
      return atual
        ? tr('Nome desta sessão no escritório: {nome}. Para trocar: /escritorio nome <nome>; para limpar: /escritorio nome --limpar.', { nome: atual })
        : tr('Esta sessão está sem nome no escritório (aparece como "Líder xxxx"). Para definir: /escritorio nome <nome>. Para limpar: /escritorio nome --limpar.')
    }
    let r = { ok: false, status: 0, json: null as any }
    for (let i = 0; i < 3; i++) {
      r = await api($, 'POST', `/api/sessions/${encodeURIComponent(sid)}/title`, { project: p.key, title: a.acao === 'limpar' ? null : a.nome })
      if (r.ok || r.status !== 404) break
      try { await $.clock.sleep(600) } catch { break } // a sessão ainda não chegou ao servidor (session.start em segundo plano)
    }
    if (!r.ok) return r.status === 0 ? indisponivel : tr('Não consegui definir o nome: {erro}', { erro: erroDoServidor(r.json, r.status) })
    const t = typeof r.json?.title === 'string' ? r.json.title : ''
    return t ? tr('Nome desta sessão no escritório: {nome}.', { nome: t }) : tr('O nome desta sessão no escritório foi limpo (volta a "Líder xxxx").')
  } catch {
    return indisponivel
  }
}

// #269: `/escritorio link` só pede um ticket (uso único, 10 min) e devolve o endereço; não abre o navegador nem promove a GP.
async function linkDoEscritorio($: EngineInterface): Promise<string> {
  failUntil = 0
  problem = null
  try {
    const p = await ensureProject($)
    if (!(await ready($))) return problem ? problemMessage(problem, currentPort) : textoLinkIndisponivel()
    const url = await pedirTicket($, p.key)
    return url ? textoLink(url) : textoLinkIndisponivel()
  } catch {
    return textoLinkIndisponivel()
  }
}

async function openOfficeLive($: EngineInterface): Promise<string | null> {
  const p = await ensureProject($)
  if (!(await ready($))) return null
  let version = ''
  try {
    version = String(JSON.parse((await $.http.fetch(`${await baseUrl($)}/api/health`)).text).version || '')
  } catch {
    return null
  }
  const m = /^(\d+)\.(\d+)/.exec(version)
  if (!m || (Number(m[1]) === 0 && Number(m[2]) < 3)) return null // servidor antigo, sem /office
  const token = await readToken($)
  if (!token) return null
  const base = String($.plugin.root).replace(/\\/g, '/')
  const target = `${await baseUrl($)}/office?project=${encodeURIComponent(p.key)}#token=${token}`
  const launcher = `${base}/offices/live-${p.key}.html`
  await $.fs.write(launcher, tituloLancador() + `<script>location.replace(${JSON.stringify(target)})</script>`)
  const info = await $.session.info()
  const nativePath = info.platform === 'windows' ? launcher.replace(/\//g, '\\') : launcher
  // No WSL o lançador (file://) costuma não abrir no navegador do Windows; um ticket http://127.0.0.1 abre pelo wslview/cmd.exe.
  const { wsl } = await detectarWsl($, info.platform)
  const urlTicket = wsl ? await pedirTicket($, p.key) : null
  let ab: Abertura
  try {
    ab = await abrirNoNavegador($, { arquivo: nativePath, ...(urlTicket ? { url: urlTicket } : {}) })
  } finally {
    expireLauncher($, launcher) // #153: o lançador leva o token; depois de 60 s vira um aviso sem token
  }
  if (!ab.ok) {
    // Não cai no Demo: o servidor está de pé. Entrega um ticket novo (o anterior pode ter sido tocado por um abridor que falhou).
    $.ui.toast(toastSemNavegadorAoVivo())
    const novo = await pedirTicket($, p.key)
    return novo ? textoFalhaAoVivo(novo) : textoSemTicket()
  }
  $.ui.toast(tr('Escritório de {nome} aberto ao vivo', { nome: p.name }))
  const base2 = tr('Escritório de Agentes de {nome} aberto no navegador (ao vivo).', { nome: p.name })
  return ab.wsl ? `${base2}\n${textoWslAbriu()}` : base2
}

// #153 (A1): os lançadores live-*.html e poc-*.html levam o token em texto no fragmento. Depois de 60 s
// o mesmo arquivo é reescrito sem token; um novo open do mesmo arquivo cancela o timer anterior, e a
// varredura da ativação limpa o que sobrou de execuções antigas (sem ler o conteúdo).
const tituloLancador = (): string => '<!doctype html><meta charset="utf-8"><title>' + tr('Escritório@@título do atalho') + '</title>'
const launcherStub = (): string => tituloLancador() + '<p>' + tr('Este atalho expirou. Abra o escritório de novo com o comando /escritorio.') + '</p>'
const LAUNCHER_TTL_MS = 60000
const launcherTimers = new Map<string, { timer?: { cancel?: () => void } }>()

async function stubLauncher($: EngineInterface, launcher: string): Promise<void> {
  try {
    await $.fs.write(launcher, launcherStub())
  } catch (err) {
    try {
      $.ui.log(`escritorio: não limpei o lançador: ${errText(err)}`, { to: 'debug' })
    } catch {
      // sem log: segue
    }
  }
}

function expireLauncher($: EngineInterface, launcher: string): void {
  try {
    launcherTimers.get(launcher)?.timer?.cancel?.()
    const mark: { timer?: { cancel?: () => void } } = {}
    launcherTimers.set(launcher, mark)
    mark.timer = $.clock.after(LAUNCHER_TTL_MS, () => {
      if (launcherTimers.get(launcher) !== mark) return // um open mais novo do mesmo arquivo assumiu
      launcherTimers.delete(launcher)
      void stubLauncher($, launcher)
    })
  } catch {
    // sem timer: a varredura da próxima ativação limpa o arquivo
  }
}

async function sweepLaunchers($: EngineInterface): Promise<void> {
  try {
    const base = String($.plugin.root).replace(/\\/g, '/')
    const entries = await $.fs.list(`${base}/offices`)
    for (const en of entries) {
      const name = String((en as { name?: unknown }).name ?? '')
      if (!/^(live|poc)-.+\.html$/.test(name) || (en as { kind?: string }).kind === 'dir') continue
      const launcher = `${base}/offices/${name}`
      if (launcherTimers.has(launcher)) continue // aberto agora: o timer dele cuida
      await stubLauncher($, launcher)
    }
  } catch {
    // sem a pasta offices/ (ou sem listagem): nada a limpar
  }
}


// ---------------------------------------------------------------------------
// Canal sessão <-> servidor local do escritório (POC v2). Veja docs/V2-POC.md.
// ---------------------------------------------------------------------------
// #159: porta efetiva (env ESCRITORIO_PORT > arquivo ~/.escritorio-agentes/porta > 37821), relida a cada 5 s.
const PORT_TTL_MS = 5000
let portCache: { port: number; at: number } | null = null
let portWarned = ''
let currentPort = 37821 // última porta resolvida, para as mensagens de erro (síncronas)
async function getPort($: EngineInterface): Promise<number> {
  if (portCache && Date.now() - portCache.at < PORT_TTL_MS) return portCache.port
  let envVal: unknown
  try { envVal = await $.env.get('ESCRITORIO_PORT') } catch { envVal = undefined }
  let fileVal = ''
  try {
    const home = (await $.env.get('USERPROFILE')) || (await $.env.get('HOME')) || ''
    if (home) fileVal = String(await $.fs.read(`${home.replace(/\\/g, '/')}/.escritorio-agentes/porta`))
  } catch {
    fileVal = '' // sem arquivo: segue o padrão
  }
  const r = resolvePort(envVal, fileVal)
  const aviso = r.avisos.join(' ')
  if (aviso && aviso !== portWarned) {
    portWarned = aviso
    try { await $.ui.log(aviso, { to: 'debug' }) } catch { /* sem log */ }
  }
  portCache = { port: r.port, at: Date.now() }
  currentPort = r.port
  return r.port
}
const baseUrl = async ($: EngineInterface): Promise<string> => serverUrl(await getPort($))
// Quanto tempo o escritório pode decidir uma permissão (#103), em paralelo com o diálogo do chat, que
// abre na hora e segue valendo depois. Só se aplica quando há um navegador aberto (viewers > 0).
const PERM_WAIT_MS = 120000

let tokenCache = ''
let sidCache = ''
let readyP: Promise<boolean> | null = null
let sendQ: Promise<unknown> = Promise.resolve()
let pollTimer: { cancel: () => void } | null = null
// Instruções /model e /compact rodam uma de cada vez, fora do laço do poll (o prazo de uma não segura as outras).
let cmdQ: Promise<unknown> = Promise.resolve()
// Arquivos alterados desde a última pergunta, por sessão ('') ou sub-agente (agentId).
const changedFiles = new Map<string, FileChange[]>()
// Sub-agentes cujo agent.end já foi emitido (dedupe barato). Não decide SE emite: um hot reload do
// mod zera este Set, e o agent.end é idempotente no servidor, então no pior caso sai um repetido.
const endedAgents = new Set<string>()
// V1-22: agent.start (sem prompt) dos sub-agentes vivos, para reenviar se o servidor reiniciar.
const liveSubs = new Map<string, LiveSub>()
// V1-53 (#247): sub-agentes que encerraram o turno presos a tarefa em segundo plano (agent.wait emitido, sem agent.end), e a reserva
// (`background_tasks` do último classic.SubagentStop de cada um) para quando `$.agent.list()` falha.
const subsEmEspera = new Set<string>()
const bgReserva = new Map<string, number>()
// V1-77 (#299): dono de cada tarefa em segundo plano (`result.backgroundTaskId` do retorno da ferramenta; '' = líder), sub-agentes que entregaram o
// relatório (SubagentHandback com sucesso) e a última atividade de cada sub (para a leitura de `$.agent.list()` não passar por cima de uma retomada).
const donosTarefa = new Map<string, string>()
const subsEntregues = new Set<string>()
const ultimaAtividadeSub = new Map<string, number>()
let geracaoAtividade = 0
// V1-77: o poll do servidor falhou (fora do ar) e ainda não voltou: na volta reenvia os subs vivos mesmo com `known: true`.
let pollFalhou = false
// Último número de comandos próprios do líder em segundo plano enviado ao escritório (session.background).
let bgLider = 0
// V1-57 (#256): último effort efetivo da sessão principal enviado ao escritório (session.effort); só reenvia quando muda.
let effortEnviado = ''
const ESPERA_LISTA_PRAZO_MS = 3000
// V1-34 (#211): feed de conversa (narração e resposta lidas de `$.session.messages`, só leitura local) por loop: sessão principal ou sub-agente.
const conversa = createConversa()
const CONVERSA_PRAZO_MS = 1500 // o tool.call não espera a leitura além disto (o texto, se vier depois, segue na fila de eventos)
const CONVERSA_FIM_PRAZO_MS = 3000
function leitorConversa($: EngineInterface): LeitorConversa {
  return {
    ler: args => $.session.messages(args as never) as Promise<unknown>,
    emitir: (m, agentId) => void emit($, 'message', { ...m }, agentId),
  }
}
function endAgent($: any, agentId: string, ok: boolean, parado = false) {
  liveSubs.delete(agentId)
  subsEmEspera.delete(agentId)
  subsEntregues.delete(agentId)
  bgReserva.delete(agentId)
  ausenciasSub.delete(agentId)
  if (!liveSubs.size && !subsEmEspera.size) pararReconciliacao()
  if (!agentId || endedAgents.has(agentId)) return
  endedAgents.add(agentId)
  if (endedAgents.size > 200) endedAgents.delete(endedAgents.values().next().value as string)
  void emit($, 'agent.end', { agentId, ok, ...(parado ? { motivo: 'parado' } : {}) }) // V1-58 (#258): `motivo: 'parado'` = o usuário (ou o engine) parou o sub
}
// V1-53 (#247): o sub volta a agir depois de um agent.end (retomado pelo mesmo id): o próximo agent.end não pode ser descartado pelo dedupe.
function subAgiu(agentId: string | undefined) {
  if (agentId) endedAgents.delete(agentId)
  if (agentId) subsEmEspera.delete(agentId)
  if (agentId) {
    bgReserva.delete(agentId) // V1-77: a reserva é do último SubagentStop; um sub que age de novo ainda não parou
    ultimaAtividadeSub.delete(agentId)
    ultimaAtividadeSub.set(agentId, ++geracaoAtividade)
    if (ultimaAtividadeSub.size > 300) ultimaAtividadeSub.delete(ultimaAtividadeSub.keys().next().value as string)
  }
}
// V1-77 (#299): o sub agiu depois de `desde` (geração lida antes de um await)?
const subAgiuDesde = (agentId: string, desde: number): boolean => (ultimaAtividadeSub.get(agentId) ?? 0) > desde
// V1-77 (#299): UMA regra de fim para o `turn.complete` do sub e para o `agent.report` (`decidirFimSub`): espera (agent.wait, uma vez por espera, nunca agent.end) ou encerra.
async function fimDeSub($: EngineInterface, agentId: string, o: { origem: 'turno' | 'relatorio'; parado: boolean; falhou: boolean; ok: boolean }) {
  const entrada = { parado: o.parado, falhou: o.falhou, ok: o.ok, entregue: subsEntregues.has(agentId) }
  const precisaLista = fimSubPrecisaDaLista(entrada)
  if (precisaLista && o.origem === 'relatorio' && subsEmEspera.has(agentId)) return // já esperando (o turn.complete decidiu): o relatório só repete o aviso; a reconciliação fecha se acabar
  const desde = geracaoAtividade
  const lista = precisaLista ? await listaDeAgentes($) : undefined
  if (subAgiuDesde(agentId, desde)) return // voltou a agir (turn.step/tool.call/agent.spawn) enquanto a lista era lida: não decide nada
  const d = decidirFimSub({ ...entrada, entregue: subsEntregues.has(agentId), linha: lista ? linhaDoAgente(lista, agentId) : null, reserva: bgReserva.get(agentId) ?? 0 })
  if (d.acao === 'esperar' && !endedAgents.has(agentId)) {
    if (!subsEmEspera.has(agentId)) {
      subsEmEspera.add(agentId)
      void emit($, 'agent.wait', { agentId, motivo: 'segundo-plano' })
    }
    armarReconciliacao($)
  } else {
    endAgent($, agentId, d.ok, d.parado === true)
  }
}
// V1-53: lê `$.agent.list()` com prazo curto; undefined se falhou, foi recusada ou demorou.
async function listaDeAgentes($: EngineInterface): Promise<unknown[] | undefined> {
  try {
    const r = await withDeadline($, Promise.resolve($.agent.list()), ESPERA_LISTA_PRAZO_MS)
    return r.ok && Array.isArray(r.value) ? (r.value as unknown[]) : undefined
  } catch {
    return undefined
  }
}
// V1-58 (#258): reconcilia TODOS os subs vivos (liveSubs e subsEmEspera) com `$.agent.list()`. Não depende só dos hooks de fim:
// o engine não dispara o SubagentStop ao parar um sub (a linha vira `killed`). Lista indisponível (undefined) não fecha nada.
// Linha ausente fecha só na 2ª reconciliação seguida (ausenciasSub), para não matar um spawn que ainda não consta da lista.
const ausenciasSub = new Map<string, number>()
// V1-77 (#299): `desde` = geração lida antes de o `await` da lista; sub que agiu depois dela fica para a próxima rodada (a lista pode ser anterior à retomada).
// Achou `waiting` num sub vivo que não está em espera e não entregou o relatório: emite `agent.wait` (a rede de segurança do turn.complete/agent.report).
function reconciliarSubs($: EngineInterface, lista: unknown[] | undefined, desde = Infinity) {
  if (!lista) return
  for (const id of new Set([...liveSubs.keys(), ...subsEmEspera])) {
    if (subAgiuDesde(id, desde)) continue
    const d = decidirSub(lista, id, ausenciasSub.get(id) ?? 0)
    if (d.acao === 'fechar') endAgent($, id, d.ok === true, d.parado === true)
    else {
      if (d.ausencias > 0) ausenciasSub.set(id, d.ausencias)
      else ausenciasSub.delete(id)
      if (!subsEmEspera.has(id) && !subsEntregues.has(id) && !endedAgents.has(id) && linhaEsperando(linhaDoAgente(lista, id))) {
        subsEmEspera.add(id)
        void emit($, 'agent.wait', { agentId: id, motivo: 'segundo-plano' })
      }
    }
  }
}
// Timer curto que reconcilia enquanto houver sub vivo (cancela sozinho quando não houver; sem sub não custa nada).
const SUBS_RECONCILIAR_MS = 4000
let reconcTimer: { cancel: () => void } | null = null
let reconcOcupada = false
function pararReconciliacao() {
  try { reconcTimer?.cancel() } catch { /* já parado */ }
  reconcTimer = null
}
function armarReconciliacao($: EngineInterface) {
  if (reconcTimer || (!liveSubs.size && !subsEmEspera.size)) return
  try {
    reconcTimer = $.clock.every(SUBS_RECONCILIAR_MS, async () => {
      if (reconcOcupada) return // reentrância: a leitura anterior ainda não terminou
      if (!liveSubs.size && !subsEmEspera.size) { pararReconciliacao(); return }
      reconcOcupada = true
      try {
        const desde = geracaoAtividade
        reconciliarSubs($, await listaDeAgentes($), desde)
      } catch {
        // a reconciliação nunca derruba nada
      } finally {
        reconcOcupada = false
      }
      if (!liveSubs.size && !subsEmEspera.size) pararReconciliacao()
    })
  } catch {
    reconcTimer = null
  }
}
// Textos de instruções do escritório entregues à sessão (para marcar prompt.source).
const instructionTexts: PendingInstructions = new Map()
// L6 (#145): handoff pedido pelo escritório: o próximo turno da sessão principal volta como `handoff.result`.
const handoffs = createHandoffTracker()
let lastContextAt = 0
// cwd do session.start original (reenviado se o servidor perder a sessão) e hora do último reenvio.
let startCwd = ''
let startInteractive = true
let lastResumeAt = 0

async function readToken($: EngineInterface): Promise<string> {
  if (tokenCache) return tokenCache
  const home = (await $.env.get('USERPROFILE')) || (await $.env.get('HOME')) || ''
  if (!home) return ''
  try {
    tokenCache = (await $.fs.read(`${home.replace(/\\/g, '/')}/.escritorio-agentes/token`)).trim()
  } catch {
    tokenCache = ''
  }
  return tokenCache
}

type Api = { ok: boolean; status: number; json: any }
async function api($: EngineInterface, method: string, path: string, body?: unknown): Promise<Api> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await readToken($)
    if (!token) return { ok: false, status: 0, json: null }
    let r: Awaited<ReturnType<typeof $.http.fetch>>
    try {
      r = await $.http.fetch(`${await baseUrl($)}${path}`, {
      method,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        })
    } catch (err) {
      readyP = null // servidor caiu: a próxima chamada tenta subi-lo de novo
      throw err
    }
    if (r.status === 401 && attempt === 0) {
      tokenCache = '' // o servidor pode ter gerado outro token
      continue
    }
    let json: any = null
    try {
      json = JSON.parse(r.text)
    } catch {
      json = null
    }
    return { ok: r.ok, status: r.status, json }
  }
  return { ok: false, status: 401, json: null }
}

// H8 (#38): elenco disponível. Lê os perfis (.md) do projeto, do usuário e do próprio plugin e manda ao servidor (só no session.start).
async function sendCast($: EngineInterface, p: OfficeProject, cwd: string): Promise<void> {
  try {
    const norm = (d: string) => d.replace(/\\/g, '/').replace(/\/+$/, '')
    const home = norm((await $.env.get('USERPROFILE')) || (await $.env.get('HOME')) || '')
    const dirs: { dir: string; source: CastSource }[] = []
    if (cwd) dirs.push({ dir: `${norm(cwd)}/.claude/agents`, source: 'projeto' })
    if (p.root && norm(p.root) !== norm(cwd || '')) dirs.push({ dir: `${norm(p.root)}/.claude/agents`, source: 'projeto' })
    if (home) dirs.push({ dir: `${home}/.claude/agents`, source: 'usuario' })
    dirs.push({ dir: `${norm(String($.plugin.root))}/agents`, source: 'plugin' })
    const cast = await listProfiles(
      {
        list: path => $.fs.list(path),
        read: (path, options) => $.fs.read(path, { as: 'text', ...options }),
        stat: path => $.fs.stat(path),
      },
      dirs,
    )
    await api($, 'POST', '/api/cast', { project: p.key, session: await sessionId($), cast })
  } catch {
    // sem elenco o escritório segue igual
  }
}


// 'ours' = nosso servidor; 'foreign' = a porta responde, mas é outro programa; 'down' = ninguém ouvindo.
async function probe($: EngineInterface): Promise<'ours' | 'foreign' | 'down'> {
  try {
    const r = await $.http.fetch(`${await baseUrl($)}/api/health`)
    return classifyHealth(r.status, r.text)
  } catch {
    return 'down'
  }
}
const healthy = async ($: EngineInterface): Promise<boolean> => (await probe($)) === 'ours'

// Diagnóstico de primeiro uso (#150): o aviso sai uma vez por sessão; depois de uma falha o servidor só é
// tentado de novo após FAIL_COOLDOWN_MS (ou quando o usuário roda /escritorio), sem esperar a cada evento.
const FAIL_COOLDOWN_MS = 30000
let problem: Problem | null = null
let problemWarned = false
let failUntil = 0
function reportProblem($: EngineInterface, p: Problem) {
  problem = p
  failUntil = Date.now() + FAIL_COOLDOWN_MS
  if (problemWarned) return
  problemWarned = true
  const msg = problemMessage(p, currentPort)
  try {
    $.ui.toast(msg)
    void Promise.resolve($.ui.notify(msg, { title: tr('Escritório de Agentes@@título da notificação') })).catch(() => {})
  } catch {
    // sem toast: a mensagem segue no /escritorio
  }
}

// Node no PATH e na versão mínima. Só roda quando o servidor não está no ar (uma vez por tentativa de subir).
async function checkNode($: EngineInterface): Promise<Problem | null> {
  let run: { exitCode?: number; stdout?: unknown } | null = null
  try {
    run = await $.process.run(['node', '--version'], { timeoutMs: 5000 })
  } catch {
    run = null
  }
  const c = nodeCheck(run)
  return c === 'ok' ? null : c
}

// Garante o servidor: checa /api/health; se não responde, inicia DESTACADO (sobrevive à sessão).
async function ensureServer($: EngineInterface): Promise<boolean> {
  await resolverIdioma($) // os avisos (problemMessage) saem no idioma certo, mesmo num caminho que rodou antes do session.start
  if (Date.now() < failUntil) return false
  const h = await probe($)
  if (h === 'ours') return true
  if (h === 'foreign') {
    reportProblem($, 'porta-ocupada')
    return false
  }
  const nodeProblem = await checkNode($)
  if (nodeProblem) {
    reportProblem($, nodeProblem)
    return false
  }
  const script = `${String($.plugin.root).replace(/\\/g, '/')}/server/index.mjs`
  const info = await $.session.info()
  const port = await getPort($) // o servidor sobe na mesma porta que o plugin vai usar
  try {
    if (info.platform === 'windows') {
      const ps = `$env:ESCRITORIO_PORT='${port}'; Start-Process -WindowStyle Hidden -FilePath node -ArgumentList '"${script.replace(/'/g, "''")}"'`
      await $.process.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', ps], { timeoutMs: 15000 })
    } else {
      await $.process.run(['sh', '-c', `ESCRITORIO_PORT=${port} nohup node '${script.replace(/'/g, "'\\''")}' >/dev/null 2>&1 &`], { timeoutMs: 15000 })
    }
  } catch {
    reportProblem($, 'nao-subiu')
    return false
  }
  for (let i = 0; i < 25; i++) {
    const s = await probe($)
    if (s === 'ours') {
      problem = null
      return true
    }
    if (s === 'foreign') {
      reportProblem($, 'porta-ocupada')
      return false
    }
    await $.clock.sleep(200)
  }
  reportProblem($, 'nao-subiu')
  return false
}

// Memoizado: o servidor é garantido uma vez por carga do mod (hot reload inclusive).
function ready($: EngineInterface): Promise<boolean> {
  if (!readyP) readyP = ensureServer($).then(ok => ((readyP = ok ? readyP : null), ok))
  return readyP
}

async function sessionId($: EngineInterface): Promise<string> {
  if (!sidCache) sidCache = await $.session.id()
  return sidCache
}

// V1-25 (#194): link claude:// da sessão no app desktop (null fora dele). Lê a env uma vez.
let appLinkCache: string | null | undefined
async function appLink($: EngineInterface): Promise<string | null> {
  if (appLinkCache === undefined) {
    try {
      appLinkCache = appSessionLink(await $.env.get('CLAUDE_CODE_HOST_SESSION_ID'))
    } catch {
      appLinkCache = null
    }
  }
  return appLinkCache
}

const cap = <T,>($: EngineInterface, p: Promise<T>, ms: number): Promise<T | undefined> => {
  let timer: { cancel: () => void } | undefined
  const t = new Promise<undefined>(r => {
    timer = $.clock.after(ms, () => r(undefined))
  })
  return Promise.race([p, t]).finally(() => timer?.cancel?.())
}

// Prompt completo para o escritório (avaliação): corta no limite e avisa.
function clipPrompt(v: unknown, max: number): { text: string; truncated: boolean } {
  const t = typeof v === 'string' ? v : ''
  return t.length > max ? { text: t.slice(0, max), truncated: true } : { text: t, truncated: false }
}

// Envelope do contrato v2 (§1.1): agentId no topo. Cópia em data.agentId (se livre) p/ servidores antigos que só guardam data.
// Evento em ordem (fila), sem derrubar a ferramenta se o servidor estiver fora.
function emit($: EngineInterface, type: string, data: Record<string, unknown>, agentId?: string): Promise<unknown> {
  const ts = Date.now()
  const job = sendQ.then(async () => {
    try {
      if (!(await ready($))) return
      const p = await ensureProject($)
      await api($, 'POST', '/api/events', { project: p.key, session: await sessionId($), type, ts, ...(agentId ? { agentId } : {}), data: agentId && data.agentId === undefined ? { ...data, agentId } : data })
    } catch {
      // sem servidor: o escritório só não vê este evento
    }
  })
  sendQ = job
  return cap($, job, 1500)
}

// V1-57 (#256): effort efetivo da sessão principal (`effort.level`, já com o rebaixamento silencioso do engine). Só avisa quando muda.
function avisarEffort($: EngineInterface, e: unknown): void {
  try {
    const lv = effortDoHook(e)
    if (lv && lv !== effortEnviado) {
      effortEnviado = lv
      void emit($, 'session.effort', { effort: lv })
    }
  } catch {
    // só informativo
  }
}

// Uso de contexto da sessão principal (opcional, §1.1): `$.session.usage().context`. Sem leitura, nada é enviado.
async function emitContext($: EngineInterface, force = false): Promise<void> {
  const now = Date.now()
  if (!force && now - lastContextAt < 5000) return
  lastContextAt = now
  try {
    const u = await $.session.usage()
    const used = u?.context?.tokens
    const max = u?.context?.window
    if (typeof used === 'number' && typeof max === 'number' && max > 0) await emit($, 'context', { used, max })
  } catch {
    // sem leitura de contexto: a barra some no escritório
  }
}

type Pub = { id: string; viewers: number }
async function publish($: EngineInterface, body: Record<string, unknown>): Promise<Pub | null> {
  try {
    if (!(await ready($))) return null
    const p = await ensureProject($)
    const r = await api($, 'POST', '/api/questions', { project: p.key, session: await sessionId($), ...body })
    return r.ok && r.json?.id ? { id: r.json.id, viewers: r.json.viewers ?? 0 } : null
  } catch (err) {
    $.ui.log(`escritorio: publish falhou: ${String(err)}`, { to: 'debug' })
    return null
  }
}

async function getQuestion($: EngineInterface, id: string, waitS: number): Promise<QuestionState | null> {
  const r = await api($, 'GET', `/api/questions/${id}?wait=${waitS}`)
  return r.ok ? (r.json as QuestionState) : null
}

async function answerAs($: EngineInterface, id: string, body: Record<string, unknown>): Promise<void> {
  try {
    await api($, 'POST', '/api/answers', { id, source: 'chat', ...body })
  } catch {
    // o servidor já tinha a resposta, ou está fora
  }
}

// AskUserQuestion: publica e corre o diálogo nativo contra o navegador. A 1a resposta vale.
async function handleAsk($: EngineInterface, e: any, next: any): Promise<any> {
  const agentId: string | undefined = e.agentId || undefined
  const files = takeFiles(changedFiles, agentId ?? '')
  const pub = await publish($, { tool: 'AskUserQuestion', toolUseId: e.tool_use_id ?? '', questions: e.questions, files, ...(agentId ? { agentId } : {}) })
  if (!pub) return next(e)
  let stopped = false
  const remote = pollOffice(() => getQuestion($, pub.id, 3), { stop: () => stopped, pauseMs: 300, sleep: ms => $.clock.sleep(ms) })
  const native = next(e)
  try {
    const res = await raceAnswer(native, remote)
    stopped = true
    if (res.from === 'chat') {
      void answerAs($, pub.id, { answers: nativeAnswers(res.value) ?? {} })
      return res.value
    }
    $.ui.toast(tr('Pergunta respondida pelo escritório'))
    return { result: { questions: e.questions, answers: res.answers } }
  } finally {
    stopped = true
  }
}

// V1-61 (#270): seletor do terminal que o código consegue fechar. No terminal puro, a pergunta vira um painel do
// plugin (opções como botões e um campo de texto livre). Um `$.ui.open` do plugin "por conta própria" só é colocado
// com 144 colunas ou mais; abaixo disso o painel ficaria aberto e SEM desenho, e a pessoa não veria a pergunta.
// Por isso o painel abre sem `wait`: `isPlaced: false` (ou erro) fecha o painel e cai no `$.ui.ask` de sempre.
// Colocado, o clique grava a resposta no átomo (`resposta`) e fecha o painel; quem perguntou faz um laço com
// `$.clock.sleep` que lê o átomo e confere `$.ui.panes()`: painel sumido sem resposta (Esc, fechamento, unload) rejeita
// (o escritório ainda pode responder). Quando o escritório responde ou o prazo vence, `close()` para o laço e fecha o
// painel. O que o painel mostra fica num átomo (e não numa variável de módulo): quem desenha e quem trata o clique
// podem rodar fora do módulo de quem perguntou.
const paineisAsk = atom({ plugin: 'escritorio-agentes', key: 'askPanels' } as const, {}, { shape: 'ask-panels-2' })
let painelSeq = 0

type PerguntaNoChat = { answer: Promise<string>; close: () => void }

async function perguntarNoChat(
  $: EngineInterface,
  a: Omit<PainelAsk, 'resposta'> & { ask: () => Promise<string> },
): Promise<PerguntaNoChat> {
  const nativo = (): PerguntaNoChat => ({ answer: a.ask(), close: () => {} })
  let noTerminal = false
  try {
    noTerminal = usaPainelNoTerminal(await $.session.surfaces())
  } catch {
    noTerminal = false
  }
  if (!noTerminal) return nativo()
  const id = idPainelAsk(++painelSeq, Date.now())
  const painel: PainelAsk = { titulo: a.titulo, pergunta: a.pergunta, contexto: a.contexto, opcoes: a.opcoes }
  try {
    await update($, paineisAsk, m => ({ ...m, [id]: painel }))
  } catch {
    return nativo()
  }
  const limpar = () => void Promise.resolve(update($, paineisAsk, m => { const { [id]: _fora, ...resto } = m; return resto })).catch(() => {})
  const fechar = () => void Promise.resolve($.ui.close({ id })).catch(() => {})
  let colocado = false
  try {
    const r = await $.ui.open({ id, title: a.titulo, focus: true, closeOnEscape: true, rows: linhasDoPainel(a.pergunta, a.contexto, a.opcoes) })
    colocado = !!r?.isPlaced
  } catch {
    colocado = false
  }
  if (!colocado) {
    fechar() // aberto mas sem desenho (terminal estreito): não deixa painel invisível
    limpar()
    return nativo()
  }
  let parar = false
  let fim = false
  const lerResposta = async (): Promise<string> => {
    const st = ((await read($, paineisAsk)) as Record<string, PainelAsk>)[id]
    return typeof st?.resposta === 'string' ? st.resposta : ''
  }
  const answer = (async (): Promise<string> => {
    try {
      while (!parar) {
        await $.clock.sleep(300)
        if (parar) break
        const r = await lerResposta().catch(() => '')
        if (r) return r
        let listado: boolean | null = null
        try {
          listado = (await $.ui.panes()).some(x => x.id === id)
        } catch {
          listado = null // sem leitura: não conclui que fechou
        }
        if (listado === false && !(await lerResposta().catch(() => ''))) throw new Error('painel fechado sem resposta')
      }
      throw new Error('painel encerrado')
    } finally {
      fim = true
      limpar()
    }
  })()
  answer.catch(() => {})
  return {
    answer,
    close: () => {
      parar = true
      if (!fim) fechar()
    },
  }
}

// #41: PerguntarAoUsuario. Sub-agentes (e o líder) perguntam e ESPERAM; vale a 1a resposta, do escritório
// (sala de vidro, no personagem do `agentId` do chamador) ou do diálogo do chat. Prazo vencido devolve
// "sem resposta" e nada trava. Servido no `tool.call`, antes da checagem de permissão.
async function handlePerguntar($: EngineInterface, e: any): Promise<any> {
  const p = parsePergunta(e)
  if ('erro' in p) return { result: p.erro, isError: true }
  const agentId: string | undefined = e.agentId || undefined
  const end = Date.now() + p.prazoMs
  const files = takeFiles(changedFiles, agentId ?? '')
  const pub = await publish($, { kind: 'ask', tool: PERGUNTAR_NAME, toolUseId: e.tool_use_id ?? '', questions: perguntaQuestions(p), files, ...(agentId ? { agentId } : {}) })
  // Escritório fechado (viewers 0) ou servidor fora: o aviso vai ao próprio Claude (toast e notificação) e o diálogo do chat responde.
  const aviso = (agentId ? tr('Um sub-agente pergunta: {pergunta}', { pergunta: p.pergunta }) : tr('O Claude pergunta: {pergunta}', { pergunta: p.pergunta })).slice(0, 200)
  $.ui.toast(aviso)
  if (!pub || pub.viewers === 0) void Promise.resolve($.ui.notify(aviso, { title: tr('Escritório de Agentes@@título da notificação') })).catch(() => {})
  let stopped = false
  const remote = pub
    ? pollOffice(() => getQuestion($, pub.id, 3), { stop: () => stopped, maxMs: p.prazoMs, pauseMs: 300, sleep: ms => $.clock.sleep(ms) }).then(a => a ?? (Date.now() >= end ? ('timeout' as const) : null))
    : Promise.resolve(null)
  const chat = await perguntarNoChat($, {
    titulo: p.header || tr('Plugin'),
    pergunta: p.pergunta,
    opcoes: p.opcoes.map(rotulo => ({ rotulo })),
    ask: () => $.ui.ask(p.pergunta, p.opcoes.length >= 2 ? { options: p.opcoes, ...(p.header ? { header: p.header } : {}) } : p.header ? { header: p.header } : undefined),
  })
  const native = chat.answer
  native.catch(() => {}) // dispensado ou -p: o escritório ainda pode responder
  let timer: { cancel: () => void } | undefined
  const tm = new Promise<void>(r => {
    timer = $.clock.after(p.prazoMs, () => r())
  })
  let out: AskOutcome<string>
  try {
    out = await raceAsk(native, remote, tm)
  } finally {
    stopped = true
    timer?.cancel?.()
    chat.close() // escritório, prazo ou ninguém venceu: fecha o painel do terminal (se o chat venceu, já fechou)
  }
  if (pub) {
    if (out.from === 'chat') void answerAs($, pub.id, { answers: { [p.pergunta]: out.value } })
    else if (out.from === 'timeout' || out.from === 'none') void answerAs($, pub.id, { answers: { [p.pergunta]: tr('(sem resposta no prazo)') } })
  }
  if (out.from === 'office') $.ui.toast(tr('Pergunta respondida pelo escritório'))
  return { result: respostaTexto(p, out) }
}

// V1-18 (#178): PedirDecisao. Igual ao PerguntarAoUsuario, mas publica `kind: 'decision'` (opções com descrição,
// recomendada, contexto e texto livre) e devolve "Decisão do usuário (escritório|chat): <texto>". Prazo padrão 900 s.
async function handleDecisao($: EngineInterface, e: any): Promise<any> {
  const p = parseDecisao(e)
  if ('erro' in p) return { result: p.erro, isError: true }
  const agentId: string | undefined = e.agentId || undefined
  const end = Date.now() + p.prazoMs
  const expiresAt = Math.round(end)
  const pub = await publish($, { kind: 'decision', tool: PEDIR_NAME, toolUseId: e.tool_use_id ?? '', questions: decisaoQuestions(p), recommended: p.recomendada, context: p.contexto, allowFreeText: true, expiresAt, ...(agentId ? { agentId } : {}) })
  const aviso = (agentId ? tr('Um sub-agente pede uma decisão: {pergunta}', { pergunta: p.pergunta }) : tr('O Claude pede uma decisão: {pergunta}', { pergunta: p.pergunta })).slice(0, 200)
  $.ui.toast(aviso)
  if (!pub || pub.viewers === 0) void Promise.resolve($.ui.notify(aviso, { title: tr('Escritório de Agentes@@título da notificação') })).catch(() => {})
  let stopped = false
  const remote = pub
    ? pollOffice(() => getQuestion($, pub.id, 3), { stop: () => stopped, maxMs: p.prazoMs, pauseMs: 300, sleep: ms => $.clock.sleep(ms) }).then(a => a ?? (Date.now() >= end ? ('timeout' as const) : null))
    : Promise.resolve(null)
  const chat = await perguntarNoChat($, {
    titulo: tr('Decisão'),
    pergunta: p.pergunta,
    contexto: p.contexto || undefined,
    opcoes: p.opcoes.map((o, i) => ({ rotulo: o.rotulo, descricao: o.descricao || undefined, recomendada: p.recomendada === i })),
    ask: () => $.ui.ask(p.contexto ? `${p.pergunta}\n\n${p.contexto}` : p.pergunta, { options: p.opcoes.map(o => o.rotulo), header: tr('Decisão') }),
  })
  const native = chat.answer
  native.catch(() => {}) // dispensado ou -p: o escritório ainda pode responder
  let timer: { cancel: () => void } | undefined
  const tm = new Promise<void>(r => {
    timer = $.clock.after(p.prazoMs, () => r())
  })
  let out: AskOutcome<string>
  try {
    out = await raceAsk(native, remote, tm)
  } finally {
    stopped = true
    timer?.cancel?.()
    chat.close() // escritório, prazo ou ninguém venceu: fecha o painel do terminal (se o chat venceu, já fechou)
  }
  if (pub) {
    if (out.from === 'chat') void answerAs($, pub.id, { answers: { [p.pergunta]: out.value } })
    else if (out.from === 'timeout' || out.from === 'none') void answerAs($, pub.id, { answers: { [p.pergunta]: tr('(sem resposta no prazo)') } })
  }
  if (out.from === 'office') $.ui.toast(tr('Decisão tomada pelo escritório'))
  return { result: respostaDecisao(p, out) }
}

// V1-18 (#178): sessão parada esperando o usuário, sem ferramenta (kind waiting). Só a sessão principal.
// Estado do turno: já houve wrap_up com ask (publicado), ou a última ferramenta foi uma pergunta/decisão.
let turnWaitingPublished = false
let lastMainTool = ''
// V1-25 (#194): origem do turno atual da sessão principal ('composer', 'plugin:<nome>', 'peer'...; '' se desconhecida)
let mainTurnOrigin = ''
const ASK_TOOLS: readonly string[] = ['AskUserQuestion', PERGUNTAR_TOOL, PEDIR_TOOL]
function publishWaiting($: EngineInterface, tool: 'wrap_up' | 'fim-de-turno', w: Waiting, toolUseId = ''): void {
  const questions = [{ question: w.question, header: tr('Próximo passo'), multiSelect: false, options: w.options.map(label => ({ label, description: '' })) }]
  void publish($, { kind: 'waiting', tool, toolUseId, questions, context: w.context, allowFreeText: true }).catch(() => {})
}

// V1-55 (#254): chamadas de ferramenta pendentes e quem espera a decisão delas (casamento por agente + ferramenta + entrada).
const callReg = createCallRegistry()

// Permissão (#10): hook `classic.PermissionRequest`, que o engine só consulta quando uma pessoa
// (diálogo/cartão) responderia a um ask. Modo auto/bypass/dontAsk, regras e classificador decidem
// antes e nunca passam por aqui; `permission_mode` ainda é conferido por garantia. Com navegador
// aberto, o diálogo do chat abre já e o escritório tem PERM_WAIT_MS para decidir em paralelo; vale a 1a decisão.
//
// V1-55 (#254): o `next(e)` deste hook só roda os hooks de settings que estão abaixo e, sem nenhum, volta NA HORA e VAZIO
// (o diálogo do app segue aberto). Vazio não é decisão: só `decision` é. O cartão fica aberto até um sinal real:
// (a) decisão do escritório, (b) a chamada casada assentar no tool.call/tool.run (decidida no app), (c) fim de turno
// do agente, (d) `next.signal` abortado. Aos 120 s (ou orçamento acabando) o hook devolve vazio e o cartão passa a "aprove
// no app" (o Core vira o cartão no `expiresAt`); o sinal real segue sendo escutado aqui, fora do hook.
const hasDecision = (r: unknown): boolean => !!r && typeof r === 'object' && (r as { decision?: unknown }).decision !== undefined
// Fecha o cartão como "decidido no Claude" quando o sinal real chegar, mesmo depois de o hook ter devolvido.
function closeWhenSettled($: EngineInterface, id: string, w: PermWaiter): void {
  void w.done
    .then(() => {
      unwatchPermission(callReg, w)
      return answerAs($, id, {})
    })
    .catch(() => {})
}
async function handlePermission($: EngineInterface, e: any, next: any): Promise<any> {
  if (!shouldPublishPermission(e)) return next(e)
  const tool = String(e.tool_name ?? '')
  const input = (e.tool_input ?? {}) as Record<string, unknown>
  const target = summarize(tool, input)
  const agentId: string | undefined = e.agent_id || undefined
  const onlyApp = isOnlyInApp(tool)
  const watch = watchPermission(callReg, agentId ?? '', tool, input) // antes do next(e): a chamada já está registrada
  let handedOver = false // o vigia foi entregue ao fechamento em segundo plano
  try {
    // next(e) primeiro: se um hook de settings decidir, é a decisão; vazio não é.
    const nativeP: Promise<any> = Promise.resolve(next(e))
    nativeP.catch(() => {}) // a rejeição é tratada no race abaixo
    let nativeRes: any
    nativeP.then(r => { nativeRes = r }, () => {})
    // #189: ferramenta que o app só aceita aprovada na tela dele. O cartão é só um aviso (sem prazo, sem Permitir/Negar) e a
    // decisão é sempre a do diálogo nativo: o escritório nunca é consultado, então nenhuma resposta dele vira allow/deny.
    const link = onlyApp ? await appLink($) : ''
    const nova = onlyApp && tool === START_SESSION_TOOL ? startSessionInfo(e.tool_input) : null // V1-25 (#194): abrir sessão ganha o cartão próprio
    let waitMs = PERM_WAIT_MS
    try {
      waitMs = permWaitMs(await $.env.get('ESCRITORIO_PERM_WAIT_MS'), PERM_WAIT_MS) // só para teste
    } catch {
      waitMs = PERM_WAIT_MS
    }
    const expiresAt = onlyApp ? undefined : permissionExpiresAt(Date.now(), waitMs) // prazo do navegador; depois o cartão vira "aprove no app"
    const pub = await publish($, onlyApp
      ? { kind: 'permission', tool, target, toolUseId: '', title: `${tool}: ${target}`, onlyInApp: true, ...(link ? { appLink: link } : {}), ...(nova ? { novaSessao: true, sessaoTitulo: nova.title } : {}), ...(agentId ? { agentId } : {}) }
      : { kind: 'permission', tool, target, toolUseId: '', title: `${tool}: ${target}`, ...(agentId ? { agentId } : {}), ...(expiresAt ? { expiresAt } : {}) })
    if (!pub) return await nativeP
    if (pub.viewers === 0) {
      await answerAs($, pub.id, {}) // ninguém olhando: segue direto para o chat
      return await nativeP
    }
    const id = pub.id
    // Um hook de settings decidiu: repassa e fecha o cartão como "chat".
    const decisao = nativeP.then(r => (hasDecision(r) ? ({ k: 'native', res: r } as const) : new Promise<never>(() => {})))
    const falha = nativeP.then(() => new Promise<never>(() => {}), err => ({ k: 'erro', err }) as const)
    const sinal = watch.done.then(() => ({ k: 'sinal' }) as const)
    const abortado = new Promise<{ k: 'abort' }>(res => {
      const sg: AbortSignal | undefined = next.signal
      if (!sg) return
      if (sg.aborted) res({ k: 'abort' })
      else sg.addEventListener?.('abort', () => res({ k: 'abort' }), { once: true })
    })
    let stopped = false
    // Fora do app só-no-app, o escritório decide em paralelo. A consulta não dorme com $.clock.sleep (gasta o orçamento de
    // 10 s) e para se o orçamento estiver acabando.
    const remoto = onlyApp
      ? new Promise<never>(() => {})
      : (pollOffice(() => getQuestion($, id, 3), {
          stop: () => stopped || watch.settled || (next.budget?.remainingMs ?? Infinity) < 1500,
          maxMs: waitMs,
          pauseMs: 300,
          paceByElapsed: true,
          sleep: ms => $.clock.sleep(ms),
        }) as Promise<{ decision?: string } | null>).then(
          got => (got?.decision === 'allow' || got?.decision === 'deny' ? ({ k: 'office', decision: got.decision } as const) : ({ k: 'prazo' } as const)),
          () => ({ k: 'prazo' }) as const,
        )
    // Só no app: o hook não segura nada além do `next(e)`; com ele vazio, devolve e o sinal real fecha o cartão em segundo plano.
    const vazio = nativeP.then(r => (hasDecision(r) ? new Promise<never>(() => {}) : ({ k: 'devolve' }) as const), () => new Promise<never>(() => {}))
    const fim: any = onlyApp ? await Promise.race([decisao, falha, sinal, abortado, vazio]) : await Promise.race([decisao, falha, remoto, sinal, abortado])
    stopped = true
    switch (fim.k) {
      case 'native':
        void answerAs($, id, {}) // um hook de settings decidiu: o cartão fecha como "respondido no chat"
        return fim.res
      case 'erro':
        throw fim.err
      case 'office':
        $.ui.toast(tr('Permissão decidida pelo escritório'))
        return fim.decision === 'allow' ? { decision: { behavior: 'allow' } } : { decision: { behavior: 'deny', message: tr('Negado no escritório (navegador)') } }
      case 'sinal':
      case 'abort':
        void answerAs($, id, {}) // decidida no app, fim de turno ou abortada: o cartão some só agora
        return nativeRes ?? {}
      default: // 'prazo' (120 s ou orçamento) e 'devolve': o hook volta vazio, o diálogo do app segue e o cartão fica
        if (hasDecision(nativeRes)) {
          void answerAs($, id, {}) // um hook de settings decidiu no meio da corrida
          return nativeRes
        }
        handedOver = true
        closeWhenSettled($, id, watch)
        return nativeRes ?? {}
    }
  } finally {
    if (!handedOver) unwatchPermission(callReg, watch)
  }
}

// /model e /compact do escritório (#110): APIs próprias do engine, com prazo, e o resultado vai num `command.result`.
// O `command.run` entra na fila e roda com a sessão ociosa; se o built-in abrir o seletor, a promessa pode nunca resolver:
// por isso a corrida com prazo (a promessa solta ganha um catch). Spike do V1-30 (#206, claude 2.1.334, -p stream-json) resolveu a hipótese do #98: `$.session.compact` rejeita em sessão headless/SDK (a do app), `$.prompt.submit('/compact ...')` é recusado pelo host (texto com `/`), e `$.command.run({ command: 'compact', args })` funciona: dispara o hook `session.compact` (trigger manual) e só resolve, com `{}`, quando a compactação termina; chamado com um turno em andamento ele enfileira e roda depois dele. De dentro de um hook `prompt.submit` o host o recusa (aqui parte do timer do poll, então vale).
async function runCommandInstruction($: EngineInterface, instructionId: string, cmd: CommandInstruction): Promise<void> {
  let res: CommandResult
  try {
    res = cmd.command === 'exit' ? await runExit($) : cmd.command === 'model' && cmd.invalid ? { command: 'model', ok: false, error: tr('argumento inválido') } : cmd.command === 'model' ? await runModel($, cmd.args) : await runCompact($, cmd.instructions)
  } catch (err) {
    res = { command: cmd.command, ok: false, error: errText(err) }
  }
  await emit($, 'command.result', { instructionId, ...res })
}

async function readModel($: EngineInterface): Promise<string> {
  try {
    return String((await $.session.model()) ?? '')
  } catch {
    return ''
  }
}

async function withDeadline<T>($: EngineInterface, p: Promise<T>, ms = COMMAND_PRAZO_MS) {
  p.catch(() => {}) // vencido o prazo, uma rejeição tardia não fica sem tratamento
  let timer: { cancel: () => void } | undefined
  const tm = new Promise<void>(r => {
    timer = $.clock.after(ms, () => r())
  })
  try {
    return await raceDeadline(p, tm)
  } finally {
    timer?.cancel?.()
  }
}

async function runModel($: EngineInterface, args: string): Promise<CommandResult> {
  if (!args) return { command: 'model', ok: false, error: tr('informe o modelo (por exemplo /model sonnet)') }
  const before = await readModel($)
  let run: Promise<{ text?: string }>
  try {
    run = Promise.resolve($.command.run({ command: 'model', args }))
  } catch (err) {
    return { command: 'model', ok: false, error: errText(err) }
  }
  const r = await withDeadline($, run)
  if (!r.ok) return { command: 'model', ok: false, error: r.error, ...(before ? { model: before } : {}) }
  return modelOutcome(args, before, await readModel($), r.value?.text)
}

// /exit do escritório (L3, #126): o `command.run` enfileira o /exit e roda com a sessão ociosa. Se o host encerrar o processo, o
// `command.result` nem chega (quem avisa é o session.end). Se rejeitar, estourar o prazo ou voltar com a sessão viva, o erro vai ao
// escritório, que mantém o "Forçar encerramento" à disposição. Hipótese a confirmar na sessão real (#98): `exit` existe como comando.
async function runExit($: EngineInterface): Promise<CommandResult> {
  let run: Promise<unknown>
  try {
    run = Promise.resolve($.command.run({ command: 'exit' }))
  } catch (err) {
    return { command: 'exit', ok: false, error: errText(err) }
  }
  const r = await withDeadline($, run)
  return r.ok ? { command: 'exit', ok: true } : { command: 'exit', ok: false, error: r.error }
}

// Último resultado de `session.compact` visto pelo observador (só líder; manual/plugin): serve para detectar veto no caminho do command.run.
let compactSeen: CompactSeen = null

function compactViaNow(_$: EngineInterface): string {
  // O sandbox de hooks não deixa ler `$.command` como valor, então não dá para sondar o `run`: o `command.run` é sempre considerado disponível (o '' fica para quando o engine passar a informar). Falha em runtime vira ok:false com o motivo.
  return compactVia(startInteractive, true)
}

// V1-30 (#206): no CLI interativo vale $.session.compact; se o engine disser que ele não existe aqui (sessão headless/SDK do app) ou a sessão
// não é interativa, cai para $.command.run({ command: 'compact', args }), que resolve só quando a compactação termina. Nunca usa $.prompt.submit.
// Só um `session.compact` observado sem skip confirma (no spike o hook sempre termina antes do resolve do command.run); resolve sem compactação observada, prazo vencido ou veto = ok:false, e o servidor não envia a retomada. Rejeição do host ou nada compactado marca `unsupported`: o servidor passa a tratar a sessão como `compactVia ''`.
async function runCompact($: EngineInterface, instructions: string): Promise<CommandResult> {
  if (startInteractive) {
    let run: Promise<{ skip?: unknown }>
    try {
      run = Promise.resolve($.session.compact(instructions ? { instructions } : {}))
    } catch (err) {
      if (!isCompactIndisponivel(err)) return { command: 'compact', ok: false, via: 'session', error: errText(err) }
      return runCompactCommand($, instructions)
    }
    const r = await withDeadline($, run, COMPACT_PRAZO_MS)
    if (!r.ok) return !r.timeout && isCompactIndisponivel(r.error) ? runCompactCommand($, instructions) : { command: 'compact', ok: false, via: 'session', error: r.error }
    if (r.value?.skip) return { command: 'compact', ok: false, via: 'session', error: tr('um hook vetou a compactação') + (typeof r.value.skip === 'string' ? ' (' + r.value.skip.slice(0, 60) + ')' : '') }
    return { command: 'compact', ok: true, via: 'session' }
  }
  return runCompactCommand($, instructions)
}

async function runCompactCommand($: EngineInterface, instructions: string): Promise<CommandResult> {
  compactSeen = null
  let run: Promise<unknown>
  try {
    run = Promise.resolve($.command.run({ command: 'compact', ...(instructions ? { args: instructions } : {}) }))
  } catch (err) {
    return { command: 'compact', ok: false, via: 'command', unsupported: true, error: errText(err) }
  }
  const r = await withDeadline($, run, COMPACT_PRAZO_MS)
  if (!r.ok) return { command: 'compact', ok: false, via: 'command', error: r.error, ...(r.timeout ? {} : { unsupported: true }) } // prazo vencido não prova que o caminho não existe; rejeição do host prova
  const veto = compactVeto(compactSeen)
  if (veto) return { command: 'compact', ok: false, via: 'command', error: veto }
  if (!compactSeen) return { command: 'compact', ok: false, via: 'command', unsupported: true, error: tr('o /compact não compactou a conversa (nenhuma compactação confirmada)') }
  return { command: 'compact', ok: true, via: 'command' }
}

// Instruções do navegador -> mensagem na sessão (entra na fila e roda quando ociosa).
function startPolling($: EngineInterface): void {
  pollTimer?.cancel()
  let busy = false, busyDesde = 0, rodada = 0
  pollTimer = $.clock.every(1000, async () => {
    // V1-88 (#319): um GET que nunca responde não pode segurar o poll para sempre. Passado POLL_PRAZO_MS, a rodada presa é abandonada
    // e outra começa (se a presa ainda resolver, entrega o que trouxe: o servidor já marcou essas instruções como delivered).
    const agora = await kaAgora($)
    if (busy && agora - busyDesde < POLL_PRAZO_MS) return
    if (busy) pollFalhou = true
    const minha = ++rodada
    busy = true; busyDesde = agora
    try {
      if (!(await ready($))) { pollFalhou = true; return }
      const p = await ensureProject($)
      const sid = await sessionId($)
      const r = await api($, 'GET', `/api/instructions?project=${encodeURIComponent(p.key)}&session=${encodeURIComponent(sid)}`)
      const eraPo = souPo // o reenvio do session.start (abaixo) devolve o papel de PO mesmo se o servidor reiniciado o perdeu
      if (r.json?.role === 'manager' || r.json?.role === 'po' || r.json?.role === 'lead') { souGerente = r.json.role === 'manager'; souPo = r.json.role === 'po' } // V1-16: rebaixamento/promoção feitos pelo painel (V1-47: e a marcação como PO)
      const voltouDoAr = pollFalhou && r.json != null // V1-77 (#299): o servidor esteve fora e voltou
      if (r.json != null) pollFalhou = false
      if (shouldResume(r.json?.known, lastResumeAt, Date.now())) {
        // O servidor reiniciou e não conhece esta sessão: avisa de novo (cwd, modelo) para ela voltar ao escritório.
        lastResumeAt = Date.now()
        let model = ''
        try {
          model = await $.session.model()
        } catch {
          model = ''
        }
        await emit($, 'session.start', { model, cwd: projCwd || startCwd || p.root, interactive: startInteractive, compactVia: compactViaNow($), project: p.name, resumed: true, ...(eraPo ? { role: 'po' } : {}) })
        for (const s of resumeSubs(liveSubs)) void emit($, 'agent.start', s.payload, s.parentAgentId) // V1-22: sub-agentes vivos voltam
        for (const id of subsEmEspera) void emit($, 'agent.wait', { agentId: id, motivo: 'segundo-plano' }) // V1-53: e a espera deles
        armarReconciliacao($) // V1-58: e a reconciliação dos subs vivos
        if (bgLider > 0) void emit($, 'session.background', { n: bgLider })
        if (effortEnviado) void emit($, 'session.effort', { effort: effortEnviado }) // V1-57: e o effort efetivo
      } else if (voltouDoAr && r.json?.known === true) {
        // V1-77 (#299): o servidor reiniciou mas outro evento da sessão já a recriou (known:true) e os subs vivos sumiram: reenvia só eles (agent.start é idempotente), a espera e o segundo plano.
        for (const s of resumeSubs(liveSubs)) void emit($, 'agent.start', s.payload, s.parentAgentId)
        for (const id of subsEmEspera) void emit($, 'agent.wait', { agentId: id, motivo: 'segundo-plano' })
        armarReconciliacao($)
        if (bgLider > 0) void emit($, 'session.background', { n: bgLider })
      }
      for (const ins of (r.json?.instructions ?? []) as { id: string; text: string; kind?: string }[]) {
        void emit($, 'instruction.submitted', { id: ins.id, text: ins.text.slice(0, 200) })
        const cmd = parseCommandInstruction(ins.text)
        if (cmd) {
          cmdQ = cmdQ.then(() => runCommandInstruction($, ins.id, cmd)).catch(() => {})
          continue
        }
        rememberInstruction(instructionTexts, ins.text, Date.now())
        if (isHandoffInstruction(ins)) handoffs.submitted(ins.id, ins.text)
        else handoffs.noteSubmit() // L6: a sessão passa a ter um turno em andamento (um handoff pedido depois não pode tomar o fim dele)
        const handoffText = isHandoffInstruction(ins) ? ins.text : '' // L6: o hook prompt.submit pode não ver a chamada do próprio plugin; ao aceitar o submit, passa a valer também (se a sessão já estava em turno, pula o fim dele)
        // V1-88 (#319): só vale como entregue quando o submit resolve (instruction.accepted); a rejeição vira instruction.failed e o servidor devolve a instrução à fila
        void Promise.resolve($.prompt.submit({ text: ins.text, asUser: true })).then(() => { forgetInstruction(instructionTexts, ins.text); if (handoffText) handoffs.accepted(handoffText); void emit($, 'instruction.accepted', { id: ins.id }) }).catch((err) => { forgetInstruction(instructionTexts, ins.text); void emit($, 'instruction.failed', { id: ins.id, motivo: errText(err).slice(0, 200) }) }) // sem rejeição solta (hipótese a confirmar na sessão real, #98: o host pode recusar texto começando com '/')
      }
    } catch {
      pollFalhou = true // V1-77: o servidor pode ter caído; na volta reenvia os subs vivos
      // tenta de novo no próximo tick
    } finally {
      if (minha === rodada) busy = false // uma rodada abandonada não libera a que a substituiu
    }
  })
}

// Abre a página de teste /poc do projeto. Um lançador local leva o token no fragmento (#),
// que nunca vai ao servidor nem a logs; a página o guarda só na aba.
async function openPoc($: EngineInterface): Promise<string> {
  const p = await ensureProject($)
  if (!(await ready($))) {
    $.ui.toast(tr('Servidor do escritório não iniciou'))
    return problem ? problemMessage(problem, currentPort) : tr('Não consegui iniciar o servidor do escritório (porta {porta}).', { porta: await getPort($) })
  }
  const token = await readToken($)
  const base = String($.plugin.root).replace(/\\/g, '/')
  const target = `${await baseUrl($)}/poc?project=${encodeURIComponent(p.key)}#token=${token}`
  const launcher = `${base}/offices/poc-${p.key}.html`
  await $.fs.write(launcher, `<!doctype html><meta charset="utf-8"><title>POC</title><script>location.replace(${JSON.stringify(target)})</script>`)
  const info = await $.session.info()
  const nativePath = info.platform === 'windows' ? launcher.replace(/\//g, '\\') : launcher
  let ab: Abertura
  try {
    ab = await abrirNoNavegador($, { arquivo: nativePath })
  } finally {
    expireLauncher($, launcher) // #153: ver openOfficeLive
  }
  if (!ab.ok) {
    $.ui.toast(toastSemNavegadorDemo())
    return tr('Falha ao abrir a página POC ({motivo}).', { motivo: ab.motivo })
  }
  return tr('Página POC de {nome} aberta no navegador.', { nome: p.name })
}

// K5: /card N vincula esta sessão ao card #N do Kanban (o servidor grava o vínculo e o campo Agente no GitHub).
const cardHelp = (): string => tr('Uso: /card 15 vincula esta sessão ao card #15 do Kanban; /card 0 desvincula.')
async function cardCommand($: EngineInterface, args: string): Promise<{ text: string; context?: string[] }> {
  const a = parseCardArg(args)
  if (a.kind === 'help') return { text: cardHelp() }
  if (a.kind === 'invalid') return { text: tr('Não entendi "{texto}". {ajuda}', { texto: a.text, ajuda: cardHelp() }) }
  try {
    if (!(await ready($))) return { text: tr('Servidor do escritório fora do ar; tente de novo em instantes.') }
    const p = await ensureProject($)
    const body = { project: p.key, sessionId: await sessionId($), by: 'command', ...(a.kind === 'link' ? { number: a.number } : { key: null }) }
    const r = await api($, 'POST', '/api/board/link', body)
    if (!r.ok) {
      const msg = erroDoServidor(r.json, r.status) // V1-75 (#293): em inglês traduz por errorCode; em português é o texto como veio
      return { text: a.kind === 'link' ? tr('Não consegui vincular: {erro}', { erro: msg }) : tr('Não consegui desvincular: {erro}', { erro: msg }) }
    }
    if (a.kind === 'unlink') return { text: tr('Sessão desvinculada do card do Kanban.'), context: [tr('Esta sessão não está mais vinculada a um card do Kanban.')] }
    const n = r.json && r.json.number != null ? r.json.number : a.number
    // título que o servidor inventou ('(sem título)' + titleCode): em inglês vira '(untitled)'; em português é o mesmo texto de sempre
    const title = r.json && typeof r.json.title === 'string' ? (r.json.titleCode === 'kanban.sem-titulo' ? tr('(sem título)') : r.json.title) : ''
    return {
      text: title ? tr('Sessão vinculada ao card #{n} — {titulo}.', { n, titulo: title }) : tr('Sessão vinculada ao card #{n}.', { n }),
      context: [title ? tr('Esta sessão está vinculada ao card #{n} ({titulo}) do Kanban do projeto.', { n, titulo: title }) : tr('Esta sessão está vinculada ao card #{n} do Kanban do projeto.', { n })],
    }
  } catch {
    return { text: tr('Servidor do escritório fora do ar; tente de novo em instantes.') }
  }
}

// #160: modo de desenvolvimento (comando /escritorio-poc). Qualquer falha na leitura conta como desligado.
async function devAtivo($: EngineInterface): Promise<boolean> {
  try {
    return (await $.env.get('ESCRITORIO_DEV')) === '1'
  } catch {
    return false
  }
}

// V1-37 (#214): cache aquecido. Enquanto há sub-agente vivo, um `$.model.fork` (sem `effort`, sem ferramentas, fora da conversa)
// renova o cache do prompt da sessão principal antes de ele expirar. Nada de `$.prompt.submit`: a transcrição do LT não ganha mensagens.
// A decisão é `decidirKeepalive` (bridge.ts). Ao servidor vai só o evento `cache.renovado` com contagens; o texto do fork nunca sai daqui.
const KEEPALIVE_FORK_PRAZO_MS = 120000
let kaTimer: { cancel?: () => void } | null = null
let kaGen = 0 // cada rearme invalida o timer anterior (um timer velho que dispare depois não faz nada)
let kaUltimo: number | null = null // início do último request da main (depois de uma renovação, a hora dela)
let kaRenovacoes = 0
let kaCfg: { minMs: number; max: number } | null = null
let kaSemFork = false
let kaFalhaAvisada = false
let kaSemForkAvisado = false

function kaParar(): void {
  kaGen++
  try {
    kaTimer?.cancel?.()
  } catch {
    // o timer já tinha sumido
  }
  kaTimer = null
}
function kaZerar(): void {
  kaParar()
  kaUltimo = null
  kaRenovacoes = 0
  kaCfg = null
  kaSemFork = false
  kaFalhaAvisada = false
  kaSemForkAvisado = false
}
async function kaConfig($: EngineInterface): Promise<{ minMs: number; max: number }> {
  if (kaCfg) return kaCfg
  let min: unknown
  let max: unknown
  try {
    min = await $.env.get('ESCRITORIO_KEEPALIVE_MIN')
    max = await $.env.get('ESCRITORIO_KEEPALIVE_MAX')
  } catch {
    min = max = undefined
  }
  kaCfg = { minMs: Math.round(parseKeepaliveMin(min) * 60000), max: parseKeepaliveMax(max) }
  return kaCfg
}
async function kaAgora($: EngineInterface): Promise<number> {
  try {
    const n = await $.clock.now()
    return typeof n === 'number' && Number.isFinite(n) ? n : Date.now()
  } catch {
    return Date.now()
  }
}
// Arma (ou rearma) o timer para `minMs` depois do último request. Sem request visto, desligado ou sem fork: não arma.
async function kaArmar($: EngineInterface): Promise<void> {
  try {
    const cfg = await kaConfig($)
    kaParar()
    if (cfg.minMs <= 0 || cfg.max <= 0 || kaSemFork || kaUltimo == null) return
    const espera = Math.max(1, cfg.minMs - ((await kaAgora($)) - kaUltimo))
    const gen = kaGen
    kaTimer = $.clock.after(espera, () => void kaTick($, gen))
  } catch {
    // sem timer: o cache só não é renovado
  }
}
// Um request da sessão principal (turn.step; turn.complete só se ainda não houve nenhum): zera o contador e rearma.
async function kaRequest($: EngineInterface, soSeNovo = false): Promise<void> {
  try {
    if (soSeNovo && kaUltimo != null) return
    kaUltimo = await kaAgora($)
    kaRenovacoes = 0
    await kaArmar($)
  } catch {
    // o cache aquecido nunca derruba o turno
  }
}
async function kaSubVivo($: EngineInterface): Promise<boolean> {
  try {
    const lista = await $.agent.list()
    reconciliarSubs($, Array.isArray(lista) ? lista : undefined)
    return haSubVivo(lista)
  } catch {
    return liveSubs.size > 0 // reserva: o V1-22 guarda os sub-agentes vistos pelo plugin
  }
}
async function kaEvento($: EngineInterface, d: Record<string, unknown>): Promise<void> {
  try {
    await emit($, 'cache.renovado', d)
  } catch {
    // sem servidor: o feed só não mostra
  }
}
async function kaTick($: EngineInterface, gen: number): Promise<void> {
  if (gen !== kaGen) return
  kaTimer = null
  try {
    if (!(await ready($))) return // Demo (sem servidor): nenhum efeito, nenhum fork
    if (gen !== kaGen) return
    const cfg = await kaConfig($)
    const dec = decidirKeepalive({ agora: await kaAgora($), ultimoRequestMain: kaUltimo, subVivo: await kaSubVivo($), renovacoes: kaRenovacoes, minMs: cfg.minMs, max: cfg.max, forkDisponivel: !kaSemFork })
    if (gen !== kaGen) return
    if (dec.acao === 'esperar') {
      kaTimer = $.clock.after(Math.max(1, dec.aguardarMs ?? cfg.minMs), () => void kaTick($, gen))
      return
    }
    if (dec.acao === 'parar') return
    const n = ++kaRenovacoes
    await resolverIdioma($) // o prompt do fork sai no idioma do plugin
    const r = await withDeadline($, Promise.resolve($.model.fork({ prompt: keepalivePrompt() })), KEEPALIVE_FORK_PRAZO_MS) // sem `effort`: outro nível poderia reescrever o cache
    const mudou = gen !== kaGen // houve request real da main durante o fork: ele já rearmou o timer
    let semFork = false
    let falha: string | null = null
    let lidos: number | null = null
    if (!r.ok) {
      if (!r.timeout && classificarErroSonda(r.error) === 'negado') semFork = true
      else falha = r.timeout ? 'prazo' : limparErroSonda(r.error).slice(0, 40)
    } else if (sondaNegada(r.value)) {
      semFork = true
    } else {
      const f = resumirFork(r.value)
      if (f.isAnswered === false || (f.isAnswered === null && f.reason)) falha = f.reason || tr('sem resposta@@motivo da renovação do cache')
      else lidos = f.cacheRead
    }
    if (semFork) {
      kaSemFork = true // sem fork no app: fica desligado e não cai para o prompt.submit
      if (!kaSemForkAvisado) {
        kaSemForkAvisado = true
        await kaEvento($, eventoCache(false, { motivo: 'sem-fork' }))
      }
      return
    }
    if (falha !== null) {
      if (!kaFalhaAvisada) {
        kaFalhaAvisada = true
        await kaEvento($, eventoCache(false, { motivo: 'falha', reason: falha }))
      }
    } else {
      await kaEvento($, eventoCache(true, { n, max: cfg.max, lidos }))
    }
    if (mudou) return
    kaUltimo = await kaAgora($) // a renovação conta como leitura do cache
    await kaArmar($)
  } catch {
    // o cache aquecido nunca derruba nada
  }
}

// V1-33 (#210): sonda das APIs do engine. Cada item roda isolado, com prazo e try/catch próprios; um que trava ou falha não
// impede os outros. Sem efeito colateral: sem `--fork` o modelo não é chamado. Só contagens, tamanhos e status vão ao relatório.
const SONDA_PRAZO_MS = 15000
const SONDA_FORK_PRAZO_MS = 120000
async function sondaItem($: EngineInterface, id: string, titulo: string, fn: () => Promise<{ status?: 'ok' | 'negado'; detalhe: string }>, ms = SONDA_PRAZO_MS): Promise<SondaResultado> {
  const r = await withDeadline($, (async () => fn())(), ms)
  if (!r.ok) return { id, titulo, status: r.timeout ? 'erro' : classificarErroSonda(r.error), detalhe: limparErroSonda(r.error) }
  return { id, titulo, status: r.value.status ?? 'ok', detalhe: r.value.detalhe }
}
async function rodarSonda($: EngineInterface, opts: { fork: boolean }): Promise<string> {
  const out: SondaResultado[] = []
  let uuid = null as string | null
  out.push(await sondaItem($, 'interactive', 'interactive e plataforma', async () => {
    const info = (await $.session.info()) as { platform?: unknown } | null
    return { detalhe: `interactive=${startInteractive}, platform=${String(info?.platform ?? '?').slice(0, 20)}` }
  }))
  out.push(await sondaItem($, 'messages-last', 'session.messages({ last: 5 })', async () => {
    const r = await $.session.messages({ last: 5 })
    if (sondaNegada(r)) return { status: 'negado', detalhe: 'recusado pelo host' }
    const c = contarLinhas(linhasDe(r))
    uuid = c.primeiroUuid
    return { detalhe: `${c.linhas} linha(s), ${c.comUuid} com uuid` }
  }))
  out.push(await sondaItem($, 'messages-after', 'session.messages({ after })', async () => {
    if (!uuid) throw new Error('nenhuma linha com uuid para testar')
    const r = await $.session.messages({ after: uuid })
    if (sondaNegada(r)) return { status: 'negado', detalhe: 'recusado pelo host' }
    return { detalhe: `${linhasDe(r).length} linha(s) depois da referência` }
  }))
  out.push(await sondaItem($, 'messages-api', "session.messages({ as: 'api', last: 20 })", async () => {
    const r = await $.session.messages({ as: 'api', last: 20 })
    if (sondaNegada(r)) return { status: 'negado', detalhe: 'recusado pelo host' }
    const t = contarThinking(linhasDe(r))
    return { detalhe: `thinking=${t.thinking}, com texto=${t.comTexto}, tamanhos=[${t.tamanhos.join(',')}], redacted_thinking=${t.redacted}` }
  }))
  out.push(await sondaItem($, 'agent-list', 'agent.list()', async () => {
    const r = await $.agent.list()
    if (sondaNegada(r)) return { status: 'negado', detalhe: 'recusado pelo host' }
    const a = resumirAgentes(linhasDe(r))
    const st = Object.entries(a.status).map(([k, v]) => `${k}:${v}`).join(',') || '-'
    const ss = Object.entries(contarPorStatus(linhasDe(r))).map(([k, v]) => `${k}:${v}`).join(',') || '-' // V1-53: `waiting` é o sub preso a tarefa em segundo plano
    return { detalhe: `${a.agentes} agente(s), taskStatus=[${st}], status=[${ss}], com lastRequest.cacheTtl=${a.comCacheTtl}` }
  }))
  out.push(await sondaItem($, 'command-list', 'command.list()', async () => {
    const r = await $.command.list()
    if (sondaNegada(r)) return { status: 'negado', detalhe: 'recusado pelo host' }
    return { detalhe: `compact na lista=${temComando(linhasDe(r), 'compact')}` }
  }))
  if (opts.fork) {
    out.push(await sondaItem($, 'model-fork', 'model.fork (sem effort)', async () => {
      await resolverIdioma($)
      const r = await $.model.fork({ prompt: keepalivePrompt() })
      if (sondaNegada(r)) return { status: 'negado', detalhe: 'recusado pelo host' }
      const f = resumirFork(r)
      return { detalhe: `isAnswered=${f.isAnswered}, reason=${f.reason || '-'}, cache_read=${f.cacheRead}, cache_creation=${f.cacheCreation}, output=${f.saida}` }
    }, SONDA_FORK_PRAZO_MS))
  }
  return formatarSonda(out, opts)
}

// Ferramentas e comandos do plugin (V1-18, #178; #255).
// #255: as ferramentas NÃO usam `$.tool.register`: o host sobe um servidor MCP HTTP local para elas e o `tools/list` dele
// falha ("TypeError dialing ... InvalidHTTPResponse"), então nunca apareciam. Entram pelo hook `tool.list` (entrada com
// `mcp: false`, nome simples); a chamada chega ao `on('tool.call')` abaixo, que responde com handlePerguntar/handleDecisao.
// Cada ferramenta é montada à parte (erro numa não derruba a outra nem o pool) e nome já existente no pool não duplica.
// Registro de depuração (sem token): `$.ui.log` no log de debug do Claude Code (`claude --debug`, arquivo em ~/.claude/debug/).
function logDebug($: EngineInterface, msg: string): void {
  try {
    void Promise.resolve($.ui.log(msg, { to: 'debug' })).catch(() => {})
  } catch {
    // sem log: o resto segue
  }
}
// Depois do session.start: confere se o pool traz as duas ferramentas. Se não, registra no log de debug e avisa o
// escritório com o evento `plugin.aviso` (sem token). Nunca lança.
async function conferirFerramentas($: EngineInterface): Promise<void> {
  try {
    await resolverIdioma($)
    const pool = (await $.tool.list()) as unknown
    const spec = toolsSpec()
    const faltam = ferramentasFaltando(pool, spec)
    if (faltam && !faltam.length) logDebug($, `escritorio: ferramentas no pool: ${spec.map(x => x.name).join(', ')}`)
    if (!faltam || !faltam.length) return
    const msg = tr('Ferramentas do escritório indisponíveis nesta sessão: {faltam} (hook tool.list; card #255).', { faltam: faltam.join(', ') })
    logDebug($, `escritorio: ${msg}`)
    void emit($, 'plugin.aviso', { codigo: 'ferramentas-indisponiveis', mensagem: msg, faltam })
  } catch (err) {
    logDebug($, `escritorio: não consegui conferir as ferramentas: ${errText(err)}`)
  }
}
// V1-74 (#292): função (o idioma só é conhecido em tempo de execução). `/office` é apelido do `/escritorio`; as descrições em português
// são as de sempre. Os argumentos extras (pm, tl, none, unlink) valem em qualquer idioma e ficam no README.
const comandosSpec = (): { name: string; description: string; dev?: true; aliases?: readonly string[] }[] => [
  { name: 'escritorio', aliases: ['office'], description: tr('Abre o Escritório de Agentes 3D deste projeto e torna esta sessão o Gerente de Projeto (/escritorio lt: abre sem ser GP; /escritorio gp: volta a ser GP; /escritorio po: abre e marca esta sessão como PO; /escritorio link: só mostra um endereço de uso único para abrir à mão, útil no WSL ou sem navegador; /escritorio nome <nome>: dá nome a esta sessão no escritório, e --limpar tira)') },
  // #160: a página POC é ferramenta de desenvolvimento; só aparece com ESCRITORIO_DEV=1.
  { name: 'escritorio-poc', description: tr('Abre a página POC do canal de volta (eventos, perguntas, instruções)'), dev: true },
  { name: 'escritorio-sonda', description: tr('Sonda das APIs do engine (contagens e status, sem conteúdo); --fork também testa model.fork e gasta tokens'), dev: true },
  { name: 'card', description: tr('Vincula esta sessão a um card do Kanban: /card 15 (ou /card 0 para desvincular)') },
]
async function registerSurface($: EngineInterface): Promise<void> {
  await resolverIdioma($) // as descrições dos comandos já saem no idioma certo
  const falha = (o: string, err: unknown) => {
    try {
      $.ui.log(`escritorio: não registrei ${o}: ${errText(err)}`, { to: 'debug' })
    } catch {
      // sem log: o resto segue
    }
  }
  const dev = await devAtivo($)
  for (const { dev: soDev, ...c } of comandosSpec()) {
    if (soDev && !dev) continue
    try {
      await $.command.register(c)
    } catch (err) {
      // O erro de um apelido já usado (o usuário tem o próprio /office) recusa o registro INTEIRO: registra de novo sem apelidos, para o /escritorio nunca se perder.
      if (!c.aliases) {
        falha(`o comando /${c.name}`, err)
        continue
      }
      falha(`o apelido /${c.aliases.join(', /')} de /${c.name}`, err)
      try {
        await $.command.register({ name: c.name, description: c.description })
      } catch (err2) {
        falha(`o comando /${c.name}`, err2)
      }
    }
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await registerSurface($) // nunca rejeita: cada registro de comando no seu try/catch
    const started = await next(e)
    void conferirFerramentas($) // #255: avisa (log de debug + escritório) se as ferramentas não entraram no pool
    void sweepLaunchers($) // #153: lançadores antigos com token viram o aviso sem token
    void (async () => {
      try {
        startCwd = e.cwd
        startInteractive = e.isInteractive
        const p = await ensureProject($)
        if (!(await ready($))) return
        let model = ''
        try {
          model = await $.session.model()
        } catch {
          model = ''
        }
        startSent = true
        await emit($, 'session.start', { model, cwd: e.cwd, interactive: e.isInteractive, compactVia: compactViaNow($), project: p.name })
        startPolling($)
        armarReconciliacao($) // V1-58: o hot reload zera o timer; se ainda há subs (liveSubs), rearma
        void emitContext($, true)
        void sendCast($, p, e.cwd)
      } catch {
        // a POC nunca derruba a sessão
      }
    })()
    return started
  }).catch(($, e, next) => next(e)) // falha do hook (ex.: estouro de prazo): o engine segue com a sessão, sem derrubar nada

  // #255: PerguntarAoUsuario e PedirDecisao entram no pool por aqui (não por `$.tool.register`); o hook nunca lança.
  on('tool.list', async ($, e, next) => {
    const r = await next(e)
    try {
      if (!r || !Array.isArray(r.value)) return r
      await resolverIdioma($) // as descrições saem no idioma do plugin
      const lista = adicionarFerramentas(r.value, toolsSpec(), (nome, err) => logDebug($, `escritorio: não montei a ferramenta ${nome}: ${errText(err)}`))
      return lista === r.value ? r : { ...r, value: [...lista] }
    } catch {
      return r
    }
  }).catch(($, e, next) => next(e))

  // V1-30 (#206): só observa (repassa next(e); trigger ausente conta como manual, como no engine de teste); guarda se a compactação manual/do plugin do líder foi vetada, porque o command.run resolve `{}` mesmo assim.
  on('session.compact', async ($, e, next) => {
    const res = await next(e)
    await resolverIdioma($) // o motivo do veto aparece no erro do /compact (compactVeto)
    if (!e.agentId && (e.trigger === undefined || e.trigger === 'manual' || e.trigger === 'plugin')) compactSeen = { skip: typeof res?.skip === 'string' ? res.skip || tr('sem motivo') : res?.skip ? tr('sem motivo') : null }
    return res
  })

  on('session.end', async ($, e, next) => {
    pollTimer?.cancel()
    pollTimer = null
    pararReconciliacao() // V1-58
    kaZerar() // V1-37: cancela o timer do cache aquecido
    await emit($, 'session.end', { reason: e.reason })
    startSent = false
    primeiroPromptVisto = false
    souPo = false
    return next(e)
  })

  on('command.run', { command: 'escritorio' }, async ($, e) => {
    await resolverIdioma($) // o hot reload pode chegar aqui antes do session.start
    return abrirEPromover($, e.args)
  })

  // V1-16: manual do GP no prompt de sistema enquanto esta sessão for o Gerente de Projeto.
  on('prompt.compose', async ($, e, next) => {
    const r = await next(e)
    if (!souGerente) return r
    const traits = (e as { traits?: readonly string[] }).traits ?? []
    if (traits.includes('teammate') || traits.includes('analysis')) return r // só a sessão principal recebe o manual
    try {
      await resolverIdioma($) // o manual sai no idioma do plugin (só o GP lê; sem custo nas outras sessões)
      const p = await read($, project)
      return { ...r, sections: [...r.sections, { id: GP_SECTION_ID, text: manualGerente(p ? p.name : '', sidCache), scope: 'session' as const }] }
    } catch {
      return r
    }
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'card' }, async ($, e) => {
    await resolverIdioma($)
    return cardCommand($, e.args)
  })

  on('command.run', { command: 'escritorio-poc' }, async ($, e, next) => {
    if (!(await devAtivo($))) return next(e)
    await resolverIdioma($)
    return { text: await openPoc($) }
  })

  on('command.run', { command: 'escritorio-sonda' }, async ($, e, next) => {
    if (!(await devAtivo($))) return next(e)
    return { text: await rodarSonda($, { fork: /(^|\s)--fork(\s|$)/.test(String(e.args ?? '')) }) }
  })

  // Toda chamada de ferramenta: início/fim para o escritório. AskUserQuestion corre contra o navegador.
  on('tool.call', async ($, e, next) => {
    await resolverIdioma($) // avisos, cartões e o texto das ferramentas de pergunta saem no idioma certo mesmo antes do session.start
    const a = e as unknown as Record<string, unknown>
    const tool = e.tool as string
    const agentId = (a.agentId as string | undefined) || undefined
    const callId = String(a.tool_use_id ?? '')
    // V1-34 (#211): antes do tool.start, o que o agente escreveu desde a última leitura (uma leitura por loop, limitada por `after`).
    try {
      await withDeadline($, conversa.aoChamarFerramenta(leitorConversa($), agentId), CONVERSA_PRAZO_MS)
    } catch {
      // a conversa é só informativa: nunca atrasa nem derruba a ferramenta
    }
    void emit($, 'tool.start', { callId, tool, target: summarize(tool, a) }, agentId)
    if (!agentId) {
      lastMainTool = tool
      // Caixa de "próximo passo" do Claude Desktop: publica em segundo plano e deixa a chamada seguir intacta.
      if (tool === WRAP_UP_TOOL) {
        const w = parseWrapUp(a)
        if (w) {
          turnWaitingPublished = true
          publishWaiting($, 'wrap_up', w, callId)
        }
      }
    }
    subAgiu(agentId) // V1-53: voltou a agir
    const t0 = Date.now()
    let out: any
    // V1-55 (#254): a chamada fica registrada enquanto a permissão e a ferramenta correm; o PermissionRequest casa com ela.
    const pend: PendingCall = registerCall(callReg, callId, agentId ?? '', tool, a)
    try {
      out = tool === 'AskUserQuestion' ? await handleAsk($, e, next) : tool === PERGUNTAR_TOOL ? await handlePerguntar($, e) : tool === PEDIR_TOOL ? await handleDecisao($, e) : await next(e)
    } catch (err) {
      void emit($, 'tool.end', { callId, tool, ok: false, ms: Date.now() - t0 }, agentId)
      throw err
    } finally {
      settleCall(callReg, pend) // decidida (negada, ou já rodou) ou erro: o cartão de permissão casado fecha
    }
    // V1-77 (#299): dono da tarefa em segundo plano e relatório entregue (SubagentHandback com sucesso); só leitura, nunca atrasa nem derruba a ferramenta
    try {
      const tid = idDaTarefaEmSegundoPlano(out)
      if (tid) lembrarDonoDaTarefa(donosTarefa, tid, agentId ?? '')
      if (agentId && tool === HANDBACK_TOOL && handbackEntregue(out)) {
        subsEntregues.add(agentId)
        if (subsEntregues.size > 200) subsEntregues.delete(subsEntregues.values().next().value as string)
        if (subsEmEspera.has(agentId)) endAgent($, agentId, true) // o agent.report chegou ~0,1 s antes do retorno do Handback e o pôs em espera: sai agora (endedAgents impede que um fimDeSub pendente o recoloque)
      }
    } catch {
      // informativo
    }
    const ok = !!out && out.deny === undefined && out.isError !== true
    let file: FileChange | null = null
    if (ok && FILE_TOOLS.includes(tool)) {
      try {
        file = buildFile(tool, a, out)
        if (file) rememberFile(changedFiles, agentId ?? '', file)
      } catch {
        file = null
      }
    }
    void emit($, 'tool.end', { callId, tool, ok, ms: Date.now() - t0, ...(file ? { file } : {}) }, agentId)
    if (!agentId) {
      void emitContext($)
      // V1-25 (#194): o app recusou o start_session; só avisa o escritório (nunca altera `out`, nunca lança).
      try {
        const rec = classifySessionResult(tool, out)
        if (rec && 'motivo' in rec) void emit($, 'app.recusa', { tool, motivo: rec.motivo, origem: mainTurnOrigin, viaEscritorio: mainTurnOrigin === 'plugin:escritorio-agentes', appLink: await appLink($) })
        else if (rec) void emit($, 'app.sessao', { tipo: 'proposta', titulo: startSessionInfo(a.tool_input ?? a).title, appLink: await appLink($) })
      } catch {
        // aviso é só informativo
      }
    }
    return out
  }).catch(($, e, next) => next(e))

  // V1-55 (#254): depois do allow e antes de a ferramenta rodar (o sinal mais cedo de "decidido no app"). Só avisa; nunca altera a chamada.
  on('tool.run', ($, e, next) => {
    try {
      settleCallById(callReg, String((e as unknown as Record<string, unknown>).tool_use_id ?? ''))
    } catch {
      // só informativo
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // Permissão: só quando o diálogo nativo realmente seria mostrado (#10).
  on('classic.PermissionRequest', async ($, e, next) => {
    await resolverIdioma($)
    return handlePermission($, e, next)
  }).catch(($, e, next) => next(e))

  on('prompt.submit', async ($, e, next) => {
    let model = ''
    try {
      model = await $.session.model()
    } catch {
      model = ''
    }
    turnWaitingPublished = false
    lastMainTool = ''
    try {
      const org = (e as { origin?: { kind?: string; name?: string } }).origin // V1-25 (#194): quem iniciou o turno (digitado no app, plugin, outra sessão...)
      mainTurnOrigin = org?.kind ? (org.kind === 'plugin' && org.name ? `plugin:${org.name}` : String(org.kind)) : ''
    } catch {
      mainTurnOrigin = ''
    }
    const source = promptSource((e as { origin?: { kind?: string; name?: string } }).origin, e.text, instructionTexts, Date.now()) // V1-29 (#202): a origem decide; o texto pendente é só reserva sem origin
    handoffs.onPrompt(e.text)
    // V1-47 (#224): o GP abre o PO com a linha `[escritorio:papel=po]` no brief; só o primeiro prompt vale e o GP nunca é rebaixado.
    if (!primeiroPromptVisto) {
      primeiroPromptVisto = true
      if (!souGerente && parsePapelMarcador(e.text) === 'po') void marcarPoPeloMarcador($) // em segundo plano: não atrasa o turno
    }
    const full = clipPrompt(e.text, 8000)
    void emit($, 'prompt', { text: e.text.slice(0, 200), full: full.text, ...(full.truncated ? { promptTruncated: true } : {}), source, ...(mainTurnOrigin ? { origin: mainTurnOrigin } : {}), model })
    return next(e)
  }).catch(($, e, next) => next(e))

  // V1-37 (#214): cada request da sessão principal (sem agentId) renova o cache sozinho: guarda a hora e rearma o timer do cache aquecido.
  on('turn.step', async function* ($, e, next) {
    if (!(e as { agentId?: string }).agentId) await kaRequest($)
    else subAgiu((e as { agentId?: string }).agentId) // V1-53: sub retomado
    return yield* next(e)
  })

  // Fim de turno da sessão principal (native): o líder volta ao lounge. Num sub-agente é o fim dele.
  on('turn.complete', async ($, e, next) => {
    await resolverIdioma($) // publishWaiting (cabeçalho "Próximo passo") pode rodar antes do session.start após um hot reload
    const agentId = (e as { agentId?: string }).agentId
    endTurnFor(callReg, agentId ?? '') // V1-55 (#254): permissão ainda aberta deste agente fecha como "decidida no Claude"
    let handoffAnswered = false
    // V1-34 (#211): o que faltou da narração e a resposta final (no sub-agente, o relatório), antes do turn.end/agent.end.
    try {
      await withDeadline($, conversa.aoFimDoTurno(leitorConversa($), agentId, (e as { answer?: unknown }).answer), CONVERSA_FIM_PRAZO_MS)
    } catch {
      // a conversa é só informativa
    }
    if (!agentId) {
      void emit($, 'turn.end', {})
      void emitContext($, true)
      const h = handoffs.onTurnComplete(e as { answer?: unknown; isAborted?: boolean })
      if (h) { handoffAnswered = true; void emit($, 'handoff.result', { ...h }) }
    } else {
      // V1-53 (#247) e V1-77 (#299): sub que só encerrou o turno preso a tarefa em segundo plano não sai do escritório (regra única em `fimDeSub`).
      const abortado = e.reason === 'aborted' || e.isAborted === true // V1-58 (#258): sub parado pelo usuário/engine
      await fimDeSub($, agentId, { origem: 'turno', parado: abortado, falhou: false, ok: e.reason === 'answer' && !abortado })
    }
    if (agentId) return next(e)
    const desdeLider = geracaoAtividade
    reconciliarSubs($, (subsEmEspera.size || liveSubs.size) ? await listaDeAgentes($) : undefined, desdeLider) // V1-53: fim de turno do líder reconcilia os subs vivos (V1-58)
    void kaRequest($, true) // V1-37: sem turn.step visto, o fim do turno é a melhor hora-base
    // V1-18: fim de turno da sessão principal com pergunta no último parágrafo = esperando o usuário (sem duplicar com wrap_up/ferramentas de pergunta).
    const skip = handoffAnswered || turnWaitingPublished || ASK_TOOLS.includes(lastMainTool) // o handoff é resposta ao escritório, nunca pergunta ao usuário
    turnWaitingPublished = false
    lastMainTool = ''
    const r = await next(e)
    if (e.reason === 'answer' && !skip) {
      try {
        const w = perguntaNoFimDoTurno((r as { text?: string } | undefined)?.text || e.answer)
        if (w) publishWaiting($, 'fim-de-turno', w)
      } catch {
        // heurística nunca derruba o fim do turno
      }
    }
    return r
  }).catch(($, e, next) => next(e))

  // O spawn resolve quando o sub-agente COMEÇOU (o fim vem em turn.complete/agent.report).
  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    const agentId = (r as { agentId?: string }).agentId
    if (agentId && !(r as { deny?: string }).deny) {
      endedAgents.delete(agentId)
      subsEntregues.delete(agentId) // V1-77 (#299): retomado pelo mesmo id: o relatório anterior não vale mais
      subAgiu(agentId)
      const sub = clipPrompt(e.prompt, 16000)
      // H4 (#34): modelo pedido pelo líder (e.model), separado do efetivo (r.model); só vai se o host o informou.
      const modelRequested = typeof e.model === 'string' && e.model.trim() ? e.model.trim().slice(0, 80) : undefined
      const startData = {
          agentId,
          subagentType: e.subagentType,
          description: String(e.description ?? '').slice(0, 120),
          model: (r as { model?: string }).model ?? e.model ?? e.parentModel,
          ...(modelRequested ? { modelRequested } : {}),
          prompt: sub.text,
          ...(sub.truncated ? { promptTruncated: true } : {}),
          ...(profileInfo(e.subagentType) ?? {}),
        }
      rememberSub(liveSubs, agentId, startData, e.parentAgentId || undefined)
      if (!kaTimer && kaUltimo != null) void kaArmar($) // V1-37: um sub novo rearma o timer se ele tinha parado (a hora-base segue o último request da main)
      void emit($, 'agent.start', startData, e.parentAgentId || undefined)
      ausenciasSub.delete(agentId)
      armarReconciliacao($) // V1-58: sub vivo = timer de reconciliação
    }
    return r
  }).catch(($, e, next) => next(e))

  // V1-53 (#247): reserva do `waiting` (se `$.agent.list()` falhar) e comando próprio do líder em segundo plano.
  on('classic.SubagentStop', async ($, e, next) => {
    try {
      const x = e as unknown as { agent_id?: string; background_tasks?: unknown }
      if (x.agent_id) {
        // V1-77 (#299): só as tarefas PRÓPRIAS (`background_tasks` é da sessão inteira: traz o próprio sub, os irmãos e os shells de todos)
        const aid = x.agent_id
        bgReserva.set(aid, reservaPropria(x.background_tasks, aid, id => donosTarefa.get(id), id => liveSubs.get(id)?.parentAgentId === aid))
        if (bgReserva.size > 100) bgReserva.delete(bgReserva.keys().next().value as string)
      }
    } catch {
      // só uma reserva
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // (PostToolUse e não PreToolUse: o $.classic do engine 2.1.334 não tem PreToolUse; o effort chega cedo, após a 1a ferramenta)
  on('classic.PostToolUse', async ($, e, next) => {
    avisarEffort($, e)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('classic.Stop', async ($, e, next) => {
    avisarEffort($, e)
    try {
      const n = contarSegundoPlano((e as unknown as { background_tasks?: unknown }).background_tasks, id => donosTarefa.get(id)) // V1-77: sem os shells de sub-agente
      if (n !== bgLider) {
        bgLider = n
        void emit($, 'session.background', { n })
      }
    } catch {
      // só informativo
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('agent.report', async ($, e, next) => {
    // V1-58: parada = ok:false + motivo 'parado'; V1-77 (#299): `completed` de um sub que só parou à espera não o encerra (mesma regra do turn.complete)
    // (sem await: a leitura da lista não atrasa a entrega do relatório ao líder)
    void fimDeSub($, e.agentId, { origem: 'relatorio', parado: e.status === 'stopped', falhou: e.status !== 'completed' && e.status !== 'stopped', ok: e.status === 'completed' })
      .catch(() => endAgent($, e.agentId, e.status === 'completed', e.status === 'stopped'))
    return next(e)
  }).catch(($, e, next) => next(e))

  // V1-61 (#270): desenho do painel de pergunta/decisão no terminal (um painel por chamada; ver `perguntarNoChat`).
  on('ui.render', { component: 'Pane' }, async ($, e, next) => {
    const id = (e as any).requestId
    if (!ehPainelAsk(id)) return next(e)
    await resolverIdioma($)
    const { Box, Button, Input, Text } = $.ui.resolve(e)
    const st = (await read($, paineisAsk))[id]
    if (!st) return <Text dimColor>{tr('Esta pergunta já foi respondida ou expirou. Feche o painel (Esc).')}</Text>
    const responder = (v: string) => {
      const t = v.trim()
      if (!t) return
      // grava a resposta no átomo (quem perguntou a lê) e fecha o painel
      void Promise.resolve(update($, paineisAsk, m => (m[id] ? { ...m, [id]: { ...m[id], resposta: t } } : m)))
        .catch(() => {})
        .then(() => $.ui.close({ id }))
        .catch(() => {})
    }
    return (
      <Box flexDirection="column">
        <Text bold>{st.pergunta}</Text>
        {st.contexto ? <Text dimColor>{st.contexto}</Text> : null}
        {st.opcoes.map((o, i) => (
          <Box key={`o${i}`} flexDirection="column">
            <Button key={`opt-${i}`} label={`${i + 1}. ${o.rotulo}${o.recomendada ? ` (${tr('recomendada')})` : ''}`} hotkey={i < 9 ? String(i + 1) : undefined} onPress={() => responder(o.rotulo)} />
            {o.descricao ? <Text dimColor>   {o.descricao}</Text> : null}
          </Box>
        ))}
        <Input key="outra" label={tr('Outra resposta: ')} placeholder={tr('digite e tecle Enter')} onSubmit={responder} />
        <Text dimColor>{tr('Também dá para responder pelo escritório. Esc fecha sem responder.')}</Text>
      </Box>
    )
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    await resolverIdioma($)
    const p = await read($, project)
    const { Box, Button, Text } = $.ui.resolve(e)
    return (
      <Box>
        <Button key="open-office" label={tr('🏢 Abrir escritório')} onPress={() => void abrirEPromover($, '').catch(() => {})} />
        <Text dimColor> {p ? p.name : ''}</Text>
      </Box>
    )
  })
}
