[English](README.md) | [Português (Brasil)](README.pt-BR.md)

# Escritório de Agentes (plugin do Claude Code)

![Escritório de Agentes: veja o que as suas sessões e sub-agentes do Claude Code estão fazendo, num escritório 3D](imagens/01-hero-pt.png)

Um escritório 3D no navegador que mostra, em tempo real, o que as suas sessões e sub-agentes do Claude Code estão fazendo. Por ele você também responde perguntas, aprova permissões e manda instruções às sessões.

A interface sai em português e inglês. A aba segue o idioma do navegador, e o seletor **PT | EN**, no alto à direita, troca. O plugin tem a própria configuração: veja [Idioma](plugin/README.pt-BR.md#idioma).

> Projeto independente. Não é afiliado, patrocinado nem aprovado pela Anthropic. "Claude" e "Claude Code" são marcas da Anthropic.

Este repositório é só de distribuição: contém o pacote estável do plugin, sem o histórico de desenvolvimento. A documentação principal está em inglês; esta é a versão em português do Brasil, com o mesmo conteúdo.

## Requisitos

| Item | Detalhe |
|---|---|
| Sistema | **Windows é o sistema suportado.** macOS e Linux são experimentais. O lançador de sessões ("Nova sessão" e encerramento) existe só no Windows. |
| Claude Code | versão 2.1.275 ou mais nova, com suporte a plugins. |
| Node.js | Node.js 18 ou mais novo, no PATH (https://nodejs.org/). O servidor local roda com ele. |
| Navegador | qualquer navegador atual. |
| Internet | não é preciso para o escritório: o Three.js vem embutido na página. A internet só é usada pelo Kanban opcional (GitHub) e pela checagem de versão nova (veja [PRIVACIDADE.md](PRIVACIDADE.md)). |

## Instalação

```bash
claude plugin marketplace add victorciurlini/escritorio-agentes-marketplace
claude plugin install escritorio-agentes@escritorio-agentes
```

Para fixar uma versão, use a tag: `claude plugin marketplace add victorciurlini/escritorio-agentes-marketplace#v1.2.0`.

Depois de instalar, abra uma sessão nova do Claude Code (ou rode `/reload-plugins`).

## Atualização

**Pelo escritório.** No escritório ao vivo, o selo `v<versão>` mostra a versão em uso. Quando há uma versão mais nova, aparece "nova: X" e o botão **Atualizar**. O botão ↻ verifica de novo. O clique em Atualizar abre uma confirmação que mostra os comandos; nada roda antes de você confirmar.

![Selo da versão em uso, aviso de versão nova e botão Atualizar no topo do escritório](imagens/07-atualizacao-pt.png)

**Por comandos.**

```bash
claude plugin marketplace update escritorio-agentes
claude plugin update escritorio-agentes@escritorio-agentes
```

**Depois de atualizar** (pelo botão ou pelos comandos): reinicie o servidor do escritório (veja [Encerrar o servidor](#encerrar-o-servidor)) e rode `/reload-plugins` no Claude Code, ou abra uma sessão nova. Sem reiniciar, o servidor antigo continua no ar.

## Primeiro uso

1. Numa sessão do Claude Code, rode `/escritorio` ou clique em **🏢 Abrir escritório** (na faixa acima do campo de mensagem).
2. O plugin sobe o servidor local (porta 37821) e abre o escritório do **projeto da sessão** no navegador. O projeto é a raiz git da pasta (ou a pasta atual, sem git). Cada projeto tem o seu escritório e o seu layout de móveis.

O chip no topo do escritório mostra o modo:

- **Ao vivo** (verde): conectado ao servidor; as suas sessões aparecem como personagens.
- **Reconectando…**: sem conexão com o servidor; ele tenta de novo.
- **Demo**: simulação local, nada vem de sessões reais. É o que abre quando o servidor não consegue subir. Veja [Solução de problemas](#solução-de-problemas).
- **Sem acesso**, **Sem token**, **Sem projeto** e **Offline**: o escritório ao vivo não conseguiu falar com o servidor. Abra de novo pelo `/escritorio` ou pelo botão 🏢.

## Uso

![Sessões e sub-agentes como personagens, com crachás de Gerente (GP) e líder (LT) e linhas tracejadas do líder até os sub-agentes](imagens/02-personagens-pt.png)

*Cada sessão é um personagem com crachá de função e de modelo. As linhas tracejadas ligam o líder aos seus sub-agentes.*

### Gerente de Projeto

`/escritorio` abre o escritório e torna a sessão o **Gerente de Projeto (GP)** do projeto: ela vai para a mesa do Gerente, com o selo GP, e recebe um manual do papel (orquestrar sem implementar, levar as decisões ao usuário). Se outra sessão já for o GP, o plugin pergunta antes de trocar ("Sim, assumir" ou "Não, ficar como LT"); sem resposta em 90 segundos, nada muda.

![Painel de um agente: estado, modelo, líder, card, consumo de contexto, atividade ao vivo e campo para enviar instruções](imagens/05-painel-agente-pt.png)

*Clique num personagem para abrir o painel dele: contexto usado, atividade ao vivo e o campo de instruções.*

- `/escritorio lt`: abre o escritório sem promover, volta a sessão a LT e guarda a preferência do projeto (o comando e o botão deixam de promover).
- `/escritorio gp`: promove de novo e apaga a preferência.
- `pm` e `tl` valem como as grafias em inglês de `gp` e `lt`, e o `/office` faz o mesmo que o `/escritorio`.
- No painel do agente, o botão **Voltar a LT** desliga o papel e **Tornar Gerente** o liga.

### Perguntas, permissões e decisões pelo escritório

![Sala de vidro: cartões de pergunta, de permissão com Permitir e Negar e de decisão com opção recomendada](imagens/03-sala-de-vidro-pt.png)

*Os três tipos de pedido que esperam por você: pergunta, permissão e decisão.*

Tudo o que espera por você aparece no escritório (na "sala de vidro", no personagem de quem pediu) e no chat. **Vale a primeira resposta:** se você responde no chat, a pergunta fecha no escritório, e o contrário também.

- **Permissões:** o cartão tem os botões **Permitir** e **Negar**.
- **Perguntas** (`AskUserQuestion`) e as ferramentas do plugin `PerguntarAoUsuario` (qualquer agente, inclusive sub-agentes em segundo plano, pergunta e espera; prazo padrão de 10 minutos) e `PedirDecisao` (2 a 4 opções com descrição e uma recomendada; prazo padrão de 15 minutos). Vencido o prazo, a ferramenta devolve "sem resposta".
- **"Esperando o usuário":** quando a caixa de "próximo passo" do Claude Desktop ou um fim de turno com pergunta deixa a sessão parada, o pedido também aparece no escritório. Responder lá envia o texto como mensagem à sessão.
- A aba **🙋 Decisões** lista os pedidos pendentes.
- **Modos auto, bypass e dontAsk não geram cartão de permissão.** É o esperado: nesses modos o próprio Claude Code já decide.

### Ferramentas que só o app do Claude aprova

`start_session` (abrir uma sessão nova) e `ExitPlanMode` só aceitam aprovação na tela do app do Claude. No escritório aparece o cartão **🚪 Nova sessão: aprove no app**, sem Permitir/Negar, com o botão **Abrir no app do Claude** (no app desktop). As demais ferramentas `mcp__ccd_*` (como `update_plan` e `wrap_up`) têm Permitir/Negar no escritório.

Abrir sessão só funciona quando o pedido é **digitado no próprio app do Claude**. O texto digitado no escritório entra na sessão como mensagem do plugin, e o app recusa abrir sessão nesse caso; o escritório mostra um aviso. Isso é uma regra do app, e o plugin não a contorna.

### Lançador de sessões (só no Windows)

**➕ Nova sessão** abre uma janela de terminal com o Claude na pasta de um projeto, com um prompt inicial. Cada sessão só abre por um clique seu em "Abrir sessão". O escritório também encerra as sessões que ele abriu: **⏹ Encerrar sessão** (pede o `/exit`) e, se ela não sair em 20 segundos, **Forçar encerramento**, que pede confirmação. O servidor remove `ANTHROPIC_API_KEY` e `ANTHROPIC_AUTH_TOKEN` do ambiente dessas sessões, então elas usam o seu login, não uma chave de API. Em macOS e Linux esses botões ficam escondidos.

![Diálogo Nova sessão com projeto, nome, prompt inicial, modelo e effort](imagens/06-nova-sessao-pt.png)

### Kanban opcional (GitHub Project)

![Quadro Kanban do GitHub Project com cards em colunas](imagens/04-kanban-pt.png)

*O quadro mostra os cards do GitHub Project nas colunas do Project (dados fictícios).*

O escritório mostra o GitHub Project do repositório como quadro Kanban. Sem credencial do GitHub, o quadro fica local. Para ligar:

```bash
gh auth login
gh auth refresh -s project
```

Para limitar o acesso, crie um token dedicado (PAT clássico) e passe-o na variável `ESCRITORIO_GH_TOKEN`; sem ela, o servidor usa o token do `gh`, que pode ter escopos bem mais amplos. O servidor só chama `api.github.com/graphql`.

- `read:project`: o quadro fica somente leitura.
- `project`: permite mover cards e gravar papel e agente.
- Criar e editar issues pelo quadro exige também `public_repo` (repositório público) ou `repo` (privado).
- Repositório privado exige `repo` até para ler as issues.

`/card 15` vincula a sessão ao card #15 do quadro; `/card 0` (ou `/card none`) desvincula.

### Perfis de agentes

O plugin traz 6 perfis, que viram os tipos `escritorio-agentes:office-*`. O botão **🎭 Elenco** mostra os perfis disponíveis no projeto.

| Perfil | Papel | Modelo | Ferramentas |
|---|---|---|---|
| `office-pesquisador` | pesquisa | Haiku | só leitura e web |
| `office-arquiteto` | tech lead | Opus | só leitura e web |
| `office-dev-front` | front-end | Sonnet | leitura, edição e Bash |
| `office-dev-back` | back-end | Sonnet | leitura, edição e Bash |
| `office-qa` | QA | Sonnet | leitura e Bash (sem edição) |
| `office-devops` | DevOps | Sonnet | leitura, edição e Bash |

Referência completa das ferramentas e dos comandos: [plugin/README.pt-BR.md](plugin/README.pt-BR.md).

## Segurança e privacidade

- [SECURITY.pt-BR.md](SECURITY.pt-BR.md): como relatar uma vulnerabilidade. Use o *private vulnerability reporting* do GitHub neste repositório (aba **Security**, **Report a vulnerability**), nunca uma issue pública.
- [PRIVACIDADE.md](PRIVACIDADE.md): o que é gravado, o que fica só na memória e o que sai da máquina.

Em resumo: o servidor só aceita conexões de `127.0.0.1` e exige um token; não há telemetria; nada é enviado a servidores do projeto.

## Solução de problemas

### Encerrar o servidor

Vários problemas se resolvem reiniciando o servidor. Ele sobe de novo no próximo `/escritorio`. Ele também sai sozinho depois de 60 minutos sem sessões ao vivo nem navegadores abertos.

PowerShell (Windows):

```powershell
$porta = if ($env:ESCRITORIO_PORT) { $env:ESCRITORIO_PORT } elseif (Test-Path "$HOME\.escritorio-agentes\porta") { (Get-Content "$HOME\.escritorio-agentes\porta").Trim() } else { 37821 }
$t = (Get-Content "$HOME\.escritorio-agentes\token").Trim()
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$porta/api/shutdown" -Headers @{ Authorization = "Bearer $t" }
```

sh (macOS, Linux):

```sh
PORTA=${ESCRITORIO_PORT:-$(cat ~/.escritorio-agentes/porta 2>/dev/null || echo 37821)}
curl -X POST -H "Authorization: Bearer $(cat ~/.escritorio-agentes/token)" "http://127.0.0.1:$PORTA/api/shutdown"
```

Se o servidor não responder, feche o processo `node` que roda `server/index.mjs` do plugin (Gerenciador de Tarefas no Windows; `pkill -f "server/index.mjs"` no macOS e no Linux).

### A porta 37821 está ocupada

Mensagem: "A porta 37821 está em uso por outro programa, então o servidor do escritório não pode subir. Feche esse programa ou escolha outra porta: escreva o número (1024 a 65535) no arquivo ~/.escritorio-agentes/porta ou defina ESCRITORIO_PORT, e abra o Claude Code de novo." Descubra quem usa a porta (a mensagem mostra a porta efetiva; os comandos abaixo usam a padrão, 37821):

```powershell
Get-NetTCPConnection -LocalPort 37821 | Select-Object OwningProcess
Get-Process -Id <OwningProcess>
```

```sh
lsof -i :37821
```

Se for uma cópia antiga do escritório, encerre-a como acima. Se for outro programa que você não quer fechar, troque a porta do escritório:

```powershell
Set-Content -Path "$HOME\.escritorio-agentes\porta" -Value 40123
```

```sh
echo 40123 > ~/.escritorio-agentes/porta
```

Use um número de 1024 a 65535. A variável de ambiente `ESCRITORIO_PORT`, se existir, vence o arquivo; valor inválido é ignorado. Se já houver um servidor do escritório de pé na porta antiga, encerre-o (ele sobe de novo na nova) e abra o Claude Code. Não é preciso declarar a porta nova em lugar nenhum.

### O servidor não sobe

Mensagem: "O servidor do escritório não respondeu em 5 s (porta 37821). Rode "node <pasta do plugin>/server/index.mjs" num terminal para ver o erro." Faça isso: o terminal mostra o motivo. O servidor também sai com erro se a porta estiver ocupada.

### Node.js ausente ou antigo

Mensagens: "O Escritório de Agentes precisa do Node.js 18 ou mais novo, que não foi encontrado no PATH" ou "O Node.js instalado é antigo demais". Confira com `node --version`, instale ou atualize em https://nodejs.org/ e **abra o Claude Code de novo** (o PATH só vale para processos novos).

### O escritório abriu em modo Demo e eu esperava Ao vivo

O Demo abre quando o servidor não sobe. O `/escritorio` mostra, antes do texto, a causa (Node ausente ou antigo, porta ocupada, servidor que não respondeu). Resolva a causa e rode `/escritorio` de novo: ele tenta outra vez.

### O chip mostra "Reconectando…", "Offline", "Sem acesso" ou "Sem token"

- **Reconectando…** e **Offline**: o servidor parou ou não responde. Rode `/escritorio` para subi-lo de novo.
- **Sem acesso** (o servidor recusou o token) e **Sem token**: a aba não tem o token, que só vem no link aberto pelo plugin. Abra o escritório pelo `/escritorio` ou pelo botão 🏢, não por um endereço salvo.

### O Kanban está "somente leitura" ou sem escopo

Mensagens do quadro e o que fazer:

- "O token só tem read:project: o quadro fica somente leitura." Use um token com o escopo `project` (veja [Kanban opcional](#kanban-opcional-github-project)).
- "Falta o escopo project no gh. Rode: gh auth refresh -s project".
- "O token do gh foi recusado. Rode gh auth login."
- "GitHub desconectado: instale o gh e rode gh auth login."
- "Este repositório git não tem remote origin." / "O remote origin não é do GitHub." / "Este repositório não tem GitHub Project ligado.": o Kanban precisa de um repositório com `origin` no GitHub e um Project. Sem isso, use o quadro local.
- "Sem conexão com o GitHub; mostrando o último estado salvo.": o quadro volta ao normal quando a rede voltar.

### As ferramentas do plugin não carregam

Sintoma: `PerguntarAoUsuario` e `PedirDecisao` ausentes (desde a v1.0.0 elas entram pelo hook `tool.list`; o antigo `escritorio-agentes: listing their tools failed` vinha do `$.tool.register` e não deve mais aparecer; plugin antigo ainda mostra). O plugin registra a falta no log de debug (`claude --debug`) e no escritório (`plugin.aviso`). Rode `/reload-plugins` ou abra uma sessão nova. Se persistir, confira a versão com `claude plugin list` e atualize.

### Não aparece cartão de permissão

Em modo auto, bypass ou dontAsk o Claude Code já decide a permissão, então não há o que aprovar. É o esperado. Para ver os cartões, use o modo padrão.

### "Abrir sessão" não funciona pelo escritório

Veja [Ferramentas que só o app do Claude aprova](#ferramentas-que-só-o-app-do-claude-aprova): digite o pedido no app do Claude e aprove o cartão lá.

### Sem navegador (WSL, Linux sem desktop)

Se o plugin não consegue abrir o navegador, o `/escritorio` mostra um endereço `http://127.0.0.1:<porta>/abrir/...` na resposta (a porta é a sua; sem configuração, 37821) (vale uma vez, por 10 min). Copie e abra no navegador. Se expirar, rode `/escritorio link` para gerar outro (ele não abre nada, só mostra o endereço). No WSL, instalar o `wslu` (que traz o `wslview`) é opcional e faz o navegador do Windows abrir sozinho.

## Desinstalação completa

Siga a ordem: o servidor precisa parar **antes** do uninstall, porque ele continua no ar depois dele (e só sairia sozinho após 60 minutos sem sessões ao vivo nem navegadores abertos) e o comando de parada precisa do token.

1. **Pare o servidor.** A forma suportada é `POST /api/shutdown` com o token no cabeçalho `Authorization: Bearer <token>`. Os comandos abaixo leem o arquivo e enviam o token direto, sem mostrá-lo na tela.

   PowerShell (Windows):

   ```powershell
   $porta = if ($env:ESCRITORIO_PORT) { $env:ESCRITORIO_PORT } elseif (Test-Path "$HOME\.escritorio-agentes\porta") { (Get-Content "$HOME\.escritorio-agentes\porta").Trim() } else { 37821 }
   $t = (Get-Content "$HOME\.escritorio-agentes\token").Trim()
   Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$porta/api/shutdown" -Headers @{ Authorization = "Bearer $t" }
   ```

   sh (macOS, Linux):

   ```sh
   PORTA=${ESCRITORIO_PORT:-$(cat ~/.escritorio-agentes/porta 2>/dev/null || echo 37821)}
   curl -X POST -H "Authorization: Bearer $(cat ~/.escritorio-agentes/token)" "http://127.0.0.1:$PORTA/api/shutdown"
   ```

   Alternativa: encerrar o processo `node` que escuta na sua porta (use o `$porta` ou o `$PORTA` definido acima; sem configuração, é a 37821).

   ```powershell
   Get-NetTCPConnection -LocalPort $porta -State Listen | ForEach-Object { Stop-Process -Id $_.OwningProcess }
   ```

   ```sh
   kill $(lsof -ti :$PORTA)
   ```

2. **Desinstale o plugin e remova o marketplace:**

   ```bash
   claude plugin uninstall escritorio-agentes@escritorio-agentes
   claude plugin marketplace remove escritorio-agentes
   ```

3. **Apague a pasta de dados `~/.escritorio-agentes/`.** Ela guarda o `token` de acesso ao servidor local, o `cwds.json` (as pastas de trabalho lembradas), os papéis (quem é o Gerente de Projeto), os vínculos com Projects do GitHub, o cache do Kanban de cada projeto (títulos, descrições e responsáveis dos cards) e, se existirem, cópias de segurança. Nada ali expira sozinho. Detalhes em [PRIVACIDADE.md](PRIVACIDADE.md).

   PowerShell (Windows):

   ```powershell
   Remove-Item -Recurse -Force "$HOME\.escritorio-agentes"
   ```

   sh (macOS, Linux):

   ```sh
   rm -rf ~/.escritorio-agentes
   ```

   Se você definiu `ESCRITORIO_DIR`, apague a pasta que ele indica.

4. **Opcional: limpe o cache do plugin.** O Claude Code guarda uma cópia do plugin em `~/.claude/plugins/cache/`. Confira o nome real da pasta com `ls ~/.claude/plugins/cache` (PowerShell: `Get-ChildItem "$HOME\.claude\plugins\cache"`) e apague a do escritório (`escritorio-agentes`, a pasta do marketplace):

   ```powershell
   Remove-Item -Recurse -Force "$HOME\.claude\plugins\cache\escritorio-agentes"
   ```

   ```sh
   rm -rf ~/.claude/plugins/cache/escritorio-agentes
   ```

5. **Confira o `~/.claude/settings.json`.** O `uninstall` e o `marketplace remove` costumam limpar `enabledPlugins` (a entrada `escritorio-agentes@escritorio-agentes`) e `extraKnownMarketplaces` (a entrada `escritorio-agentes`). Confira e remova, se ainda existirem.

6. **Opcional:** limpe os dados do site `127.0.0.1:<porta>` no navegador (a porta que você usa; a padrão é 37821; o `localStorage` guarda o layout dos móveis) e a variável `ESCRITORIO_GH_TOKEN`, se você a criou.

## Limites conhecidos

- O escritório é local: só mostra as sessões do Claude Code desta máquina e só funciona com o servidor no ar.
- A porta padrão é 37821. Se outro programa a usa, troque-a no arquivo `~/.escritorio-agentes/porta` ou em `ESCRITORIO_PORT` (veja "A porta 37821 está ocupada"); sem isso o escritório não sobe.
- macOS e Linux são experimentais; não há lançador de sessões fora do Windows.
- Abrir sessão exige o pedido digitado no app do Claude e a aprovação nele.
- O plugin não renomeia o chat da sessão: o papel "Gerente de Projeto" aparece só no escritório.
- Um token do GitHub com só `read:project` deixa o Kanban somente leitura.

## Mais informações

- Uso e ferramentas do plugin: [plugin/README.pt-BR.md](plugin/README.pt-BR.md)
- Mudanças por versão: [CHANGELOG.pt-BR.md](CHANGELOG.pt-BR.md)
- Segurança e como relatar uma vulnerabilidade: [SECURITY.pt-BR.md](SECURITY.pt-BR.md)
- Privacidade, o que é gravado e o que sai da máquina: [PRIVACIDADE.md](PRIVACIDADE.md)
- Licença: [LICENSE](LICENSE) (MIT) e [NOTICE](NOTICE)
