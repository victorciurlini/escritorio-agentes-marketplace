[English](README.md) | [Português (Brasil)](README.pt-BR.md)

# Office (Claude Code plugin)

Office adds to Claude Code a **🏢 Open office** button (in the strip above the message box) and the **/escritorio** command ("escritório" is Portuguese for "office"; `/office` works too). Both open, in your default browser, the 3D office for the **current session's project**, connected to your real Claude Code sessions. The interface comes in English and Portuguese: the browser tab follows your browser's language, and the **PT | EN** switch at the top right changes it. The plugin's own language is set separately (see [Language](#language)).

Requires Claude Code 2.1.275 or newer and Node.js 18 or newer on your PATH (https://nodejs.org/). Without Node, or with port 37821 in use by another program, `/escritorio` shows a message explaining the problem (for a busy port, it says how to change it). Installation, updating, troubleshooting, and uninstalling are in the README at the root of the repository.

- One office per project: the project is the session's git root (or the current folder without git). Each project gets its own key, and the furniture layout is saved separately per project.
- The plugin connects each session to a local server (port 37821 by default; for another one, write the number in `~/.escritorio-agentes/porta` or set `ESCRITORIO_PORT`): it sends the events (tools, prompts, subagents, model), publishes questions and permissions in the office, and delivers to Claude the instructions typed in the browser.
- If the server doesn't start, the office opens in **Demo** mode (a local simulation, with no real sessions).

## Commands

| Command | What it does |
|---|---|
| `/escritorio` (or `/office`) | Opens the office and makes the session the Project Manager (PM). |
| `/escritorio lt` (or `tl`) | Opens without promoting; the session goes back to Tech Lead (TL) and the project saves the preference. |
| `/escritorio gp` (or `pm`) | Promotes again and clears the preference. |
| `/escritorio po` | Opens the office and marks the session as PO (Product Owner), without touching the `lt` preference. |
| `/escritorio link` | Only shows a one-time address (10 min) to open by hand, without opening the browser or promoting to PM. |
| `/escritorio nome <name>` (or `/office name <name>`) | Names this session in the office (up to 60 characters): the character shows it instead of "Lead xxxx". Without a name it shows the current one; `--clear` removes it. It doesn't open the office or promote to PM, and the name survives a server restart. A session opened with a name in **New session** already starts with it. |
| `/card <N>` | Links the session to board card N (`/card 0`, `/card none`, or `/card unlink` unlinks it). |

On screen the badges say PM and TL. The arguments `gp` and `lt` are the Portuguese initials for Project Manager and Tech Lead; `pm` and `tl` are the English ones, and both spellings work. `/office` does the same as `/escritorio`. If you already have a command named `/office`, yours wins and only `/escritorio` is registered.

## Language

Everything the plugin shows you (the toasts and notifications, the question card, the permission messages, the button, the terminal panel, the command descriptions and replies, and the error messages it sends to the office) comes in English or Portuguese. It picks the language once per session, in this order:

1. The `ESCRITORIO_LANG` environment variable (`en` or `pt`; any language tag works, and anything other than Portuguese means English).
2. The file `~/.escritorio-agentes/idioma`, with `pt` or `en` as its only content. It applies to sessions opened after you write it.
3. Your system language (the OS locale; on Linux and macOS, `LC_ALL`, then `LC_MESSAGES`, then `LANG`).

`pt`, `pt-BR`, and `pt_PT.UTF-8` mean Portuguese. Any other language, or none readable, means English. A value that doesn't look like a language tag (for example, a path) is ignored, and the next source applies. What the plugin tells Claude itself (tool descriptions, the Project Manager manual, and the answers sent back to agents) follows the same language; in English, it also tells Claude to write to you in the language you use. The `office-*` profiles are written in English whatever the setting, and they reply in the language you write in.

## No browser (WSL, Linux without a desktop)

If the plugin can't open the browser, `/escritorio` shows a one-time address, `http://127.0.0.1:<port>/abrir/...`, in its response. It is valid for 10 minutes, and `<port>` is the port you configured (37821 by default). Copy it into your browser. If it expires, run `/escritorio link` to get another one; that command only shows the address and opens nothing. On WSL, installing `wslu` (which provides `wslview`) is optional and makes the Windows browser open on its own.

## Whoever opens the office becomes the Project Manager

When you run `/escritorio` (or click "Open office"), the session becomes the project's **Project Manager**: it moves to the Project Manager's desk, gets the PM badge, and receives the role manual (orchestrate without implementing; open one Tech Lead per board card, at most 2 in parallel; bring decisions to the user). If another session is already the Project Manager, the plugin asks before switching; with no answer in 90 seconds, nothing changes.

- `/escritorio lt` turns promotion off and saves the project's preference (the command and the button stop promoting).
- `/escritorio gp` promotes again and clears the preference.
- The **Back to Tech Lead** button in the office panel also turns the role off; the manual disappears from the prompt.
- **PO (Product Owner):** the Project Manager opens the PO as a subsession, with the title "PO: ..." and a line containing only `[escritorio:papel=po]` in the brief (in any position). The plugin reads the line in the session's first prompt and marks the session as PO in the office (with its own badge, color, name tag, and Product desk). `/escritorio po` does the same in a session that is already open, and the panel has **Mark as PO** / **Back to Tech Lead**. A PO session that runs `/escritorio` or clicks "Open office" doesn't become the Project Manager; for that, use `/escritorio gp`.
- The app doesn't let the plugin rename the chat; the office shows the "Project Manager" role at the Project Manager's desk.

## Plugin tools

The plugin adds them through the `tool.list` hook (with `mcp: false` and a plain name), not through `$.tool.register` (#255). If they don't appear, the plugin logs it in the debug log and warns the office (event `plugin.aviso`).
Both tools are available to every agent, including background subagents.

### `PerguntarAoUsuario`

Parameters: `pergunta`, `opcoes`, `header`, `prazoSegundos`. Any agent can call it to ask the user and wait: the question appears in the glass room (next to the character that asked) and in the chat; the first answer wins. Default timeout of 10 minutes (maximum of 20); when it passes, it returns "sem resposta" (no answer). With the office closed, you get a toast and a Claude notification, and you answer in the chat dialog.

### `PedirDecisao`

Parameters: `pergunta`, `opcoes` (2 to 4, with a description), `recomendada`, `contexto`, `prazoSegundos`. It is how the Project Manager and the Tech Leads ask for a decision: it appears in the glass room and in the chat, and the first answer wins (default timeout of 15 minutes). In the terminal, the question and the decision appear in a plugin panel (buttons and a free-text field) that closes on its own when the office answers, as long as the terminal is 144 columns or wider; narrower, and on Desktop and the other surfaces, the native selector stays (it doesn't close on its own, a limitation of the host).

### "Waiting for the user"

The Claude Desktop "next step" box (`wrap_up` with `ask`) and a turn that ends with a question create a waiting request in the office. Answering there sends the text to the session as a message, and answering in the chat also closes the request.

## Permission: the card stays until the real decision

The office has 120 s to decide a permission in parallel with the app's dialog. The `next(e)` of the `PermissionRequest` hook returns immediately and empty (it only runs the settings hooks), and that is not a decision: the card stays open until a real signal (an office decision, the matching call settling in `tool.call`/`tool.run`, end of turn, or `next.signal`). After the 120 s, the hook returns empty, the app's dialog continues, and the card becomes "Approve in the Claude app" until the real signal. `ESCRITORIO_PERM_WAIT_MS` (50 to 600000, default 120000) shortens the wait, for testing.

## Warm cache while a subagent is running

When the main session waits for subagents, its prompt cache can expire (1 h TTL in the app). The plugin avoids that without depending on the model: if a subagent is alive (`$.agent.list()` with `taskStatus` `running` or `pending`) and the main session went `ESCRITORIO_KEEPALIVE_MIN` minutes with no request, it calls `$.model.fork` (without `effort`, without tools, without joining the conversation; no `prompt.submit`). The fork reads the cache and renews it. The office feed shows "♻️ Cache refreshed (Nk tokens read from cache)"; only an event with counts goes to the server, never the fork's text. In Demo (no server) nothing happens. If the app doesn't offer `model.fork`, the feature stays off and the feed warns once.

| Variable | Default | Effect |
| --- | --- | --- |
| `ESCRITORIO_KEEPALIVE_MIN` | `50` | minutes without a main-session request before renewing; accepts a fraction (`0.05` for testing); `0` turns it off |
| `ESCRITORIO_KEEPALIVE_MAX` | `6` | consecutive renewals without a real main-session request (about 5 h); the counter resets on every real request |

**Cost:** each renewal is a cache read (about 10% of the input price of the whole conversation) plus a minimal output, and it repeats up to `MAX`. That is much less than rewriting the cache after it expires (about 2× the input price), but it isn't free: with a large conversation, 6 renewals add up to the cost of several reads. In a session with a 5 min TTL (API key), the cache expires long before the default 50 minutes, so nothing is renewed and nothing is spent. The variables are read when the session starts.

## Reasoning in the feed

Live activity shows the model's reasoning ("💭 Reasoning", collapsed) when the model delivers it with text; it often comes back empty and then doesn't appear. The plugin reads only the local transcript, at the end of the turn, without calling the model.

## Permissions

The office's permission card has **Allow** and **Deny**; the first decision wins, whether from the office or from the chat. In auto, bypass, and dontAsk modes Claude Code itself decides, so there is no card.

## Opening sessions: only through the Claude app

The Claude app only accepts `mcp__ccd_session__start_session` in a turn that **started with the user typing in the app itself**. Text typed in the office (glass room instructions) enters the session through the plugin, and the app refuses it. Messages from other sessions and automatic events are refused too. Remote Control only changes the refusal message and, when it is on, also blocks the proposal card (the session "proposes" instead of opening, and the app doesn't show the card).

The plugin recognizes the refusal, and the office shows a notice in the lead's feed, a toast, and a permanent hint under the instruction field.

**What to do:**

- Type the request to open a session **in the Claude app**, not in the office.
- Optional: turn off "Connect new sessions to Remote Control" so the lead can show the proposal card.

None of this works around the app's protection: it is a rule of the app, and the plugin only warns.

### Questions through the office; opening sessions in the app (one click)

Questions and decisions still go through the office. **Opening a session** has its own notification: the "🚪 New session: approve in the app" card has no answer field and no Allow/Deny, and has the **Open in the Claude app** button, which opens the conversation of the session that asked. Outside the desktop app there is no link, and the card shows only "Approve in the Claude app". When the lead **proposes** the session in a card, the office says: "A new-session card is waiting for your click in the Claude app." Besides `start_session`, only `ExitPlanMode` stays app-only, with the same notice and the same button. The other `mcp__ccd_*` tools (such as `update_plan` and `wrap_up`) get Allow/Deny in the office.

## Updating from the office

In the live office, next to the `v<version>` badge, "new: X" and the **Update** button appear when there is a newer plugin version (the ↻ button checks again). Clicking opens a confirmation with what will run; nothing runs without it. After updating, restart the office server and run `/reload-plugins` (or open a new session).

## Agent profiles

The plugin ships 6 profiles in `agents/`, which become the `escritorio-agentes:office-*` types:

| Profile | Role | Model | Tools |
|---|---|---|---|
| `office-pesquisador` | research | Haiku | Read, Grep, Glob, WebFetch, WebSearch (no Edit/Write) |
| `office-arquiteto` | techlead | Opus | Read, Grep, Glob, WebFetch (no Edit/Write) |
| `office-dev-front` | frontend | Sonnet | Read, Grep, Glob, Edit, Write, Bash |
| `office-dev-back` | backend | Sonnet | Read, Grep, Glob, Edit, Write, Bash |
| `office-qa` | qa | Sonnet | Read, Grep, Glob, Bash (no Edit/Write) |
| `office-devops` | devops | Sonnet | Read, Grep, Glob, Edit, Write, Bash |

When the session starts, the plugin also lists the available profiles (the project's `.claude/agents/`, `~/.claude/agents/`, and the plugin's `agents/`) and sends them to the office (the **🎭 Cast** button, live only).
