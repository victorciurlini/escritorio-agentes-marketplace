[English](SECURITY.md) | [Português (Brasil)](SECURITY.pt-BR.md)

# Security policy

## How to report a vulnerability

Use GitHub's *private vulnerability reporting* on the `victorciurlini/escritorio-agentes-marketplace` repository: open the **Security** tab, click **Report a vulnerability**, and describe the problem. There is no reporting by email.

Don't publish the details of a vulnerability in a public issue, PR, or discussion. If you can, include the plugin version, the operating system, the steps to reproduce, and the impact. Never include your token or the contents of the `~/.escritorio-agentes/` folder in the report.

## Supported versions

Only the latest 1.x version receives security fixes. Update before reporting, to make sure the problem still exists.

## What is in scope

- the local server (`plugin/server/`);
- the Claude Code plugin (`plugin/`);
- the office page (`plugin/office/`).

Out of scope: flaws in Claude Code, Node.js, the browser, or GitHub themselves, and attacks that already require full control of the user's account on the computer.

## Security model

- **`127.0.0.1` only.** The server listens only on the loopback interface, on port 37821.
- **Host and Origin.** The `Host` header must be the server's own (`127.0.0.1` or `localhost` with the port), which blocks DNS rebinding. An `Origin`, when present, must be the server's own, so other pages and `null` are rejected. The check applies to every route.
- **Bearer token.** Every `/api/*` route requires `Authorization: Bearer <token>`, compared in constant time. The only exception is `GET /api/health`, which returns just the name, version, port, and the ability to launch terminals, with no session data. Bodies above 256 KB get a 413 response.
- **Token only in the fragment.** The token goes in the address's `#token=`, which the browser doesn't send to the server or to logs. The page keeps it only in the tab's `sessionStorage` and removes the fragment from the address. In HTTP calls, it goes only in a header, never in a query URL.
- **Token file.** It lives at `~/.escritorio-agentes/token`, with `0600` permissions (and the folder with `0700`) outside Windows. The server never prints the value.
- **Launcher files.** The shortcut that opens the office carries the token in plain text in its HTML. The plugin rewrites it without the token about 60 seconds after opening the browser and cleans up old ones on activation. The Demo mode shortcut carries no token.
- **Session launching (Windows).** The working folder comes only from the list of already known folders, never from the request body. The name and the prompt go through strict validation, the limit is one launch every 5 seconds per project, and ending a process requires confirmation and only affects a process the server itself opened.
- **Plugin update.** It only accepts actions from a fixed list; no value from the request becomes a command argument.

The details of what is written to disk and what leaves the machine are in [PRIVACY.md](PRIVACY.md).
