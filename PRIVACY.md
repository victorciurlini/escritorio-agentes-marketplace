[English](PRIVACY.md) | [Português (Brasil)](PRIVACIDADE.md)

# Privacy

Office ("Escritório" is Portuguese for "office") runs on your machine. This document says what it writes to disk, what it keeps only in memory, and what leaves the computer. Everything was checked against the code of this version.

## What is written to disk

The folder is `~/.escritorio-agentes/` (or the one the `ESCRITORIO_DIR` variable points to). Nothing here expires on its own: **everything stays until you delete it**. Outside Windows, the folder is created with `0700` and the token and the data files with `0600`.

| File | Contents |
|---|---|
| `token` | The access token for the local server (64 hexadecimal characters, generated on first run). Whoever has it controls your sessions, so don't share it. |
| `roles.json` | Which session is each project's Project Manager (project key and session id). |
| `profile-roles.json` | The role you pinned for each agent profile. |
| `cwds.json` | Up to 5 working folders per project (the most recent), used to find the Kanban repository after the server restarts. |
| `projects.json` | The GitHub Project linked to each project (owner, type, number, repository) or the choice to use only the local board, and the preference to move cards automatically. |
| `boards/<key>.json` | Each project's Kanban cache. It holds the link to the Project and the field ids; the columns and options; the cards (title, column, status, role, agent, lead, Dev, QA, assignees, type, number, address, repository, state, labels, and linked PRs); the local cards, with the description (up to 2000 characters); the link between session and card; the hidden cards; the PRs already seen as merged; the queue of pending writes (move, role, agent); and the offline state. |
| `backups/` | Only exists if you run `tools/sync-plugin.mjs` (a development sync): a copy of the plugin's previous folder, in `backups/plugin-<date>/`. Users of the installed plugin don't have this folder. |

The server does not write prompts, events, questions, or instructions to disk.

## What stays only in the server's memory

- The last 5 prompts of each session, cut at 8000 characters, and the subagents' prompts, cut at 16000.
- Recent events (tools, sessions, agents), at most 500 per project, and up to 60 agents per session.
- The agent's conversation (the narration between tools and the final answer of each turn), cut at 2000 characters, at most 150 messages per project, separate from the events. The plugin reads it from the session's local transcript, without calling the model, and the text only goes to the local server; it never goes to a log or to disk.
- Pending questions, permissions, and instructions. Each question expires within 24 hours.

All of this is lost when the server stops, including when it exits on its own for being idle (by default, after 60 minutes with no live sessions and no open browsers; the `ESCRITORIO_IDLE_EXIT_MIN` variable changes that period).

## Launcher files in the plugin

The `/escritorio` command writes an HTML shortcut to `offices/` inside the installed plugin's folder. The live shortcut (`live-<project>.html`) carries the token in the address, after the `#`. About 60 seconds after opening the browser, the plugin rewrites that same file without the token, and with every new session it cleans up the old shortcuts that are left. The Demo mode shortcut (`<project>.html`) never carries a token.

## In the browser

- The tab's `sessionStorage`: holds the token while the tab is open, under the key `esc-token`. Closing the tab erases it. The page also removes `#token=` from the address as soon as it reads it.
- `localStorage`: holds the office's furniture layout (key `escritorio-agentes.layout.v1`, one per project). It has no token and no session content.

## What leaves the machine

The server only accepts connections from `127.0.0.1`. It makes two outbound calls, both over HTTPS:

1. **`api.github.com` (GraphQL), for the Kanban board.** The server uses the `gh` credential (`gh auth token`) or the `ESCRITORIO_GH_TOKEN` variable, and sends it only in the `Authorization` header to GitHub. Periodic sync only runs while an office is open (every 30 seconds) or a session is live (every 2 minutes); with neither, it pauses. It needs a credential and a repository with `origin` on GitHub (or a Project you chose). Discovery reads the `origin` remote with `git` on your machine and asks GitHub which Projects the repository has. Once linked, the server reads the Project (fields, cards, comments, and issue descriptions) and writes to GitHub what you do on the board: move a card, change role and agent, create and edit issues, and reorder. The server sends GitHub: owner, repository, Project number, card and field ids, the title and description of issues you create or edit, and the value of the fields you change. Without a credential, or with `ESCRITORIO_GH_OFF=1`, none of this happens and the board stays local.
2. **`raw.githubusercontent.com`, for the version check.** The server downloads `plugin.json` from the distribution repository to compare versions. The live office triggers the check when the page opens, and again when you click to check. The result is cached for 1 hour. This reveals your IP address to GitHub. To turn it off, set `ESCRITORIO_FONTE_VERSAO=nenhuma`. When installed from a clone (the dev channel), the version comes from a local folder, with no network.

There is no CDN: Three.js is embedded in the page. There is no telemetry or analytics, and nothing is sent to any server run by this project. The prompts and the answers of the sessions only pass through the Claude Code you already use.

## How to delete everything

1. Stop the server (or wait for it to exit when idle).
2. Delete the `~/.escritorio-agentes/` folder. This removes the token, the roles, the remembered folders, the links, the cached boards, and the backups. A new token is generated on the next run.
3. If you want, delete the `offices/` shortcuts from the plugin's folder and the browser's `localStorage` (furniture layout) for `127.0.0.1:37821`.
4. To uninstall the plugin: `claude plugin uninstall escritorio-agentes@escritorio-agentes`.
