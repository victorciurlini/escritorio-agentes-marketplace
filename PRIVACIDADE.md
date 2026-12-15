[English](PRIVACY.md) | [Português (Brasil)](PRIVACIDADE.md)

# Privacidade

O Escritório de Agentes roda na sua máquina. Este documento diz o que ele grava, o que guarda só na memória e o que sai do computador. Tudo foi conferido no código desta versão.

## O que é gravado em disco

A pasta é `~/.escritorio-agentes/` (ou a que a variável `ESCRITORIO_DIR` indicar). Nada daqui expira sozinho: **tudo fica até você apagar**. Fora do Windows, a pasta é criada com `0700` e o token e os arquivos de dados com `0600`.

| Arquivo | Conteúdo |
|---|---|
| `token` | O token de acesso ao servidor local (64 caracteres hexadecimais, gerado na primeira execução). Quem o tem comanda as suas sessões, então não o compartilhe. |
| `roles.json` | Qual sessão é o Gerente de Projeto de cada projeto (chave do projeto e id da sessão). |
| `profile-roles.json` | O papel que você fixou para cada perfil de agente. |
| `cwds.json` | Até 5 pastas de trabalho por projeto (as mais recentes), usadas para achar o repositório do Kanban depois que o servidor reinicia. |
| `projects.json` | O Project do GitHub vinculado a cada projeto (dono, tipo, número, repositório) ou a escolha de usar só o quadro local, e a preferência de mover cards sozinho. |
| `boards/<chave>.json` | O cache do Kanban de cada projeto. Guarda o vínculo com o Project e os ids dos campos; as colunas e opções; os cards (título, coluna, status, papel, agente, LT, Dev, QA, responsáveis, tipo, número, endereço, repositório, estado, etiquetas e PRs ligados); os cards locais, com a descrição (até 2000 caracteres); a ligação entre sessão e card; os cards ocultos; os PRs já vistos como mesclados; a fila de escritas pendentes (mover, papel, agente); e o estado offline. |
| `backups/` | Só existe se você roda `tools/sync-plugin.mjs` (sincronização de desenvolvimento): uma cópia da pasta anterior do plugin, em `backups/plugin-<data>/`. Usuários do plugin instalado não têm essa pasta. |

O servidor não grava prompts, eventos, perguntas nem instruções em disco.

## O que fica só na memória do servidor

- Os últimos 5 prompts de cada sessão, cortados em 8000 caracteres, e os prompts dos sub-agentes, cortados em 16000.
- Os eventos recentes (ferramentas, sessões, agentes), no máximo 500 por projeto, e até 60 agentes por sessão.
- A conversa do agente (a narração entre as ferramentas e a resposta final de cada turno), cortada em 2000 caracteres, no máximo 150 mensagens por projeto, à parte dos eventos. O plugin a lê da transcrição local da sessão, sem chamar o modelo, e o texto só vai ao servidor local; nunca vai a log nem a disco.
- As perguntas, as permissões e as instruções pendentes. Cada pergunta expira em até 24 horas.

Isso se perde quando o servidor para, inclusive quando ele sai sozinho por ociosidade (por padrão, depois de 60 minutos sem sessões ao vivo nem navegadores abertos; a variável `ESCRITORIO_IDLE_EXIT_MIN` muda esse prazo).

## Lançadores no plugin

O comando `/escritorio` grava um atalho HTML em `offices/` dentro da pasta do plugin instalado. O atalho ao vivo (`live-<projeto>.html`) leva o token no endereço, depois do `#`. Cerca de 60 segundos depois de abrir o navegador, o plugin reescreve esse mesmo arquivo sem o token, e a cada sessão nova ele limpa os atalhos antigos que sobraram. O atalho do modo Demo (`<projeto>.html`) nunca leva token.

## No navegador

- `sessionStorage` da aba: guarda o token enquanto a aba está aberta, com a chave `esc-token`. Fechar a aba apaga. A página também remove o `#token=` do endereço assim que o lê.
- `localStorage`: guarda o layout dos móveis do escritório (chave `escritorio-agentes.layout.v1`, uma por projeto). Não tem token nem conteúdo de sessão.

## O que sai da máquina

O servidor só aceita conexões de `127.0.0.1`. Ele faz duas chamadas de saída, ambas por HTTPS:

1. **`api.github.com` (GraphQL), para o Kanban.** O servidor usa a credencial do `gh` (`gh auth token`) ou a variável `ESCRITORIO_GH_TOKEN`, e a envia só no cabeçalho `Authorization` para o GitHub. A sincronização periódica só roda enquanto há um escritório aberto (a cada 30 segundos) ou uma sessão ao vivo (a cada 2 minutos); sem nenhum dos dois, ela pausa. Ela precisa de uma credencial e de um repositório com `origin` no GitHub (ou de um Project que você escolheu). A descoberta lê o remote `origin` com `git` na sua máquina e pergunta ao GitHub quais Projects o repositório tem. Depois de vinculado, o servidor lê o Project (campos, cards, comentários e a descrição das issues) e grava no GitHub o que você faz no quadro: mover card, trocar papel e agente, criar e editar issues e reordenar. O servidor envia ao GitHub: dono, repositório, número do Project, ids de cards e campos, título e descrição de issues que você cria ou edita, e o valor dos campos alterados. Sem credencial, ou com `ESCRITORIO_GH_OFF=1`, nada disso acontece e o quadro fica local.
2. **`raw.githubusercontent.com`, na checagem de versão.** O servidor baixa o `plugin.json` do repositório de distribuição para comparar versões. O escritório ao vivo dispara a checagem ao abrir a página, e de novo quando você clica em verificar. O resultado tem cache de 1 hora. Isso revela o seu endereço IP ao GitHub. Para desligar, defina `ESCRITORIO_FONTE_VERSAO=nenhuma`. Na instalação a partir de um clone (canal dev), a versão vem de uma pasta local, sem rede.

Não há CDN: o Three.js vai embutido na página. Não há telemetria nem analytics, e nada é enviado a servidores do projeto. Os prompts e as respostas das sessões passam apenas pelo Claude Code que você já usa.

## Como apagar tudo

1. Pare o servidor (ou espere ele sair por ociosidade).
2. Apague a pasta `~/.escritorio-agentes/`. Isso remove o token, os papéis, as pastas lembradas, os vínculos, os quadros em cache e os backups. Um token novo é gerado na próxima execução.
3. Se quiser, apague os atalhos `offices/` da pasta do plugin e o `localStorage` do navegador (layout dos móveis) para `127.0.0.1:37821`.
4. Para desinstalar o plugin: `claude plugin uninstall escritorio-agentes@escritorio-agentes`.
