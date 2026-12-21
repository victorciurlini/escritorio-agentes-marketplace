[English](CHANGELOG.md) | [Português (Brasil)](CHANGELOG.pt-BR.md)

# Changelog

All notable changes to Office ("Escritório" is Portuguese for "office") are recorded in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project adopts [Semantic Versioning](https://semver.org/).
The version comes from `plugin/.claude-plugin/plugin.json`; releases use `node tools/release.mjs`.
Each release is recorded in both languages: this file and `CHANGELOG.pt-BR.md`.

## [Unreleased]

## [1.2.0] - 2026-12-21

Sessions get a name in the office, and a reply sent from the office is no longer lost without notice.

### Added
- **Session name on the character (V1-86, #317):** `/escritorio name <name>` (or `/office name <name>`) names the session in the office, and the character, the panel, and the toasts show it instead of "Lead xxxx". Without a name it shows the current one, and `--clear` goes back to the default. A session opened with a name in **New session** already starts with it, and the name survives a server restart (it is saved in `session-titles.json`).

### Fixed
- **Reply from the office lost without notice (V1-88, #319):** sometimes a reply or instruction sent from the office never reached the session, and the character stayed on the sofa with no notice. Now the plugin confirms that the session got the message, tries again if it is refused, and keeps the message check from getting stuck. If the session stays idle for 15 s without starting work on it, the session panel shows **⚠ Message not picked up by the session** with a **Resend** button.

## [1.1.0] - 2026-12-15

Office now speaks English: the interface, the plugin, the local server, and the documentation, with Portuguese still available. This version also fixes a Tech Lead that looked asleep while its subagents were still working.

### Added
- **Interface in English (V1-69 to V1-72, #287 to #290):** the 3D scene, the Demo, the panels, the toasts, and the activity feed. The browser tab follows your browser's language, and the **PT | EN** switch at the top right changes it.
- **Plugin in English (V1-74, #292):** everything the plugin shows you comes in English unless your language is Portuguese. The language comes from `ESCRITORIO_LANG`, then the file `~/.escritorio-agentes/idioma` (`pt` or `en`), then your system.
- **Server messages in English (V1-73, #291):** errors and notices from the Kanban board, the session launcher, and the updater follow the interface's language. The server's terminal output follows the plugin's language.
- **What Claude reads, in English (V1-75, #293):** with the plugin in English, the tool descriptions, the Project Manager manual, the answers sent back to agents, and the `/card` context are in English, and Claude is told to write to you in the language you use.
- **`/office` (V1-74, #292):** a new alias of `/escritorio` (if you already have a `/office`, yours wins). `/escritorio` also accepts `pm` and `tl`, and `/card` also accepts `none` and `unlink`.

### Changed
- **The product is called Office in English (V1-76, #294):** in Portuguese it is still Escritório de Agentes. The repository, plugin, and marketplace names, the `/escritorio` command, and the `~/.escritorio-agentes` folder do not change, so you update as usual.
- **Documentation in English first (V1-68, #286; V1-76, #294):** the main documents and the README images are now in English. Each document links to its Portuguese version.
- **`office-*` profiles written in English (V1-75, #293):** the six profiles are in English whatever the setting, and they reply in the language you write in.

### Fixed
- **Tech Lead asleep with subagents still working (V1-77, #299):** a subagent that stopped to wait for its own background command disappeared from the office, and its lead went to rest on the sofa. Now the subagent stays at its desk with ⏳ until the command finishes, and so does a lead that is waiting for its own command.

### Known limitations
- Outside auto mode, a subagent that has already delivered its work but left a process running keeps the ⏳ until that process ends, or for up to 120 minutes (#299).

## [1.0.2] - 2026-12-13

Visual fix for the island desks and a repository page with images.

### Fixed
- **Computer floating without a desk (V1-65, #279):** when an island got its 3rd agent, the desk disappeared and the computers hung in the air. Now the desk grows with the team, and the new computer and chair only appear after it reaches its place.

### Changed
- **README with images (V1-64, #278):** the repository page shows the office, the characters, the glass room, the Kanban board, the agent panel, the New session dialog, and the update notice. The images live only in the repository and are not part of the installed plugin.

## [1.0.1] - 2026-12-11

Fixes from the clean-install test on WSL.

### Fixed
- **`/escritorio` without a browser (WSL, Linux without a desktop) (V1-60, #269):** on WSL the plugin tries `wslview`, `cmd.exe`, `powershell.exe`, and `xdg-open`. If none opens, the response shows a one-time `/abrir/<ticket>` address (valid for 10 minutes, without the token) and the instructions, instead of failing with no output. `/escritorio link` generates a new address.
- **Terminal selector that wouldn't close (V1-61, #270):** in the Claude Code CLI, `PerguntarAoUsuario` and `PedirDecisao` open a panel from the plugin itself, which closes when the office answers or the timeout passes. If the terminal doesn't show the panel (fewer than 144 columns), the previous native selector stays. Claude Desktop doesn't change.
- **README with the configured port (V1-62, #271):** the commands to stop the server and to uninstall use the effective port (`ESCRITORIO_PORT`, then `~/.escritorio-agentes/porta`, then 37821), no longer the fixed 37821.

## [1.0.0] - 2026-12-09

First public version: the 3D office connected to real Claude Code sessions, distributed as a plugin through a marketplace.

### Added
- **Phase 2, live office:** local server (port 37821) and plugin that send real events from the sessions (tools, prompts, subagents, model). Questions (`AskUserQuestion`) and permissions become a conversation and an Allow/Deny card in the office, and the first answer wins. Instructions typed in the panel reach the session, including `/model` and `/compact`. The `PerguntarAoUsuario` tool lets subagents ask through the glass room. Server lifecycle (it exits with no sessions, several sessions per project), Project Manager role and area (#5 to #12, #41, #44, #46 to #48, #84, #85, #103, #110).
- **Kanban:** board synced with the GitHub Project (read, polling with backoff, dragging writes Status, Role, and Agent, a merged PR goes to Done). Card and agent link with focus in the 3D view, offline mode with an outbox, suggested move with the session, issue creation and editing, dynamic columns, assignee, Dev, QA, and development history on every card (#15, #20 to #28, #130, #131).
- **Agent profiles:** 6 `office-*` profiles in `plugin/agents/` with an optional installer, a research role and its own bench, tech lead and architect in the lead row, role resolution, panel and card with profile and model, available cast, and a pinned role for unknown profiles (#29 to #38).
- **Session launcher:** New session button (interactive), "opening" state with association by `session_id`, and ending from the office, clean or forced with confirmation. Windows only (#124 to #126).
- **First use with diagnostics:** the plugin warns about missing or old Node (minimum: Node 18), a port in use by another program, and a server that doesn't start. `/api/health` confirms the app name (#150).
- **Single version and release:** `GET /api/health` returns the version read from `plugin.json`; `tools/release.mjs` validates and assembles the contents of the distribution repository (#149).
- **Configurable port (V1-12, #159):** the local server's port follows a single rule in the server, the plugin, the launcher, and `tools/sync-pos-merge.mjs`: the `ESCRITORIO_PORT` variable, then the `~/.escritorio-agentes/porta` file, and finally the default 37821 (an integer from 1024 to 65535; an invalid value is ignored with a warning). The plugin starts the server on the resolved port, and the error messages cite the effective port and how to change it. If you configure nothing, you see no difference. The spike confirmed that `network.hosts` in `plugin.json` is only a declaration: an alternative port doesn't need to be declared.
- **PO (Product Owner) role in the office (V1-47, #224):** the PO's session appears as **PO**, with its own badge, lime color, "PO" on the chest, a name tag without a ★, a desk in the new Product area (3 desks; from the 4th PO on, a lead desk, still as PO), and its own panel, and it doesn't count toward the lead cap. The per-session role became a single mechanism (`manager` | `po` | `lead`): `POST /api/sessions/:id/role` and `session.start` accept `po`, POs persist in `session-roles.json`, and `roles.json` stays the same. The plugin identifies the PO by the `[escritorio:papel=po]` line in the first prompt (the Project Manager's manual teaches it to include it), by `/escritorio po`, or by the panel's "Mark as PO" button.
- **Whoever opens the office becomes the Project Manager (V1-16, #173):** `/escritorio` and the 🏢 button promote the session to Project Manager and deliver the role manual. If there is already a Project Manager, the plugin asks before switching. `/escritorio lt` and `/escritorio gp` turn the project's preference off and on.
- **Decisions tab and decision pop-up (V1-19, #179):** the glass room's pending requests are listed in the 🙋 Decisions tab.
- **Notice when the app refuses to open a session (V1-25, #194):** the office explains the refusal and shows the "🚪 New session: approve in the app" card with the "Open in the Claude app" button.
- **End-user README (V1-5, #152):** requirements, installation, updating, usage, troubleshooting, full uninstall, and known limitations. The development content moved to `CONTRIBUTING.md`.
- **Update the plugin from the office (V1-21, #181):** `GET /api/versao/nova` (semver check with a 1 h cache) and `POST /api/versao/atualizar` (fixed `marketplace` and `dev` actions, one at a time, with a timeout). The UI shows "new: X", the Update button with confirmation, and the check-now button.
- **Every interaction request goes to the glass room (V1-18, #178):** new `PedirDecisao` tool (2 to 4 options with a description, recommended, context, and free text) for the Project Manager and the Tech Leads, and the "waiting for the user" notice (`kind: 'waiting'`) when the Claude Desktop next-step box (`wrap_up`) or an end of turn with a question leaves the session idle. The server accepts `decision` and `waiting` in `POST /api/questions`; answering a `waiting` request in the office becomes an instruction for the session. Contract in `docs/CONTRACT-v2.md` §1.5.
- **Visible plugin version (V1-20, #180):** `GET /api/versao` (version in use, channel, and the version registered by Claude Code) and a `v<version>` badge in the live office, with a warning when the registry diverges.
- **Model and effort in the launcher (V1-57, #256):** the "➕ New session" form gets the Model and Effort selectors, which start at "Claude default" and remember the last choice.
- **Conversation in Live activity (V1-34, #211):** the feed shows the agent's narration between tools and the final answer of the turn, with consecutive commands collapsed. The text is not written to a log or to disk.
- **Reasoning in the feed (V1-35, #212):** the agent's reasoning appears as "💭 Reasoning", always collapsed, when the model delivers it with text.
- **Lead's warm cache (V1-37, #214):** while a subagent runs, the plugin renews the lead's cache every 50 min (up to 6 times; `0` turns it off) and the feed shows "♻️ Cache refreshed".
- **Inactive lead (V1-38, #215):** a lead linked to a board card, idle and with no subagent, gets the "inactive" badge and warns the Project Manager once (timeout in `ESCRITORIO_PARADO_SEG`, default 120 s).

### Changed
- **Performance:** 3D rendering CPU time down from about 22 ms to the 5 ms per frame target, with an fps meter, a 30 fps cap, idle mode and pause with a hidden tab, shadows on demand, CSS2D labels only when something changes, static geometry merged by material, and characters with fewer meshes (#56 to #63).
- Three.js now comes embedded in the office's HTML instead of the CDN, with the license in `NOTICE` (#154).
- The `plugin/server/` and `plugin/office/` copies are versioned and checked by a test; `sync-plugin` also copies `plugin/agents/` (#13, #14, #137).
- **Performance with 24 to 30 agents (V1-11, #158):** each character became a single body with a skeleton (1 draw call and 1 shadow caster instead of ~12 and 4), the contact shadows of all agents became a single `InstancedMesh`, clicking an agent uses one box per bone, the mug, effects, and halo are only in the scene when they appear, double-sided transparent materials use a single pass, and CSS2D no longer recomputes the scene's matrices. With 24 agents the draw calls drop from 619 to ~280 and the frame time drops ~35%. With more than 16 agents the shadow is recomputed at 7.5 Hz (it was 15) and the monitor screens animate at 4 Hz (it was 7); the lead chair's seat became a single mesh. To measure, `#demo&perf&agentes=N` (measurement only) creates N agents in Demo.
- **Lean package (V1-13, #160):** the published package doesn't include tests, `tsconfig.json`, or the POC page; `/escritorio-poc` only exists with `ESCRITORIO_DEV=1`.
- **Only `start_session` and `ExitPlanMode` stay app-only (V1-28, #201):** the other `mcp__ccd_*` tools (such as `update_plan` and `wrap_up`) are decided with Allow/Deny in the office.
- **Waiting with an hourglass (V1-23, #188):** whoever waits for work in progress stays at the desk with ⏳, and the lead and the Project Manager no longer go to the sofa.
- **LF line endings (V1-17, #175):** `.gitattributes` fixes LF in the index and on disk, and `dev/eol-test.mjs` guards the rule.
- **Kanban: clicking opens the detail (V1-52, #238):** clicking a card always opens its details, with the PR link; going to the lead became the "Go to the lead" button in the detail.
- **Kanban: In Progress, Review, and Done require a lead and a Dev (V1-40, #217):** when the Project has these fields, dragging and the automatic move refuse the change without `LT responsável` (lead) and `Dev` (exceptions: the `epico` and `sem-dev` labels and an issue closed as `not planned`).

### Fixed
- A session opened from the app was assigned to the spare folder's project, and the live office hid sessions beyond 3 leads (#79, #80).
- The chat's quick options released the agent without confirmation, and permission requests were diverted to the browser even when the permission mode would approve them (#2, #10).
- The GitHub board lost its link after the server restarted (#71).
- Resizing to a narrower aspect ratio didn't reframe the overview (#1).
- The permission card got a real deadline (`expiresAt`), and a pending permission no longer disappears when a question arrives on the same agent (#84, #85).
- **Kanban: a card that left Review doesn't come back on its own (K7):** a card moved out of Review to another column (for example, sent back to In Progress after a rejection) is held: the open-PR trigger neither takes it back to Review nor suggests it, even after the 10 min freeze and a server restart. It is released when it is seen again in Review or Done.
- A `wrap_up` question answered in the chat stayed open in the office; now it closes (V1-29, #202).
- Allowing a permission in the office made `start_session` fail; now the "Approve in the Claude app" notice appears without Allow/Deny (V1-24, #189).
- Subagents disappeared from the office after the server restarted, and the lead waiting for the team appeared on the sofa (V1-22, #182).
- The published package cited the private repository; now it only cites the public marketplace (V1-26, #198).
- The plugin's tools didn't load in some sessions ("listing their tools failed"): tool registration now comes before the commands, and each registration has its own failure handling.
- Characters had been walking with stiff bodies since the performance optimization: the skeleton now updates on every frame (V1-54, #253).
- The permission request vanished from the office the moment it was made; now the card stays until the real decision (V1-55, #254).
- A subagent stopped by the user (Stop) stayed in the office as working; now it leaves within a few seconds (V1-58, #258).
- A subagent waiting for a background task disappeared from the office and the lead was marked inactive (V1-53, #247).
- "Compact with focus" failed in the app's sessions; now it uses the app's path and the button became an icon, disabled with an explanation when the host doesn't compact (V1-30, #206).

### Security
- **Security and privacy review (V1-6, #153):** the plugin's `live-*.html`/`poc-*.html` launcher is now rewritten without the token 60 s after opening the browser, and activation cleans up the ones left over. Outside Windows, the data folder has `0700` and the token and the Kanban files have `0600`, including when they already existed. New `SECURITY.md` (reporting through private vulnerability reporting) and `PRIVACIDADE.md`, both in the distribution package, and the README recommends the minimum scope for the Kanban token.

[Unreleased]: https://github.com/victorciurlini/escritorio-agentes-marketplace/compare/v1.2.0...HEAD
[1.2.0]: https://github.com/victorciurlini/escritorio-agentes-marketplace/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/victorciurlini/escritorio-agentes-marketplace/compare/v1.0.2...v1.1.0
[1.0.2]: https://github.com/victorciurlini/escritorio-agentes-marketplace/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/victorciurlini/escritorio-agentes-marketplace/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/victorciurlini/escritorio-agentes-marketplace/releases/tag/v1.0.0
