[English](README.md) | [Português (Brasil)](README.pt-BR.md)

# Office: a 3D workspace for your Claude Code agents

![Office: see what your Claude Code sessions and subagents are doing, in a 3D workspace](imagens/01-hero.png)

Office is a 3D workspace in your browser that shows, in real time, what your Claude Code sessions and subagents are doing. You can also use it to answer questions, approve permissions, and send instructions to your sessions. "Escritório" is Portuguese for "office", which is where the `/escritorio` command gets its name.

> Independent project. It is not affiliated with, sponsored by, or endorsed by Anthropic. "Claude" and "Claude Code" are trademarks of Anthropic.

The interface comes in English and Portuguese. The browser tab picks the language from your browser's language, and the **PT | EN** switch at the top right changes it. The plugin has its own setting: see [Language](plugin/README.md#language).

This repository is for distribution only: it contains the stable plugin package, without the development history. The documentation is available in English and Portuguese (see the links at the top of this page).

## Requirements

| Item | Detail |
|---|---|
| System | **Windows is the supported system.** macOS and Linux are experimental. The session launcher (starting and ending sessions from the office) exists only on Windows. |
| Claude Code | version 2.1.275 or newer, with plugin support. |
| Node.js | Node.js 18 or newer, on your PATH (https://nodejs.org/). The local server runs on it. |
| Browser | any current browser. |
| Internet | not needed for the office: Three.js is embedded in the page. The internet is used only by the optional Kanban board (GitHub) and the new-version check (see [PRIVACY.md](PRIVACY.md)). |

## Installation

```bash
claude plugin marketplace add victorciurlini/escritorio-agentes-marketplace
claude plugin install escritorio-agentes@escritorio-agentes
```

To pin a version, use the tag: `claude plugin marketplace add victorciurlini/escritorio-agentes-marketplace#v1.2.0`.

After installing, open a new Claude Code session (or run `/reload-plugins`).

## Updating

**From the office.** In the live office, the `v<version>` badge shows the version in use. When a newer version exists, "new: X" and an **Update** button appear. The ↻ button checks again. Clicking Update opens a confirmation that shows the commands; nothing runs until you confirm.

![Version badge, new-version notice, and Update button at the top of the office](imagens/07-atualizacao.png)

**With commands.**

```bash
claude plugin marketplace update escritorio-agentes
claude plugin update escritorio-agentes@escritorio-agentes
```

**After updating** (with the button or the commands): restart the office server (see [Stop the server](#stop-the-server)) and run `/reload-plugins` in Claude Code, or open a new session. Without a restart, the old server stays up.

## First use

1. In a Claude Code session, run `/escritorio` (or `/office`) or click **🏢 Open office**, in the strip above the message box.
2. The plugin starts the local server (port 37821) and opens the office for the **session's project** in your browser. The project is the git root of the folder (or the current folder, without git). Each project has its own office and its own furniture layout.

The chip at the top of the office shows the mode:

- **Live** (green): connected to the server; your sessions appear as characters.
- **Reconnecting…**: no connection to the server; it keeps trying.
- **Demo**: a local simulation; nothing comes from real sessions. This is what opens when the server can't start. See [Troubleshooting](#troubleshooting).
- **No access**, **No token**, **No project**, and **Offline**: the live office couldn't talk to the server. Open it again with `/escritorio` or the 🏢 button.

## Usage

![Sessions and subagents as characters, with Project Manager (PM) and Tech Lead (TL) badges and dashed lines from the lead to its subagents](imagens/02-personagens.png)

*Each session is a character with a role badge and a model badge. Dashed lines connect the lead to its subagents.*

### Project Manager

On screen the badges are **PM** and **TL**. The command arguments `gp` and `lt` are the Portuguese initials for Project Manager and Tech Lead.

`/escritorio` opens the office and makes the session the project's **Project Manager (PM)**: it moves to the Project Manager's desk, gets the PM badge, and receives a manual for the role (orchestrate without implementing, bring decisions to the user). If another session is already the Project Manager, the plugin asks before switching ("Yes, take over" or "No, stay Tech Lead"); with no answer in 90 seconds, nothing changes.

![An agent's panel: state, model, lead, board card, context usage, live activity, and a field to send instructions](imagens/05-painel-agente.png)

*Click a character to open its panel: context used, live activity, and the instruction field.*

- `/escritorio lt` (or `tl`): opens the office without promoting, returns the session to Tech Lead (TL), and saves the project's preference (the command and the button stop promoting).
- `/escritorio gp` (or `pm`): promotes again and clears the preference.
- `/office` does the same as `/escritorio`.
- In the agent panel, **Back to Tech Lead** turns the role off and **Make Project Manager** turns it on.

### Questions, permissions, and decisions through the office

![Glass room: question cards, a permission card with Allow and Deny, and a decision card with a recommended option](imagens/03-sala-de-vidro.png)

*The three kinds of requests that wait for you: question, permission, and decision.*

Everything that waits for you appears in the office (in the "glass room", next to the character that asked) and in the chat. **First answer wins**: if you answer in the chat, the question closes in the office, and the other way around.

- **Permissions:** the card has **Allow** and **Deny** buttons.
- **Questions** (`AskUserQuestion`) and the plugin tools `PerguntarAoUsuario` ("ask the user"; any agent, including background subagents, asks and waits; default timeout of 10 minutes) and `PedirDecisao` ("request a decision"; 2 to 4 options with a description and one recommended; default timeout of 15 minutes). When the timeout passes, the tool returns "sem resposta" (no answer).
- **Waiting for you**: when the Claude Desktop "next step" box, or a turn that ends with a question, leaves the session waiting, the request also appears in the office. Answering there sends the text to the session as a message.
- The **🙋 Decisions** tab lists the pending requests.
- **Auto, bypass, and dontAsk modes don't produce permission cards.** That's expected: in those modes Claude Code already decides.

### Tools only the Claude app can approve

`start_session` (open a new session) and `ExitPlanMode` can only be approved on the Claude app's own screen. The office shows the **🚪 New session: approve in the app** card, without Allow/Deny, with an **Open in the Claude app** button (in the desktop app). The other `mcp__ccd_*` tools (such as `update_plan` and `wrap_up`) get Allow/Deny in the office.

Opening a session works only when the request is **typed in the Claude app itself**. Text typed in the office enters the session as a plugin message, and the app refuses to open a session in that case; the office shows a notice. This is an app rule, and the plugin doesn't work around it.

### Session launcher (Windows only)

**➕ New session** opens a terminal window with Claude in a project folder, with an initial prompt. Each session opens only when you click **Open session**. The office also ends the sessions it opened: **⏹ End session** (it asks for `/exit`) and, if the session doesn't exit within 20 seconds, **Force quit**, which asks for confirmation. The server removes `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` from the environment of these sessions, so they use your login, not an API key. On macOS and Linux these buttons are hidden.

![New session dialog with project, name, initial prompt, model, and effort](imagens/06-nova-sessao.png)

### Optional Kanban (GitHub Project)

![Kanban board of a GitHub Project with cards in columns](imagens/04-kanban.png)

*The board shows the GitHub Project's cards in the Project's columns (sample data).*

The office shows the repository's GitHub Project as a Kanban board. Without GitHub credentials, the board stays local. To connect it to GitHub:

```bash
gh auth login
gh auth refresh -s project
```

To limit access, create a dedicated token (classic PAT) and pass it in the `ESCRITORIO_GH_TOKEN` variable; without it, the server uses the `gh` token, which can have much broader scopes. The server only calls `api.github.com/graphql`.

- `read:project`: the board is read-only.
- `project`: lets you move cards and save role and agent.
- Creating and editing issues from the board also requires `public_repo` (public repository) or `repo` (private).
- A private repository requires `repo` even to read issues.

`/card 15` links the session to card #15 on the board; `/card 0` (or `/card none`) unlinks it.

### Agent profiles

The plugin ships 6 profiles, which become the `escritorio-agentes:office-*` types. The **🎭 Cast** button shows the profiles available in the project.

| Profile | Role | Model | Tools |
|---|---|---|---|
| `office-pesquisador` | research | Haiku | read-only and web |
| `office-arquiteto` | tech lead | Opus | read-only and web |
| `office-dev-front` | front-end | Sonnet | read, edit, and Bash |
| `office-dev-back` | back-end | Sonnet | read, edit, and Bash |
| `office-qa` | QA | Sonnet | read and Bash (no edit) |
| `office-devops` | DevOps | Sonnet | read, edit, and Bash |

Full reference for the tools and commands: [plugin/README.md](plugin/README.md).

## Security and privacy

- [SECURITY.md](SECURITY.md): how to report a vulnerability. Use GitHub's *private vulnerability reporting* in this repository (the **Security** tab, **Report a vulnerability**), never a public issue.
- [PRIVACY.md](PRIVACY.md): what is written to disk, what stays only in memory, and what leaves the machine.

In short: the server only accepts connections from `127.0.0.1` and requires a token; there is no telemetry; nothing is sent to any server run by this project.

## Troubleshooting

### Stop the server

Restarting the server fixes many problems. It starts again on the next `/escritorio`. It also exits on its own after 60 minutes with no live sessions and no open browsers.

PowerShell (Windows):

```powershell
$port = if ($env:ESCRITORIO_PORT) { $env:ESCRITORIO_PORT } elseif (Test-Path "$HOME\.escritorio-agentes\porta") { (Get-Content "$HOME\.escritorio-agentes\porta").Trim() } else { 37821 }
$t = (Get-Content "$HOME\.escritorio-agentes\token").Trim()
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$port/api/shutdown" -Headers @{ Authorization = "Bearer $t" }
```

sh (macOS, Linux):

```sh
PORT=${ESCRITORIO_PORT:-$(cat ~/.escritorio-agentes/porta 2>/dev/null || echo 37821)}
curl -X POST -H "Authorization: Bearer $(cat ~/.escritorio-agentes/token)" "http://127.0.0.1:$PORT/api/shutdown"
```

If the server doesn't respond, close the `node` process that runs the plugin's `server/index.mjs` (Task Manager on Windows; `pkill -f "server/index.mjs"` on macOS and Linux).

### Port 37821 is in use

Message (in English; in Portuguese if the plugin's language is Portuguese, see [Language](plugin/README.md#language)): "Port 37821 is in use by another program, so the local server can't start. Close that program or pick another port: write the number (1024 to 65535) in the file ~/.escritorio-agentes/porta or set ESCRITORIO_PORT, then reopen Claude Code." Find out what is using the port (the message shows the effective port; the commands below use the default, 37821):

```powershell
Get-NetTCPConnection -LocalPort 37821 | Select-Object OwningProcess
Get-Process -Id <OwningProcess>
```

```sh
lsof -i :37821
```

If it's an old copy of the office, stop it as shown above. If it's another program you don't want to close, change the office's port:

```powershell
Set-Content -Path "$HOME\.escritorio-agentes\porta" -Value 40123
```

```sh
echo 40123 > ~/.escritorio-agentes/porta
```

Use a number from 1024 to 65535. The `ESCRITORIO_PORT` environment variable, if set, wins over the file; an invalid value is ignored. If an office server is already running on the old port, stop it (it starts again on the new one) and open Claude Code. You don't need to declare the new port anywhere.

### The server doesn't start

Message: "The local server did not respond within 5 s (port 37821). Run "node <plugin folder>/server/index.mjs" in a terminal to see the error." Do that: the terminal shows the reason. The server also exits with an error if the port is in use.

### Node.js missing or too old

Messages: "The Office plugin needs Node.js 18 or newer, which was not found on your PATH" or "The installed Node.js is too old". Check with `node --version`, install or update from https://nodejs.org/, and **open Claude Code again** (a new PATH only applies to new processes).

### The office opened in Demo mode and I expected Live

Demo opens when the server doesn't start. Before its usual text, `/escritorio` shows the cause (Node.js missing or too old, port in use, server that didn't respond). Fix the cause and run `/escritorio` again: it will try again.

### The chip shows "Reconnecting…", "Offline", "No access", or "No token"

- **Reconnecting…** and **Offline**: the server stopped or isn't responding. Run `/escritorio` to start it again.
- **No access** (the server rejected the token) and **No token**: the tab doesn't have the token, which only comes in the link the plugin opens. Open the office with `/escritorio` or the 🏢 button, not from a saved address.

### The Kanban board is "read-only" or missing a scope

Board messages and what to do:

- "The token only has read:project, so the board is read-only." Use a token with the `project` scope (see [Optional Kanban](#optional-kanban-github-project)).
- "The gh token is missing the project scope. Run: gh auth refresh -s project"
- "The gh token was rejected. Run gh auth login."
- "GitHub is disconnected: install gh and run gh auth login."
- "This git repository has no remote origin." / "The remote origin isn't on GitHub." / "This repository has no GitHub Project linked.": the Kanban board needs a repository with `origin` on GitHub and a Project. Without that, use the local board.
- "No connection to GitHub; showing the last saved state.": the board goes back to normal when the network returns.

### The plugin's tools don't load

Symptom: `PerguntarAoUsuario` and `PedirDecisao` are missing (since v1.0.0 they load through the `tool.list` hook; the old `escritorio-agentes: listing their tools failed` came from `$.tool.register` and should no longer appear; an old plugin still shows it). The plugin logs the problem in the debug log (`claude --debug`) and in the office (`plugin.aviso`). Run `/reload-plugins` or open a new session. If it persists, check the version with `claude plugin list` and update.

### No permission card appears

In auto, bypass, or dontAsk mode Claude Code already decides the permission, so there is nothing to approve. That's expected. To see the cards, use the default mode.

### "Open session" doesn't work from the office

See [Tools only the Claude app can approve](#tools-only-the-claude-app-can-approve): type the request in the Claude app and approve the card there.

### No browser (WSL, Linux without a desktop)

If the plugin can't open the browser, `/escritorio` shows a one-time address, `http://127.0.0.1:<port>/abrir/...`, in its response. It is valid for 10 minutes, and `<port>` is the port you configured (37821 by default). Copy it into your browser. If it expires, run `/escritorio link` to get another one; that command only shows the address and opens nothing. On WSL, installing `wslu` (which provides `wslview`) is optional and makes the Windows browser open on its own.

## Full uninstall

Follow the steps in order. Stop the server **before** you uninstall: it keeps running afterwards (it exits on its own only after 60 minutes with no live sessions and no open browsers), and the command that stops it needs the token.

1. **Stop the server.** The supported way is `POST /api/shutdown` with the token in the `Authorization: Bearer <token>` header. The commands below read the file and send the token directly, without showing it on screen.

   PowerShell (Windows):

   ```powershell
   $port = if ($env:ESCRITORIO_PORT) { $env:ESCRITORIO_PORT } elseif (Test-Path "$HOME\.escritorio-agentes\porta") { (Get-Content "$HOME\.escritorio-agentes\porta").Trim() } else { 37821 }
   $t = (Get-Content "$HOME\.escritorio-agentes\token").Trim()
   Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$port/api/shutdown" -Headers @{ Authorization = "Bearer $t" }
   ```

   sh (macOS, Linux):

   ```sh
   PORT=${ESCRITORIO_PORT:-$(cat ~/.escritorio-agentes/porta 2>/dev/null || echo 37821)}
   curl -X POST -H "Authorization: Bearer $(cat ~/.escritorio-agentes/token)" "http://127.0.0.1:$PORT/api/shutdown"
   ```

   Alternative: end the `node` process that listens on your port (use the `$port` or `$PORT` defined above; with no configuration, it's 37821).

   ```powershell
   Get-NetTCPConnection -LocalPort $port -State Listen | ForEach-Object { Stop-Process -Id $_.OwningProcess }
   ```

   ```sh
   kill $(lsof -ti :$PORT)
   ```

2. **Uninstall the plugin and remove the marketplace:**

   ```bash
   claude plugin uninstall escritorio-agentes@escritorio-agentes
   claude plugin marketplace remove escritorio-agentes
   ```

3. **Delete the data folder `~/.escritorio-agentes/`.** It holds the access `token` for the local server, `cwds.json` (the remembered working folders), the roles (who the Project Manager is), the links to GitHub Projects, each project's Kanban cache (card titles, descriptions, and assignees) and, if they exist, backups. Nothing there expires on its own. Details in [PRIVACY.md](PRIVACY.md).

   PowerShell (Windows):

   ```powershell
   Remove-Item -Recurse -Force "$HOME\.escritorio-agentes"
   ```

   sh (macOS, Linux):

   ```sh
   rm -rf ~/.escritorio-agentes
   ```

   If you set `ESCRITORIO_DIR`, delete the folder it points to.

4. **Optional: clear the plugin cache.** Claude Code keeps a copy of the plugin in `~/.claude/plugins/cache/`. Check the real folder name with `ls ~/.claude/plugins/cache` (PowerShell: `Get-ChildItem "$HOME\.claude\plugins\cache"`) and delete the office's folder (`escritorio-agentes`, the marketplace folder):

   ```powershell
   Remove-Item -Recurse -Force "$HOME\.claude\plugins\cache\escritorio-agentes"
   ```

   ```sh
   rm -rf ~/.claude/plugins/cache/escritorio-agentes
   ```

5. **Check `~/.claude/settings.json`.** `uninstall` and `marketplace remove` usually clean up `enabledPlugins` (the `escritorio-agentes@escritorio-agentes` entry) and `extraKnownMarketplaces` (the `escritorio-agentes` entry). Check, and remove them if they still exist.

6. **Optional:** clear the site data for `127.0.0.1:<port>` in your browser (the port you use; the default is 37821; `localStorage` stores the furniture layout) and the `ESCRITORIO_GH_TOKEN` variable, if you created it.

## Known limitations

- The office is local: it only shows the Claude Code sessions on this machine and only works while the server is running.
- The default port is 37821. If another program uses it, change it in the file `~/.escritorio-agentes/porta` or in `ESCRITORIO_PORT` (see "Port 37821 is in use"); otherwise the office won't start.
- macOS and Linux are experimental; there is no session launcher outside Windows.
- Opening a session requires the request to be typed in the Claude app and approved there.
- The plugin doesn't rename the session's chat: the "Project Manager" role appears only in the office.
- A GitHub token with only `read:project` makes the Kanban board read-only.

## More information

- Plugin usage and tools: [plugin/README.md](plugin/README.md)
- Changes by version: [CHANGELOG.md](CHANGELOG.md)
- Security and how to report a vulnerability: [SECURITY.md](SECURITY.md)
- Privacy, what is written to disk, and what leaves the machine: [PRIVACY.md](PRIVACY.md)
- License: [LICENSE](LICENSE) (MIT) and [NOTICE](NOTICE)
