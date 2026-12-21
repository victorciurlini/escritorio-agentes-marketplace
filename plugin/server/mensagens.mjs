// V1-73 (#291): catálogo das mensagens do servidor que chegam ao cliente (erros, avisos do quadro, lançador e atualização).
// Cada mensagem tem um CÓDIGO estável (área.nome, em kebab) e uma frase em português com {variaveis}: o texto em português que o cliente
// recebe é, byte a byte, o de antes. O JSON da API é sempre em português, com o código e os parâmetros ao lado (docs/CONTRACT-v2.md):
//   error -> errorCode, errorParams | message -> messageCode, messageParams | notice -> noticeCode, noticeParams
//   reason -> reasonCode, reasonParams | erro -> erroCode, erroParams | proximosPassos -> proximosPassosCodes
// Quem traduz é o cliente (src/06-en-servidor.js e src/07-servidor-mensagens.js); o teste dev/servidor-idioma-test.mjs confere os dois lados.
//   - Plural = dois códigos. Um parâmetro pode ser outra mensagem (composição): no JSON ele vai como { cod, params, texto }.
//   - Texto que vem de fora (erro do GitHub, saída de comando, nome de card) entra como PARÂMETRO, depois de red() e com os mesmos cortes de antes.
//   - Nunca token em parâmetro, em log ou em código.
//   - Código novo exige a frase aqui e a tradução no cliente; o teste acusa os dois esquecimentos e todo `error:` com literal fora de msg().
export const CATALOGO = Object.freeze({
  // ---- geral
  'geral.host-recusado': 'host/origin recusado',
  'geral.nao-encontrado': 'não encontrado',
  'geral.office-nao-encontrado': 'escritorio-agentes.html não encontrado (rode node build.mjs ou tools/sync-plugin.mjs)',
  'geral.token-invalido': 'token ausente ou inválido',
  'geral.project-invalido': 'project inválido',
  'geral.corpo-invalido': 'corpo inválido',
  'geral.corpo-grande': 'corpo grande demais',
  'geral.json-invalido': 'JSON inválido',
  'geral.detalhe': '{detalhe}',
  'geral.key-invalida': 'key inválida',
  'geral.opid-invalido': 'opId inválido',
  'geral.role-invalido': 'role inválido',
  'geral.cast-lista': 'cast deve ser uma lista',
  'geral.gravar-profile-roles': 'não foi possível gravar profile-roles.json',
  // ---- sessao
  'sessao.desconhecida': 'sessão desconhecida',
  'sessao.desconhecida-ou-encerrada': 'sessão desconhecida ou encerrada',
  'sessao.id-invalido': 'sessionId inválido',
  'sessao.role-invalido': 'role deve ser \'manager\', \'po\' ou \'lead\'',
  'sessao.tabela-papeis-cheia': 'tabela de papéis cheia',
  'sessao.titulo-invalido': 'title deve ser texto',
  'sessao.texto-vazio': 'text vazio',
  // ---- pergunta
  'pergunta.questions-lista': 'questions deve ser lista',
  'pergunta.decision-opcoes': 'decision exige de 2 a 4 opções',
  'pergunta.expires-invalido': 'expiresAt inválido (epoch ms no futuro, até 24 h)',
  'pergunta.desconhecida': 'pergunta desconhecida',
  'pergunta.decision-invalido': 'decision deve ser allow|deny',
  'pergunta.aprove-no-app': 'aprove no app do Claude',
  'pergunta.prazo-vencido': 'prazo vencido: aprove no app do Claude',
  'pergunta.answers-objeto': 'answers deve ser objeto',
  'pergunta.resposta-vazia': 'resposta vazia',
  // ---- lancador
  'lancador.pasta-nao-aceita': 'a pasta vem só do projeto conhecido; não aceito {campo}',
  'lancador.projeto-desconhecido': 'projeto desconhecido: abra uma sessão do Claude nele antes',
  'lancador.so-windows': 'o lançador só abre terminal no Windows',
  'lancador.aguarde': 'aguarde {s}s: no máximo 1 sessão a cada 5 s por projeto',
  'lancador.terminal-falhou': 'não consegui abrir o terminal: {detalhe}',
  'lancador.id-invalido': 'id de sessão inválido',
  'lancador.so-lancadas': 'só encerro sessões que o escritório lançou',
  'lancador.confirmacao-ausente': 'confirmação explícita ausente (confirmed: true)',
  'lancador.encerrar-so-windows': 'encerrar à força só funciona no Windows',
  'lancador.pid-guardado-invalido': 'PID guardado inválido',
  'lancador.encerrar-falhou': 'não consegui encerrar o processo: {detalhe}',
  'lancador.consulta-falhou': 'não consegui consultar o processo (tasklist {codigo})',
  'lancador.taskkill-falhou': 'taskkill saiu com {codigo}',
  'lancador.aspas': '{rotulo}: aspas duplas (") não são aceitas',
  'lancador.percent': '{rotulo}: o caractere % não é aceito',
  'lancador.controle': '{rotulo}: use uma linha só, sem caracteres de controle',
  'lancador.rotulo-texto': 'texto',
  'lancador.rotulo-nome': 'nome',
  'lancador.rotulo-prompt': 'prompt',
  'lancador.rotulo-caminho-claude': 'caminho do claude',
  'lancador.rotulo-modelo': 'modelo',
  'lancador.nome-obrigatorio': 'nome obrigatório',
  'lancador.nome-invalido': 'nome inválido: use até {max} letras, números, espaço, ponto, _ ou -, sem começar por hífen',
  'lancador.prompt-obrigatorio': 'prompt obrigatório',
  'lancador.prompt-longo': 'prompt acima de {max} caracteres',
  'lancador.prompt-uma-linha': 'o prompt deve ter uma linha só',
  'lancador.prompt-hifen': 'o prompt não pode começar por "-"',
  'lancador.escolha-invalida': '{rotulo} inválido: use {lista} ou deixe em branco (padrão do Claude)',
  'lancador.pasta-desconhecida': 'pasta do projeto desconhecida',
  'lancador.claude-ausente': 'claude não encontrado no PATH',
  'lancador.caminho-claude-invalido': '{detalhe} (ajuste o PATH ou ESCRITORIO_CLAUDE_BIN)',
  'lancador.pid-invalido': 'PID inválido',
  // ---- versao
  'versao.acao-desconhecida': 'ação desconhecida; use: {a} ou {b}',
  'versao.marketplace-so-canal': 'a ação "marketplace" só vale quando o plugin vem do marketplace (canal atual: {canal})',
  'versao.marketplace-invalido': 'marketplace desconhecido ou inválido',
  'versao.claude-ausente': 'claude não encontrado no PATH (ajuste o PATH)',
  'versao.dev-so-canal': 'a ação "dev" só vale quando o plugin vem de uma cópia de desenvolvimento (canal atual: {canal})',
  'versao.dev-exige-repo': 'a ação "dev" exige ESCRITORIO_REPO_DEV apontando para o repositório',
  'versao.em-andamento': 'já há uma atualização em andamento',
  'versao.desligada': 'Verificação desligada para este canal.',
  'versao.url-invalida': 'URL da fonte inválida',
  'versao.fonte-https': 'a fonte precisa usar HTTPS',
  'versao.fonte-http': 'a fonte respondeu HTTP {status}',
  'versao.fonte-grande': 'resposta grande demais',
  'versao.fonte-json': 'a fonte não devolveu um JSON válido',
  'versao.fonte-prazo': 'a fonte não respondeu a tempo',
  'versao.fonte-sem-conexao': 'sem conexão com a fonte',
  'versao.fonte-dev-nao-configurada': 'fonte dev não configurada (ESCRITORIO_REPO_DEV)',
  'versao.plugin-json-ilegivel': 'não consegui ler o plugin.json do repositório dev',
  'versao.versao-invalida': 'a fonte não traz uma versão válida',
  'versao.falha-verificar': 'falha ao verificar',
  'versao.nao-executou': 'não consegui executar: {detalhe}',
  'versao.comando-prazo': 'O comando passou do prazo e foi interrompido ({comando}).',
  'versao.comando-falhou': 'O comando falhou com código {codigo} ({comando}).',
  'versao.passo-reiniciar': 'Reinicie o servidor do escritório.',
  'versao.passo-reload': 'Rode /reload-plugins no Claude Code ou abra uma sessão nova.',
  // ---- kanban
  'kanban.aguardando-sessao': 'Aguardando uma sessão para descobrir o repositório.',
  'kanban.gh-desligado': 'GitHub desligado neste servidor (ESCRITORIO_GH_OFF).',
  'kanban.local-escolhido': 'Quadro local escolhido para este projeto.',
  'kanban.local-descartada-1': 'Quadro local escolhido para este projeto. 1 alteração pendente foi descartada.',
  'kanban.local-descartadas-n': 'Quadro local escolhido para este projeto. {n} alterações pendentes foram descartadas.',
  'kanban.sem-repo': 'A pasta da sessão não é um repositório git.',
  'kanban.sem-origin': 'Este repositório git não tem remote origin.',
  'kanban.origin-nao-github': 'O remote origin não é do GitHub.',
  'kanban.gh-desconectado': 'GitHub desconectado: instale o gh e rode gh auth login.',
  'kanban.sem-project': 'Este repositório não tem GitHub Project ligado.',
  'kanban.repo-nao-achado': 'Não encontrei o repositório no GitHub (ou o token não tem acesso a ele).',
  'kanban.escolher-project': 'Este repositório tem mais de um GitHub Project. Escolha qual usar.',
  'kanban.falta-escopo': 'Falta o escopo project no gh. Rode: gh auth refresh -s project',
  'kanban.token-recusado': 'O token do gh foi recusado. Rode gh auth login.',
  'kanban.offline': 'Sem conexão com o GitHub; mostrando o último estado salvo.',
  'kanban.offline-http': 'Sem conexão com o GitHub; mostrando o último estado salvo. (GitHub {status})',
  'kanban.somente-leitura': 'O token só tem read:project: o quadro fica somente leitura.',
  'kanban.project-nao-achado': 'Não encontrei o Project no GitHub (ou o token não tem acesso a ele).',
  'kanban.limite-uso': 'O GitHub pediu para esperar um pouco (limite de uso).',
  'kanban.acesso-negado': 'O GitHub negou o acesso (403).',
  'kanban.erro-github': 'Erro do GitHub: {detalhe}',
  'kanban.limite-quase': 'Limite de uso do GitHub quase esgotado; volta às {hora}.',
  'kanban.pr-mesclado': 'PR #{n} mesclado',
  'kanban.pr-mesclado-sem-n': 'PR mesclado',
  'kanban.k7-sessao-comecou': 'sessão começou',
  'kanban.k7-pr-aberto': 'PR #{n} aberto',
  'kanban.k7-sugestao-aceita': 'sugestão aceita: {motivo}',
  'kanban.k7-automatico': 'automático: {motivo}',
  'kanban.k7-branch': 'branch {branch}',
  'kanban.fila-enviada-1': '1 alteração feita offline foi enviada',
  'kanban.fila-enviada-n': '{n} alterações feitas offline foram enviadas',
  'kanban.fila-falha-1': '1 não pôde ser aplicada',
  'kanban.fila-falha-n': '{n} não puderam ser aplicadas',
  'kanban.fila-aviso': '{enviadas}.',
  'kanban.fila-aviso-falhas': '{enviadas}; {falhas}.',
  'kanban.gh-sem-resposta': 'O GitHub não respondeu.',
  'kanban.coluna-outros': 'Outros',
  'kanban.sem-titulo': '(sem título)',
  'kanban.gh-sem-resposta-coluna': 'O GitHub não respondeu; o card voltou para {coluna}.',
  'kanban.gh-sem-resposta-coluna-anterior': 'O GitHub não respondeu; o card voltou para a coluna anterior.',
  'kanban.gh-sem-resposta-papel': 'O GitHub não respondeu; o Papel voltou ao valor anterior.',
  'kanban.gh-sem-resposta-agente': 'O GitHub não respondeu; o Agente voltou ao valor anterior.',
  'kanban.gh-sem-resposta-posicao': 'O GitHub não respondeu; o card voltou à posição anterior.',
  'kanban.card-fora-quadro': 'O card não está mais neste quadro; atualize e tente de novo.',
  'kanban.sem-campo': 'O Project não tem esse campo.',
  'kanban.item-fora-project': 'O item não está mais no Project do GitHub.',
  'kanban.opcao-sumiu': 'O Project não tem mais essa opção; a alteração feita offline foi descartada.',
  'kanban.quadro-nao-pronto': 'O quadro não está pronto; tente de novo em instantes.',
  'kanban.repo-nao-achei': 'Não achei o repositório no GitHub.',
  'kanban.issue-nao-confirmada': 'O GitHub não confirmou a criação da issue.',
  'kanban.entrada-nao-confirmada': 'O GitHub não confirmou a entrada no Project.',
  'kanban.rascunho-nao-criado': 'O GitHub não criou o rascunho no Project.',
  'kanban.item-nao-lido': 'Não consegui ler o item criado.',
  'kanban.motivo-gh-sem-resposta': 'o GitHub não respondeu',
  'kanban.issue-parcial-project': 'A issue #{n} foi criada e entrou no Project, mas não consegui terminar de configurá-la ({motivo}). Ajuste a coluna ou o Papel no card; não crie de novo.',
  'kanban.issue-parcial-fora': 'A issue #{n} foi criada no GitHub, mas não entrou no Project ({motivo}). Adicione-a ao Project pelo github.com; não crie de novo.',
  'kanban.gh-sem-resposta-nada-criado': 'O GitHub não respondeu; nada foi criado.',
  'kanban.confirmar-criacao': 'É preciso confirmar a criação (confirm:true).',
  'kanban.titulo-obrigatorio': 'título obrigatório (até 200 caracteres)',
  'kanban.descricao-invalida': 'descrição inválida (até 2000 caracteres)',
  'kanban.quadro-nao-github': 'O quadro deste projeto não é do GitHub.',
  'kanban.quadro-nao-ligado': 'O quadro deste projeto não está ligado ao GitHub.',
  'kanban.sem-campo-status': 'O Project não tem o campo Status.',
  'kanban.sem-opcao-todo': 'O Project não tem uma opção do Status para To Do.',
  'kanban.papel-invalido': 'papel inválido',
  'kanban.sem-campo-papel': 'O Project não tem o campo Papel.',
  'kanban.papel-inexistente': 'papel inexistente neste Project',
  'kanban.number-invalido': 'number inválido',
  'kanban.card-nao-achei': 'Não achei o card #{n} neste Project.',
  'kanban.informe-key-number': 'informe key ou number',
  'kanban.card-nao-encontrado': 'card não encontrado',
  'kanban.coluna-invalida': 'coluna inválida',
  'kanban.sem-opcao-coluna': 'O Project não tem uma opção do Status para essa coluna.',
  'kanban.recusa-card': 'Card #{n}',
  'kanban.recusa-este-card': 'Este card',
  'kanban.recusa-1': '{ident} não pode ir para {coluna}: falta {a}. Use o card-log.',
  'kanban.recusa-2': '{ident} não pode ir para {coluna}: falta {a} e {b}. Use o card-log.',
  'kanban.agente-invalido': 'agente inválido',
  'kanban.sem-campo-agente': 'O Project não tem o campo Agente.',
  'kanban.field-invalido': 'field inválido',
  'kanban.fila-cheia': 'A fila offline está cheia ({max} alterações); espere a conexão voltar.',
  'kanban.ordem-mudou': 'A ordem mudou no GitHub; atualize e tente de novo.',
  'kanban.reordenar-outros': 'Não dá para reordenar um card de Outros.',
  'kanban.afterkey-nao-encontrado': 'afterKey não encontrado',
  'kanban.afterkey-proprio': 'afterKey não pode ser o próprio card',
  'kanban.afterkey-outra-coluna': 'afterKey está em outra coluna',
  'kanban.reordenar-offline': 'Sem conexão com o GitHub; não dá para reordenar agora.',
  'kanban.suggest-corpo': 'informe id e accept (booleano)',
  'kanban.sugestao-sumiu': 'Essa sugestão não existe mais.',
  'kanban.card-fora-quadro-curto': 'O card não está mais neste quadro.',
  'kanban.sessao-desvinculada': 'A sessão não está mais vinculada a esse card.',
  'kanban.card-ja-em': 'O card já está em {coluna}.',
  'kanban.card-ja-em-outra': 'O card já está em outra coluna.',
  'kanban.card-sincronizando': 'O card ainda está sincronizando; tente de novo.',
  'kanban.sem-issue': 'Este card não tem uma issue no GitHub.',
  'kanban.issue-nao-achada': 'Não encontrei a issue no GitHub (ou o token não tem acesso a ela).',
  'kanban.so-issues': 'Só issues podem ser editadas aqui; pull requests não.',
  'kanban.issue-conflito': 'Esta issue foi alterada no GitHub enquanto você editava.',
  'kanban.op-invalida': 'op inválida',
  'kanban.rascunho-nao-editavel': 'Rascunho do Project não tem descrição editável aqui; converta em issue no GitHub.',
  'kanban.nada-salvar': 'Nada para salvar: informe título e/ou descrição.',
  'kanban.titulo-invalido': 'O título precisa ter de 1 a {max} caracteres, em uma linha só.',
  'kanban.descricao-longa': 'A descrição pode ter até {max} caracteres.',
  'kanban.base-invalida': 'base inválida: informe o título/descrição de quando a edição começou.',
  'kanban.line-invalida': 'line inválida',
  'kanban.checked-invalido': 'checked inválido',
  'kanban.expectedline-invalida': 'expectedLine inválida',
  'kanban.gravar-falhou': 'Não consegui gravar no GitHub agora: {detalhe}',
  'kanban.historico-falhou': 'Não consegui ler o histórico do card no GitHub agora: {detalhe}',
  'kanban.escolha-invalida': 'escolha inválida',
  'kanban.cards-lista': 'cards deve ser lista',
  'kanban.quadro-e-github': 'o quadro deste projeto é do GitHub',
  'kanban.automove-booleano': 'autoMove deve ser booleano',
  'kanban.hidden-booleano': 'hidden deve ser booleano',
})

const tem = (o, k) => Object.prototype.hasOwnProperty.call(o, k)
const ehObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v)

// Mensagem pronta: { cod, params, texto }. cod é null só em texto bruto (bruto()).
export class Msg {
  constructor(cod, params, texto) {
    this.cod = cod ?? null
    this.params = params && Object.keys(params).length ? params : undefined
    this.texto = texto
  }
  toString() { return this.texto }
  // No JSON uma mensagem vai como { cod, params?, texto } (é assim que um parâmetro composto chega ao cliente).
  toJSON() {
    if (!this.cod) return { texto: this.texto }
    const o = { cod: this.cod }
    if (this.params) o.params = paramsJson(this.params)
    o.texto = this.texto
    return o
  }
}

const paramsJson = (p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v instanceof Msg ? (v.cod ? v.toJSON() : v.texto) : v]))

const subst = (t, p) => t.replace(/\{(\w+)\}/g, (m, k) => {
  const v = p && tem(p, k) ? p[k] : undefined
  return v === undefined || v === null ? m : v instanceof Msg ? v.texto : String(v)
})

// Só valores simples (texto, número, booleano) ou outra Msg; o resto vira texto. Ausente e null ficam de fora.
function limpar(params) {
  const p = {}
  if (ehObj(params)) for (const [k, v] of Object.entries(params)) { if (v === undefined || v === null) continue; p[k] = v instanceof Msg || typeof v === 'number' || typeof v === 'boolean' ? v : String(v) }
  return p
}

// Monta a mensagem de um código do catálogo. Código desconhecido é erro de programação (lança), nunca chega ao cliente.
export function msg(cod, params) {
  if (!tem(CATALOGO, cod)) throw new Error('código de mensagem desconhecido: ' + cod)
  const p = limpar(params)
  return new Msg(cod, p, subst(CATALOGO[cod], p))
}

// Texto sem código (só para o que não é mensagem do produto). Evite: prefira um código.
export const bruto = (texto) => new Msg(null, undefined, String(texto ?? ''))
// Texto que vem de fora (erro do GitHub, saída de comando): a frase é só o parâmetro.
export const detalhe = (texto) => msg('geral.detalhe', { detalhe: String(texto ?? '') })
// Mesmo corte de antes, mas sem perder o código quando cabe: acima de n vira texto de fora cortado.
export const cortar = (m, n) => (m instanceof Msg && m.texto.length <= n ? m : detalhe(String(m instanceof Msg ? m.texto : m ?? '').slice(0, n)))

// { [nome]: texto, [nome+'Code']: cod, [nome+'Params']: params } (Code e Params só quando a mensagem tem).
export function campos(nome, m) {
  if (!(m instanceof Msg)) return { [nome]: m }
  const o = { [nome]: m.texto }
  if (m.cod) { o[nome + 'Code'] = m.cod; if (m.params) o[nome + 'Params'] = paramsJson(m.params) }
  return o
}

const CAMPOS_TEXTO = ['error', 'message', 'notice', 'reason', 'erro']
// Cópia rasa do objeto com cada campo de texto que for Msg trocado por texto + Code + Params (a mesma posição, mesma ordem).
// `nulos`: um campo de texto null limpa também o código (<campo>Code: null). Qualquer outro valor passa como está.
// `proximosPassos` (lista de Msg) vira a lista de textos + `proximosPassosCodes`.
export function expandir(obj, { nulos = false } = {}) {
  if (!ehObj(obj)) return obj
  let mudou = false
  const out = {}
  for (const k of Object.keys(obj)) {
    const v = obj[k]
    if (CAMPOS_TEXTO.includes(k) && v instanceof Msg) { Object.assign(out, campos(k, v)); mudou = true }
    else if (nulos && CAMPOS_TEXTO.includes(k) && v === null) { out[k] = null; out[k + 'Code'] = null; mudou = true }
    else if (k === 'proximosPassos' && Array.isArray(v) && v.some((x) => x instanceof Msg)) { out[k] = v.map((x) => (x instanceof Msg ? x.texto : x)); out[k + 'Codes'] = v.map((x) => (x instanceof Msg ? x.cod : null)); mudou = true }
    else out[k] = v
  }
  return mudou ? out : obj
}

// Reconstrói uma mensagem gravada em disco (quadro offline). Mantém o texto gravado; o código só vale se ainda existir no catálogo
// (arquivo antigo, sem código, continua valendo como texto).
export function restaurar(texto, cod, params) {
  if (typeof texto !== 'string') return null
  if (typeof cod !== 'string' || !tem(CATALOGO, cod)) return bruto(texto)
  const p = {}
  if (ehObj(params)) {
    for (const [k, v] of Object.entries(params)) {
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') p[k] = v
      else if (ehObj(v) && typeof v.texto === 'string') p[k] = restaurar(v.texto, v.cod, v.params)
    }
  }
  return new Msg(cod, p, texto)
}
