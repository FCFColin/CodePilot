# CodePilot for VSCode

A VSCode extension that brings the [CodePilot](https://github.com/codepilot-ai/codepilot) AI coding assistant into VSCode. It spawns the `codepilot` CLI as a sidecar subprocess and exposes a Chat participant so you can converse with CodePilot directly from the VSCode Chat view.

> **Status:** Exploratory skeleton (P9-1). The extension assumes a future `codepilot sidecar --stdio` command exists in the CLI; the protocol is aligned with the existing Electron desktop sidecar.

## Features

- **Chat participant** `@codepilot` — stream AI replies into the VSCode Chat view.
  - `/explain` — explain the selected code.
  - `/fix` — fix issues in the selected code.
- **Sidecar lifecycle commands** — start / stop the `codepilot` sidecar from the Command Palette.
- **Send to Terminal** — quickly pipe a command into an integrated terminal.
- **Status bar** — shows sidecar state (`Ready` / `Starting…` / `Stopped` / `Error`).
- **Webview panel** — optional rich panel showing sidecar status.
- **Auto-restart** — the sidecar is automatically restarted (up to 3 times) after an unexpected crash.

## Prerequisites

- VSCode **1.90+** (Chat Participants API).
- The `codepilot` CLI installed and available on your `PATH`, **or** its absolute path configured via `codepilot.binaryPath`.

## Installation

### From source (development)

```bash
cd sdks/vscode
npm install            # or: bun install
npm run build          # tsc -p .
```

Then press <kbd>F5</kbd> in VSCode to launch an Extension Development Host with the extension loaded. See [Development](#development) below.

### Packaging for Marketplace

```bash
cd sdks/vscode
npm install
npm run package        # produces codepilot-vscode-0.1.0.vsix
```

Install the `.vsix`:

```bash
code --install-extension codepilot-vscode-0.1.0.vsix
```

## Usage

1. Open the Command Palette (<kbd>Ctrl/Cmd</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd>).
2. Run **CodePilot: Start** to spawn the sidecar.
3. Open the Chat view (<kbd>Ctrl/Cmd</kbd>+<kbd>Shift</kbd>+<kbd>I</kbd>) and type `@codepilot` followed by your question.
   - Use `@codepilot /explain` with a selection to explain code.
   - Use `@codepilot /fix` with a selection to fix issues.

The status bar item (bottom-right) reflects the current sidecar state. Click it to restart.

## Configuration

| Setting | Default | Description |
| --- | --- | --- |
| `codepilot.binaryPath` | `""` | Absolute path to the `codepilot` binary. When empty, the extension resolves `codepilot` from the system `PATH`. |
| `codepilot.autoStart` | `false` | Automatically start the sidecar when the extension activates. |
| `codepilot.maxRestarts` | `3` | Maximum automatic restarts after an unexpected sidecar crash. |
| `codepilot.requestTimeoutMs` | `30000` | Timeout (ms) for a single JSON-RPC request to the sidecar. |

## Architecture

```
VSCode Extension Host
  └── CodePilotClient  ──spawn──▶  codepilot sidecar --stdio
        │   stdin (NDJSON requests)        │
        │   stdout (NDJSON responses/events)
        ▼
  Chat participant / commands / status bar / webview
```

The extension communicates with the sidecar over **stdio using newline-delimited JSON (NDJSON)**. The message shapes (`SidecarRequest` / `SidecarResponse` / `SidecarEvent`) are identical to the Electron desktop sidecar (`packages/desktop/src/sidecar-client.ts`), so the same CLI sidecar implementation can serve both hosts.

| File | Responsibility |
| --- | --- |
| `src/extension.ts` | `activate()` / `deactivate()`; owns the controller. |
| `src/client.ts` | `CodePilotClient` — spawn, JSON-RPC, restart-on-crash. |
| `src/protocol.ts` | JSON-RPC message types & NDJSON helpers (aligned with sidecar). |
| `src/chat-provider.ts` | `@codepilot` Chat participant handler. |
| `src/commands.ts` | Command registration (start / stop / sendToTerminal / openWebview). |
| `src/statusBar.ts` | Status bar item. |
| `src/webview.ts` | Optional Webview panel. |
| `src/utils.ts` | Binary discovery & validation. |

## Development

```bash
cd sdks/vscode
npm install
npm run watch         # tsc --watch
```

Press <kbd>F5</kbd> to launch the Extension Development Host. The `vscode` module types are provided via an ambient declaration (`src/vscode-shim.d.ts`) so no `@types/vscode` install is required to compile; install `@types/vscode` for richer IntelliSense during development.

## License

MIT
