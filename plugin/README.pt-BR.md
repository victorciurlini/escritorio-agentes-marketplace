[English](README.md) | [Português (Brasil)](README.pt-BR.md)

# Escritório de Agentes (plugin do Claude Code)

Adiciona ao Claude Code um botão **🏢 Abrir escritório** (na faixa acima do campo de mensagem) e o comando **/escritorio**. Os dois abrem, no navegador padrão, o Escritório de Agentes 3D do **projeto da sessão atual**, ligado às sessões reais do Claude Code.

Requer o Claude Code 2.1.275 ou mais novo e o Node.js 18 ou mais novo no PATH (https://nodejs.org/). Sem Node, ou com a porta 37821 ocupada por outro programa, o `/escritorio` mostra a mensagem explicando (com a porta ocupada, ela diz como trocá-la). Instalação, atualização, solução de problemas e desinstalação estão no README da raiz do repositório.

- Um escritório por projeto: o projeto é a raiz git da sessão (ou a pasta atual sem git). Cada projeto recebe uma chave própria, e o layout dos móveis fica salvo separado por projeto.
- O plugin liga cada sessão a um servidor local (porta 37821 por padrão; para outra, escreva o número em `~/.escritorio-agentes/porta` ou defina `ESCRITORIO_PORT`): envia os eventos (ferramentas, prompts, sub-agentes, modelo), publica as perguntas e as permissões no escritório e entrega ao Claude as instruções digitadas no navegador.
- Se o servidor não sobe, o escritório abre em modo **Demo** (simulação local, sem sessões reais).

## Comandos

| Comando | O que faz |
|---|---|
| `/escritorio` (ou `/office`) | Abre o escritório e torna a sessão o Gerente de Projeto (GP). |
| `/escritorio lt` (ou `tl`) | Abre sem promover; a sessão volta a LT e o projeto guarda a preferência. |
| `/escritorio gp` (ou `pm`) | Promove de novo e apaga a preferência. |
| `/escritorio po` | Abre o escritório e marca a sessão como PO (Product Owner), sem mexer na preferência do `lt`. |
| `/escritorio link` | Só mostra um endereço de uso único (10 min) para abrir à mão, sem abrir o navegador nem promover a GP. |
| `/escritorio nome <nome>` (ou `/office name <name>`) | Dá nome a esta sessão no escritório (até 60 caracteres): o personagem mostra o nome no lugar de "Líder xxxx". Sem nome, mostra o atual; `--limpar` tira. Não abre o escritório nem promove a GP, e o nome sobrevive ao reinício do servidor. Uma sessão aberta com nome em **Nova sessão** já nasce com ele. |
| `/card <N>` | Vincula a sessão ao card N do Kanban (`/card 0`, `/card none` ou `/card unlink` desvincula). |

`pm` (Project Manager) e `tl` (Tech Lead) são as siglas em inglês de `gp` e `lt`; as duas grafias funcionam. O `/office` faz o mesmo que o `/escritorio`. Se você já tem um comando `/office`, o seu prevalece e só o `/escritorio` é registrado.

## Idioma

Tudo o que o plugin mostra a você (avisos e notificações, o cartão de pergunta, as mensagens de permissão, o botão, o painel do terminal, as descrições e respostas dos comandos e as mensagens de erro enviadas ao escritório) sai em português ou em inglês. O plugin escolhe o idioma uma vez por sessão, nesta ordem:

1. A variável de ambiente `ESCRITORIO_LANG` (`pt` ou `en`; qualquer etiqueta de idioma vale, e tudo o que não for português vira inglês).
2. O arquivo `~/.escritorio-agentes/idioma`, com `pt` ou `en` como único conteúdo. Vale para as sessões abertas depois de você escrever.
3. O idioma do sistema (a configuração regional; no Linux e no macOS, `LC_ALL`, depois `LC_MESSAGES`, depois `LANG`).

`pt`, `pt-BR` e `pt_PT.UTF-8` são português. Qualquer outro idioma, ou nenhum legível, é inglês. Um valor que não parece uma etiqueta de idioma (um caminho, por exemplo) é ignorado e vale a fonte seguinte. O que o plugin diz ao próprio Claude (descrições das ferramentas, o manual do Gerente de Projeto e as respostas devolvidas aos agentes) segue o mesmo idioma; em inglês, também manda o Claude escrever para você no idioma que você usa. Os perfis `office-*` são escritos em inglês em qualquer configuração e respondem no idioma em que você escreve.

## Sem navegador (WSL, Linux sem desktop)

Se o plugin não consegue abrir o navegador, o `/escritorio` mostra um endereço `http://127.0.0.1:<porta>/abrir/...` na resposta (a porta é a sua; sem configuração, 37821) (vale uma vez, por 10 min). Copie e abra no navegador. Se expirar, rode `/escritorio link` para gerar outro (ele não abre nada, só mostra o endereço). No WSL, instalar o `wslu` (que traz o `wslview`) é opcional e faz o navegador do Windows abrir sozinho.

## Quem abre o escritório vira o Gerente de Projeto

Ao rodar `/escritorio` (ou clicar em "Abrir escritório"), a sessão passa a ser o **Gerente de Projeto** do projeto: ela vai para a mesa do Gerente, com o selo GP, e recebe o manual do papel (orquestrar sem implementar; abrir um LT por card, no máximo 2 em paralelo; levar as decisões ao usuário). Se outra sessão já for o GP, o plugin pergunta antes de trocar; sem resposta em 90 segundos, nada muda.

- `/escritorio lt` desliga a promoção e guarda a preferência do projeto (o comando e o botão deixam de promover).
- `/escritorio gp` promove de novo e apaga a preferência.
- O botão **Voltar a LT** do painel do escritório também desliga o papel; o manual some do prompt.
- **PO (Product Owner):** o GP abre o PO como sub-sessão, com o título "PO: ..." e uma linha só com `[escritorio:papel=po]` no brief (em qualquer posição). O plugin lê a linha no primeiro prompt da sessão e a marca como PO no escritório (selo, cor, crachá e mesa de Produto próprios). `/escritorio po` faz o mesmo numa sessão já aberta, e o painel tem "Marcar como PO" / "Voltar a LT". Uma sessão PO que roda `/escritorio` ou clica em "Abrir escritório" não vira GP; para isso, `/escritorio gp`.
- O app não deixa o plugin renomear o chat; o escritório mostra o papel "Gerente de Projeto" na mesa do GP.

## Ferramentas do plugin

Entram pelo hook `tool.list` (entrada `mcp: false`, nome simples), não por `$.tool.register` (#255). Se não aparecerem, o plugin registra no log de debug e avisa o escritório (evento `plugin.aviso`).
As duas ferramentas entram no pool de todos os agentes, sub-agentes em segundo plano incluídos.

### `PerguntarAoUsuario`

Parâmetros: `pergunta`, `opcoes`, `header`, `prazoSegundos`. Qualquer agente pode chamá-la para perguntar ao usuário e esperar: a pergunta aparece na sala de vidro (no personagem de quem perguntou) e no chat; vale a primeira resposta. Prazo padrão de 10 minutos (máximo de 20); vencido, devolve "sem resposta". Com o escritório fechado, o aviso sai por toast e notificação do Claude, e o diálogo do chat responde.

### `PedirDecisao`

Parâmetros: `pergunta`, `opcoes` (de 2 a 4, com descrição), `recomendada`, `contexto`, `prazoSegundos`. É a forma de o Gerente de Projeto e dos LTs pedirem uma decisão: aparece na sala de vidro e no chat, e vale a primeira resposta (prazo padrão de 15 minutos). No terminal, a pergunta e a decisão aparecem num painel do plugin (botões e campo de texto livre) que fecha sozinho quando o escritório responde, desde que o terminal tenha 144 colunas ou mais; mais estreito, no Desktop e nas demais superfícies segue o seletor nativo (que não fecha sozinho, limitação do host).

### "Esperando o usuário"

A caixa de "próximo passo" do Claude Desktop (`wrap_up` com `ask`) e um fim de turno terminado em pergunta publicam um pedido de espera no escritório. Responder lá envia o texto como mensagem à sessão, e responder no chat também fecha o pedido.

## Permissão: o cartão fica até a decisão real

O escritório tem 120 s para decidir uma permissão em paralelo com o diálogo do app. O `next(e)` do hook `PermissionRequest` volta na hora e vazio (só roda os hooks de settings), e isso não é decisão: o cartão fica aberto até um sinal real (decisão do escritório, a chamada casada assentar no `tool.call`/`tool.run`, fim de turno ou `next.signal`). Vencidos os 120 s, o hook devolve vazio, o diálogo do app segue e o cartão vira "Aprove no app do Claude" até o sinal real. `ESCRITORIO_PERM_WAIT_MS` (50 a 600000, padrão 120000) encurta a espera, para teste.

## Cache aquecido enquanto há sub-agente rodando

Quando a sessão principal espera sub-agentes, o cache do prompt dela pode expirar (TTL de 1 h no app). O plugin evita isso sem depender do modelo: se há sub-agente vivo (`$.agent.list()` com `taskStatus` `running` ou `pending`) e a sessão principal ficou `ESCRITORIO_KEEPALIVE_MIN` minutos sem request, ele chama `$.model.fork` (sem `effort`, sem ferramentas, sem entrar na conversa; nenhum `prompt.submit`). O fork lê o cache e o renova. O feed do escritório mostra "♻️ Cache renovado (N mil tokens lidos do cache)"; ao servidor vai só um evento com contagens, nunca o texto do fork. Em Demo (sem servidor) nada acontece. Se o app não oferecer `model.fork`, o recurso fica desligado e o feed avisa uma vez.

| Variável | Padrão | Efeito |
| --- | --- | --- |
| `ESCRITORIO_KEEPALIVE_MIN` | `50` | minutos sem request da sessão principal até renovar; aceita fração (`0.05` para teste); `0` desliga |
| `ESCRITORIO_KEEPALIVE_MAX` | `6` | renovações seguidas sem request real da sessão principal (cerca de 5 h); o contador zera a cada request real |

**Custo:** cada renovação é uma leitura do cache (cerca de 10% do preço de entrada da conversa inteira) mais uma saída mínima, e repete até o `MAX`. É bem menos que reescrever o cache depois de expirar (cerca de 2× o preço de entrada), mas não é de graça: com uma conversa grande, 6 renovações somam o custo de várias leituras. Em sessão com TTL de 5 min (chave de API) o padrão de 50 min não alcança a tempo, então nada é renovado e nada é gasto. As variáveis são lidas no início da sessão.

## Raciocínio no feed

A Atividade ao vivo mostra o raciocínio do modelo ("💭 Raciocínio", recolhido) quando o modelo o entrega com texto; muitas vezes ele vem vazio e então não aparece. O plugin lê só a transcrição local, no fim do turno, sem chamar o modelo.

## Permissões

O cartão de permissão do escritório tem **Permitir** e **Negar**; vale a primeira decisão, a do escritório ou a do chat. Nos modos auto, bypass e dontAsk o próprio Claude Code decide, então não há cartão.

## Abrir sessões: só pelo app do Claude

O app do Claude só aceita `mcp__ccd_session__start_session` num turno que **começou com o usuário digitando no próprio app**. O texto digitado no escritório (instruções da sala de vidro) entra na sessão pelo plugin, e o app recusa. Mensagens de outras sessões e eventos automáticos também são recusados. O Remote Control só muda a mensagem de recusa e, quando está ligado, também bloqueia o cartão de proposta (a sessão "propõe" em vez de abrir, e o app não mostra o cartão).

O plugin reconhece a recusa e o escritório mostra um aviso no feed do líder, um toast e uma dica permanente sob o campo de instrução.

**O que fazer:**

- Digite o pedido de abrir sessão **no app do Claude**, não no escritório.
- Opcional: desligue "Conectar novas sessões ao Remote Control" para o líder poder mostrar o cartão de proposta.

Nada disso contorna a proteção do app: é uma regra dele, e o plugin só avisa.

### Perguntas pelo escritório; abrir sessões, no app (um clique)

Perguntas, dúvidas e decisões seguem pelo escritório. **Abrir sessão** tem notificação própria: o cartão "🚪 Nova sessão: aprove no app" não tem campo de resposta nem Permitir/Negar, e traz o botão **Abrir no app do Claude**, que abre a conversa da sessão que pediu. Fora do app desktop não há link, e o cartão mostra só "Aprove no app do Claude". Quando o líder **propõe** a sessão em cartão, o escritório avisa: "Há um cartão de nova sessão esperando seu clique no app do Claude". Além do `start_session`, só o `ExitPlanMode` continua só no app, com o mesmo aviso e o mesmo botão. As demais `mcp__ccd_*` (como `update_plan` e `wrap_up`) têm Permitir/Negar no escritório.

## Atualizar pelo escritório

No escritório ao vivo, ao lado do selo `v<versão>`, aparece "nova: X" e o botão **Atualizar** quando há uma versão mais nova do plugin (o botão ↻ verifica de novo). O clique abre uma confirmação com o que vai rodar; nada é executado sem ela. Depois de atualizar, reinicie o servidor do escritório e rode `/reload-plugins` (ou abra uma sessão nova).

## Perfis de agentes

O plugin traz 6 perfis em `agents/`, que viram os tipos `escritorio-agentes:office-*`:

| Perfil | Papel | Modelo | Ferramentas |
|---|---|---|---|
| `office-pesquisador` | research | Haiku | Read, Grep, Glob, WebFetch, WebSearch (sem Edit/Write) |
| `office-arquiteto` | techlead | Opus | Read, Grep, Glob, WebFetch (sem Edit/Write) |
| `office-dev-front` | frontend | Sonnet | Read, Grep, Glob, Edit, Write, Bash |
| `office-dev-back` | backend | Sonnet | Read, Grep, Glob, Edit, Write, Bash |
| `office-qa` | qa | Sonnet | Read, Grep, Glob, Bash (sem Edit/Write) |
| `office-devops` | devops | Sonnet | Read, Grep, Glob, Edit, Write, Bash |

Ao começar a sessão, o plugin também lista os perfis disponíveis (`.claude/agents/` do projeto, `~/.claude/agents/` e `agents/` do plugin) e os envia ao escritório (botão **🎭 Elenco**, só ao vivo).
