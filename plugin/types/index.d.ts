export type OfficeProject = { name: string; key: string; root: string }

declare module 'claude-code' {
  interface PluginState {
    'escritorio-agentes': { project: OfficeProject | null }
  }
}
