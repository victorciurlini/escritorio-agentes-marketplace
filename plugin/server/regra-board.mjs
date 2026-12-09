// Regra do board (#217): nenhum card em In Progress, Review ou Done sem `LT responsável` e `Dev`.
// Espelho da `avaliarRegra` de tools/card-log.mjs (tools/ não vai no pacote do plugin); o teste de paridade
// em server/test-github-sync.mjs compara as duas. Funções puras, sem rede.

export const COLUNAS_COM_REGRA = { in_progress: 'In Progress', review: 'Review', done: 'Done' }
export const NAO_REGISTRADO = 'não registrado (anterior ao card-log)' // conta como preenchido (legado)
const CAMPO_LT = 'LT responsável'
const CAMPO_DEV = 'Dev'

// Devolve a lista do que falta (nomes dos campos do Project). `coluna` pode ser o slug (in_progress) ou o nome (In Progress).
// Fora das três colunas auditadas: nada falta. Exceções: issue `not planned` (nada); rótulo `epico` ou `sem-dev` (só o LT).
export function avaliarRegraBoard({ coluna, lt, dev, rotulos = [], motivoFechamento } = {}) {
  const c = String(coluna || '').toLowerCase().replace(/[\s-]+/g, '_')
  if (!Object.hasOwn(COLUNAS_COM_REGRA, c)) return []
  const motivo = String(motivoFechamento || '').toUpperCase().replace(/[\s-]+/g, '_')
  if (motivo === 'NOT_PLANNED') return []
  const nomes = (rotulos || []).map((r) => String(typeof r === 'string' ? r : (r && r.name) || '').toLowerCase())
  const soLt = nomes.includes('epico') || nomes.includes('sem-dev')
  const faltas = []
  if (!String(lt || '').trim()) faltas.push(CAMPO_LT)
  if (!soLt && !String(dev || '').trim()) faltas.push(CAMPO_DEV)
  return faltas
}

// A regra só vale quando o Project tem os campos `LT responsável` e `Dev` (fields.ltId/devId) e o card é do GitHub.
export const projetoTemCamposDaRegra = (fields) => !!(fields && fields.ltId && fields.devId)

// Para um card e uma coluna de destino: lista do que falta (vazia = pode). Sem os campos no Project: sempre pode.
export function faltasParaMover(fields, card, toColumn) {
  if (!projetoTemCamposDaRegra(fields) || !card) return []
  return avaliarRegraBoard({ coluna: toColumn, lt: card.lt, dev: card.dev, rotulos: card.labels, motivoFechamento: card.stateReason })
}

// Mensagem em português para o usuário (a UI a mostra no toast e devolve o card).
export function mensagemRecusa(card, toColumn, faltas) {
  const nome = COLUNAS_COM_REGRA[String(toColumn).toLowerCase()] || String(toColumn)
  const ident = card && card.number != null ? `Card #${card.number}` : 'Este card'
  return `${ident} não pode ir para ${nome}: falta ${faltas.join(' e ')}. Use o card-log.`
}
