[English](CHANGELOG.md) | [Português (Brasil)](CHANGELOG.pt-BR.md)

# Changelog

Todas as mudanças relevantes do Escritório de Agentes ficam neste arquivo.
O formato segue o [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o projeto adota o [Versionamento Semântico](https://semver.org/lang/pt-BR/).
A versão vem de `plugin/.claude-plugin/plugin.json`; o lançamento usa `node tools/release.mjs`.
Cada versão é registrada nos dois idiomas: este arquivo e o `CHANGELOG.md`, em inglês.

## [Não lançado]

## [1.2.0] - 2026-12-21

As sessões ganham nome no escritório, e uma resposta mandada pelo escritório não se perde mais sem aviso.

### Adicionado
- **Nome da sessão no personagem (V1-86, #317):** `/escritorio nome <nome>` (ou `/office name <name>`) dá nome à sessão no escritório, e o personagem, o painel e os avisos passam a mostrá-lo no lugar de "Líder xxxx". Sem nome, o comando mostra o atual, e `--limpar` volta ao padrão. Uma sessão aberta com nome em **Nova sessão** já nasce com ele, e o nome sobrevive ao reinício do servidor (fica em `session-titles.json`).

### Corrigido
- **Resposta pelo escritório perdida sem aviso (V1-88, #319):** às vezes uma resposta ou instrução mandada pelo escritório não chegava à sessão, e o personagem ficava no sofá sem nenhum aviso. Agora o plugin confirma que a sessão recebeu a mensagem, tenta de novo se ela for recusada e não deixa a busca de mensagens travar. Se a sessão ficar parada 15 s sem começar a trabalhar com ela, o painel da sessão mostra **⚠ Mensagem sem resposta da sessão** com o botão **Reenviar**.

## [1.1.0] - 2026-12-15

O escritório agora também fala inglês: a interface, o plugin, o servidor local e a documentação, com o português mantido. Esta versão também corrige o líder que parecia dormir enquanto os sub-agentes ainda trabalhavam.

### Adicionado
- **Interface em inglês (V1-69 a V1-72, #287 a #290):** a cena 3D, o Demo, os painéis, os avisos e o feed de atividade. A aba segue o idioma do navegador, e o seletor **PT | EN**, no alto à direita, troca.
- **Plugin em inglês (V1-74, #292):** tudo o que o plugin mostra a você sai em inglês, a menos que o seu idioma seja o português. O idioma vem de `ESCRITORIO_LANG`, depois do arquivo `~/.escritorio-agentes/idioma` (`pt` ou `en`) e depois do sistema.
- **Mensagens do servidor em inglês (V1-73, #291):** os erros e avisos do Kanban, do lançador de sessões e da atualização seguem o idioma da interface. A saída do servidor no terminal segue o idioma do plugin.
- **O que o Claude lê, em inglês (V1-75, #293):** com o plugin em inglês, as descrições das ferramentas, o manual do Gerente de Projeto, as respostas devolvidas aos agentes e o contexto do `/card` saem em inglês, e o Claude é orientado a escrever para você no idioma que você usa.
- **`/office` (V1-74, #292):** novo apelido do `/escritorio` (se você já tem um `/office`, o seu prevalece). O `/escritorio` também aceita `pm` e `tl`, e o `/card` também aceita `none` e `unlink`.

### Alterado
- **Em inglês, o produto se chama Office (V1-76, #294):** em português continua Escritório de Agentes. Os nomes do repositório, do plugin e do marketplace, o comando `/escritorio` e a pasta `~/.escritorio-agentes` não mudam, então a atualização é a de sempre.
- **Documentação principal em inglês (V1-68, #286; V1-76, #294):** os documentos principais e as imagens do README passam a ser em inglês. Cada documento tem link para a versão em português.
- **Perfis `office-*` escritos em inglês (V1-75, #293):** os seis perfis ficam em inglês em qualquer configuração e respondem no idioma em que você escreve.

### Corrigido
- **Líder dormindo com sub-agentes ainda trabalhando (V1-77, #299):** um sub-agente que parava para esperar um comando próprio em segundo plano sumia do escritório, e o líder ia descansar no sofá. Agora o sub-agente fica na mesa com ⏳ até o comando acabar, e o líder que espera um comando próprio também.

### Limitações conhecidas
- Fora do modo automático, um sub-agente que já entregou o trabalho mas deixou um processo rodando fica com ⏳ até esse processo acabar, ou por até 120 minutos (#299).

## [1.0.2] - 2026-12-13

Correção visual na mesa das ilhas e página do repositório com imagens.

### Corrigido
- **Computador flutuando sem mesa (V1-65, #279):** quando uma ilha recebia o 3º agente, a mesa sumia e os computadores ficavam no ar. Agora a mesa cresce junto com a equipe, e o computador e a cadeira novos só aparecem depois que ela chega ao lugar.

### Alterado
- **README com imagens (V1-64, #278):** a página do repositório mostra o escritório, os personagens, a sala de vidro, o Kanban, o painel do agente, o diálogo Nova sessão e o aviso de atualização. As imagens ficam só no repositório e não entram no plugin instalado.

## [1.0.1] - 2026-12-11

Correções do teste de instalação do zero no WSL.

### Corrigido
- **`/escritorio` sem navegador (WSL, Linux sem desktop) (V1-60, #269):** no WSL o plugin tenta `wslview`, `cmd.exe`, `powershell.exe` e `xdg-open`. Se nada abre, a resposta mostra um endereço `/abrir/<ticket>` de uso único (válido por 10 minutos, sem o token) e a instrução, em vez de falhar sem saída. `/escritorio link` gera um endereço novo.
- **Seletor do terminal que não fechava (V1-61, #270):** no Claude Code CLI, `PerguntarAoUsuario` e `PedirDecisao` abrem um painel do próprio plugin, que fecha quando o escritório responde ou o prazo vence. Se o terminal não mostra o painel (menos de 144 colunas), fica o seletor nativo de antes. O Claude Desktop não muda.
- **README com a porta configurada (V1-62, #271):** os comandos de encerrar o servidor e de desinstalar usam a porta efetiva (`ESCRITORIO_PORT`, depois `~/.escritorio-agentes/porta`, depois 37821), e não mais a 37821 fixa.

## [1.0.0] - 2026-12-09

Primeira versão pública: o escritório 3D ligado às sessões reais do Claude Code, distribuído como plugin por marketplace.

### Adicionado
- **Fase 2, escritório ao vivo:** servidor local (porta 37821) e plugin que enviam eventos reais das sessões (ferramentas, prompts, sub-agentes, modelo). Perguntas (`AskUserQuestion`) e permissões viram conversa e cartão Permitir/Negar no escritório, com a primeira resposta valendo. Instruções digitadas no painel chegam à sessão, incluindo `/model` e `/compact`. A ferramenta `PerguntarAoUsuario` permite que sub-agentes perguntem pela sala de vidro. Ciclo de vida do servidor (encerra sem sessões, várias sessões por projeto), papel e área do Gerente de Projeto (#5 a #12, #41, #44, #46 a #48, #84, #85, #103, #110).
- **Kanban:** quadro sincronizado com o GitHub Project (leitura, polling com backoff, arrastar grava Status, Papel e Agente, PR mesclado vai para Done). Vínculo card e agente com foco no 3D, modo offline com outbox, movimento sugerido com a sessão, criação e edição de issues, colunas dinâmicas, responsável, Dev, QA e histórico de desenvolvimento em cada card (#15, #20 a #28, #130, #131).
- **Perfis de agentes:** 6 perfis `office-*` em `plugin/agents/` com instalador opcional, papel de pesquisa e bancada própria, tech lead e arquiteto na fileira de LT, resolução de papel, painel e card com perfil e modelo, elenco disponível e papel fixado para perfis desconhecidos (#29 a #38).
- **Lançador de sessão:** botão Nova sessão (interativa), estado "abrindo" com associação pelo `session_id` e encerramento pelo escritório, limpo ou forçado com confirmação. Só no Windows (#124 a #126).
- **Primeiro uso com diagnóstico:** o plugin avisa Node ausente ou antigo (mínimo: Node 18), porta ocupada por outro programa e servidor que não sobe. `/api/health` confirma o nome do app (#150).
- **Versão única e release:** `GET /api/health` devolve a versão lida do `plugin.json`; `tools/release.mjs` valida e monta o conteúdo do repositório de distribuição (#149).
- **Porta configurável (V1-12, #159):** a porta do servidor local segue uma regra única no servidor, no plugin, no lançador e em `tools/sync-pos-merge.mjs`: a variável `ESCRITORIO_PORT`, depois o arquivo `~/.escritorio-agentes/porta` e, por fim, o padrão 37821 (inteiro de 1024 a 65535; valor inválido é ignorado com aviso). O plugin sobe o servidor na porta resolvida e as mensagens de erro citam a porta efetiva e como trocá-la. Quem não configura nada não vê diferença. O spike confirmou que `network.hosts` do `plugin.json` é só declaração: uma porta alternativa não precisa ser declarada.
- **Papel de PO (Product Owner) no escritório (V1-47, #224):** a sessão do PO aparece como **PO**, com selo, cor lima, "PO" no peito, crachá sem ★, mesa na nova área de Produto (3 mesas; do 4º PO em diante, mesa de líder, ainda como PO) e painel próprios, e não conta no teto de líderes. O papel por sessão virou um mecanismo único (`manager` | `po` | `lead`): `POST /api/sessions/:id/role` e `session.start` aceitam `po`, os POs persistem em `session-roles.json` e o `roles.json` segue igual. O plugin identifica o PO pela linha `[escritorio:papel=po]` no primeiro prompt (o manual do GP ensina a incluí-la), por `/escritorio po` ou pelo botão "Marcar como PO" do painel.
- **Quem abre o escritório vira o Gerente de Projeto (V1-16, #173):** `/escritorio` e o botão 🏢 promovem a sessão a GP e entregam o manual do papel. Se já houver um GP, o plugin pergunta antes de trocar. `/escritorio lt` e `/escritorio gp` ligam e desligam a preferência do projeto.
- **Aba Decisões e pop-up de decisão (V1-19, #179):** os pedidos pendentes da sala de vidro ficam listados na aba 🙋 Decisões.
- **Aviso quando o app recusa abrir sessão (V1-25, #194):** o escritório explica a recusa e mostra o cartão "🚪 Nova sessão: aprove no app" com o botão "Abrir no app do Claude".
- **README do usuário final (V1-5, #152):** requisitos, instalação, atualização, uso, solução de problemas, desinstalação completa e limites conhecidos. O conteúdo de desenvolvimento passou para o `CONTRIBUTING.md`.
- **Atualizar o plugin pelo escritório (V1-21, #181):** `GET /api/versao/nova` (checagem semver com cache de 1 h) e `POST /api/versao/atualizar` (ações fixas `marketplace` e `dev`, uma de cada vez, com prazo). A UI mostra "nova: X", o botão Atualizar com confirmação e o botão de verificar agora.
- **Todo pedido de interação vai para a sala de vidro (V1-18, #178):** nova ferramenta `PedirDecisao` (2 a 4 opções com descrição, recomendada, contexto e texto livre) para o Gerente de Projeto e os LTs, e o aviso "esperando o usuário" (`kind: 'waiting'`) quando a caixa de próximo passo do Claude Desktop (`wrap_up`) ou um fim de turno com pergunta deixa a sessão parada. O servidor aceita `decision` e `waiting` em `POST /api/questions`; responder um `waiting` no escritório vira uma instrução para a sessão. Contrato em `docs/CONTRACT-v2.md` §1.5.
- **Versão do plugin visível (V1-20, #180):** `GET /api/versao` (versão em uso, canal e versão registrada pelo Claude Code) e selo `v<versão>` no escritório ao vivo, com aviso quando o registro diverge.
- **Modelo e effort no lançador (V1-57, #256):** o formulário "➕ Nova sessão" ganha os seletores Modelo e Effort, que começam em "Padrão do Claude" e lembram a última escolha.
- **Conversa na Atividade ao vivo (V1-34, #211):** o feed mostra a narração do agente entre as ferramentas e a resposta final do turno, com os comandos seguidos recolhidos. O texto não é gravado em log nem em disco.
- **Raciocínio no feed (V1-35, #212):** o raciocínio do agente aparece como "💭 Raciocínio", sempre recolhido, quando o modelo o entrega com texto.
- **Cache aquecido do LT (V1-37, #214):** enquanto um sub-agente roda, o plugin renova o cache do líder a cada 50 min (até 6 vezes; `0` desliga) e o feed mostra "♻️ Cache renovado".
- **LT parado (V1-38, #215):** o líder vinculado a um card, ocioso e sem sub-agente, ganha o selo "parado" e avisa o Gerente de Projeto uma vez (prazo em `ESCRITORIO_PARADO_SEG`, padrão 120 s).

### Alterado
- **Desempenho:** CPU do escritório 3D de cerca de 22 ms para o alvo de 5 ms por frame, com medidor de fps, teto de 30 fps, modo ocioso e pausa com aba oculta, sombras sob demanda, rótulos CSS2D só quando algo muda, geometria estática mesclada por material e personagens com menos malhas (#56 a #63).
- O Three.js agora vem embutido no HTML do escritório, em vez do CDN, com a licença no `NOTICE` (#154).
- As cópias `plugin/server/` e `plugin/office/` são versionadas e conferidas por teste; o `sync-plugin` também copia `plugin/agents/` (#13, #14, #137).
- **Desempenho com 24 a 30 agentes (V1-11, #158):** cada personagem passa a ser um corpo único com esqueleto (1 draw call e 1 projetor de sombra no lugar de ~12 e 4), as sombras de contato de todos os agentes viram um só `InstancedMesh`, o clique no agente usa uma caixa por osso, caneca, efeitos e halo só ficam na cena quando aparecem, materiais transparentes de dupla face usam passada única e o CSS2D deixa de refazer as matrizes da cena. Com 24 agentes os draw calls caem de 619 para ~280 e o frame cai ~35%. Com mais de 16 agentes a sombra é recalculada a 7,5 Hz (era 15) e as telas dos monitores animam a 4 Hz (era 7); o assento da cadeira de líder virou uma malha só. Para medir, `#demo&perf&agentes=N` (só medição) cria N agentes no Demo.
- **Pacote enxuto (V1-13, #160):** o pacote publicado não leva testes, `tsconfig.json` nem a página POC; `/escritorio-poc` só existe com `ESCRITORIO_DEV=1`.
- **Só `start_session` e `ExitPlanMode` ficam só no app (V1-28, #201):** as demais ferramentas `mcp__ccd_*` (como `update_plan` e `wrap_up`) são decididas com Permitir/Negar no escritório.
- **Espera com ampulheta (V1-23, #188):** quem espera trabalho em curso fica na mesa com ⏳, e LT e GP não vão mais ao sofá.
- **Fim de linha LF (V1-17, #175):** o `.gitattributes` fixa LF no índice e no disco, e o `dev/eol-test.mjs` guarda a regra.
- **Kanban: clique abre o detalhe (V1-52, #238):** clicar no card sempre abre os detalhes, com o link do PR; ir ao LT virou o botão "Ir para o LT" no detalhe.
- **Kanban: In Progress, Review e Done exigem LT e Dev (V1-40, #217):** quando o Project tem esses campos, o arraste e o movimento automático recusam a mudança sem `LT responsável` e `Dev` (exceções: rótulos `epico` e `sem-dev` e issue `not planned`).

### Corrigido
- Sessão aberta pelo app caía no projeto da pasta spare, e o escritório ao vivo escondia sessões além de 3 líderes (#79, #80).
- Opções rápidas da conversa liberavam o agente sem confirmação, e pedidos de permissão eram desviados ao navegador mesmo quando o modo de permissão aprovaria (#2, #10).
- O quadro do GitHub perdia o vínculo depois que o servidor reiniciava (#71).
- Redimensionar para uma proporção mais estreita não reenquadrava a visão geral (#1).
- O cartão de permissão ganhou prazo real (`expiresAt`), e a permissão pendente não some mais quando chega uma pergunta no mesmo agente (#84, #85).
- **Kanban: o card que saiu de Review não volta sozinho (K7):** um card movido de Review para outra coluna (por exemplo, devolvido a In Progress depois de uma reprovação) fica retido: o gatilho de PR aberto não o leva de volta a Review nem sugere isso, mesmo depois do congelamento de 10 min e do reinício do servidor. Ele é solto quando é visto de novo em Review ou Done.
- Pergunta do `wrap_up` respondida no chat continuava aberta no escritório; agora fecha (V1-29, #202).
- O OK de permissão dado no escritório fazia o `start_session` falhar; agora o aviso "Aprove no app do Claude" aparece sem Permitir/Negar (V1-24, #189).
- Sub-agentes sumiam do escritório depois de reiniciar o servidor, e o líder esperando a equipe aparecia no sofá (V1-22, #182).
- O pacote publicado citava o repositório privado; agora só cita o marketplace público (V1-26, #198).
- As ferramentas do plugin não carregavam em algumas sessões ("listing their tools failed"): o registro de ferramentas agora vem antes dos comandos e cada registro tem o seu próprio tratamento de falha.
- Os personagens andavam travados desde a otimização de desempenho: o esqueleto agora é atualizado em todo quadro (V1-54, #253).
- O pedido de permissão sumia do escritório na hora em que era feito; agora o cartão fica até a decisão real (V1-55, #254).
- O sub-agente parado pelo usuário (Stop) seguia no escritório como trabalhando; agora sai em poucos segundos (V1-58, #258).
- O sub-agente que espera uma tarefa em segundo plano sumia do escritório e o LT era marcado parado (V1-53, #247).
- "Compactar com foco" falhava nas sessões do app; agora usa o caminho do app e o botão virou ícone, desabilitado com explicação quando o host não compacta (V1-30, #206).

### Segurança
- **Revisão de segurança e privacidade (V1-6, #153):** o lançador `live-*.html`/`poc-*.html` do plugin passa a ser reescrito sem token 60 s depois de abrir o navegador, e a ativação limpa os que sobraram. Fora do Windows, a pasta de dados fica com `0700` e o token e os arquivos do Kanban com `0600`, inclusive quando já existiam. Novos `SECURITY.md` (relato pelo private vulnerability reporting) e `PRIVACIDADE.md`, ambos no pacote de distribuição, e o README recomenda o escopo mínimo do token do Kanban.

[Não lançado]: https://github.com/victorciurlini/escritorio-agentes-marketplace/compare/v1.2.0...HEAD
[1.2.0]: https://github.com/victorciurlini/escritorio-agentes-marketplace/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/victorciurlini/escritorio-agentes-marketplace/compare/v1.0.2...v1.1.0
[1.0.2]: https://github.com/victorciurlini/escritorio-agentes-marketplace/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/victorciurlini/escritorio-agentes-marketplace/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/victorciurlini/escritorio-agentes-marketplace/releases/tag/v1.0.0
