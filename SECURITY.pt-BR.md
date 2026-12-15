[English](SECURITY.md) | [Português (Brasil)](SECURITY.pt-BR.md)

# Política de segurança

## Como relatar uma vulnerabilidade

Use o *private vulnerability reporting* do GitHub no repositório `victorciurlini/escritorio-agentes-marketplace`: abra a aba **Security**, clique em **Report a vulnerability** e descreva o problema. Não há relato por e-mail.

Não publique detalhes de uma vulnerabilidade em issue, PR ou discussão públicos. Se possível, informe a versão do plugin, o sistema operacional, os passos para reproduzir e o impacto. Nunca inclua o seu token nem o conteúdo da pasta `~/.escritorio-agentes/` no relato.

## Versões suportadas

Só a última versão 1.x recebe correções de segurança. Atualize antes de relatar, para ter certeza de que o problema ainda existe.

## O que está no escopo

- o servidor local (`plugin/server/`);
- o plugin do Claude Code (`plugin/`);
- a página do escritório (`plugin/office/`).

Fora do escopo: falhas do Claude Code, do Node.js, do navegador ou do GitHub em si, e ataques que já exigem controle total da conta do usuário no computador.

## Modelo de segurança

- **Só `127.0.0.1`.** O servidor escuta apenas na interface de loopback, na porta 37821.
- **Host e Origin.** O cabeçalho `Host` precisa ser o do próprio servidor (`127.0.0.1` ou `localhost` com a porta), o que bloqueia DNS rebinding. Um `Origin` presente precisa ser o do próprio servidor, então outras páginas e o `null` são recusados. A checagem vale para todas as rotas.
- **Token Bearer.** Toda rota `/api/*` exige `Authorization: Bearer <token>`, comparado em tempo constante. A única exceção é `GET /api/health`, que devolve só nome, versão, porta e a capacidade de lançar terminais, sem dado de sessão. Corpos acima de 256 KB recebem a resposta 413.
- **Token só no fragmento.** O token vai no `#token=` do endereço, que o navegador não envia ao servidor nem a logs. A página o guarda só no `sessionStorage` da aba e apaga o fragmento do endereço. Em chamadas HTTP, ele vai só em cabeçalho, nunca em URL de consulta.
- **Arquivo do token.** Fica em `~/.escritorio-agentes/token`, com permissão `0600` (e a pasta com `0700`) fora do Windows. O servidor nunca imprime o valor.
- **Lançador de atalhos.** O atalho que abre o escritório leva o token em texto no HTML. O plugin o reescreve sem o token cerca de 60 segundos depois de abrir o navegador e limpa os antigos na ativação. O atalho do modo Demo não leva token.
- **Lançamento de sessões (Windows).** A pasta de trabalho vem só da lista de pastas já conhecidas, nunca do corpo da requisição. O nome e o prompt passam por validação estrita, o limite é de um lançamento a cada 5 segundos por projeto, e encerrar um processo exige confirmação e só atinge um processo que o próprio servidor abriu.
- **Atualização do plugin.** Só aceita ações de uma lista fixa; nenhum valor da requisição vira argumento de comando.

O detalhe do que é gravado e do que sai da máquina está em [PRIVACIDADE.md](PRIVACIDADE.md).
