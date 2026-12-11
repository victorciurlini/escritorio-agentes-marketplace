export type OfficeProject = { name: string; key: string; root: string }
// V1-61 (#270): o que o painel de pergunta/decisão do terminal mostra, por id de painel.
export type PainelAsk = { titulo: string; pergunta: string; contexto?: string; opcoes: { rotulo: string; descricao?: string; recomendada?: boolean }[]; resposta?: string }

declare module 'claude-code' {
  interface PluginState {
    'escritorio-agentes': { project: OfficeProject | null; askPanels: Record<string, PainelAsk> }
  }
}
