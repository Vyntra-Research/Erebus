# Erebus

Erebus is a local research harness for offensive security work. It wraps Codex, OpenCode, and Claude with a research-oriented UI, durable thread and project history, co-agents, an independent Judge, web capture, and isolated microVMs. It began as a fork of T3 Code; keep the inherited contracts working while removing inherited complexity that does not serve research.

Current release: Windows and x64 Linux desktops with local Codex, OpenCode, and Claude. Apple Silicon macOS has an unsigned arm64 disk image in beta releases and builds from source; it has no update channel. Mobile, relay, the hosted app, and other provider adapters remain in the tree as dormant code.

## Rules

1. **Public repo.** No credentials, private research data, unpublished findings, internal paths, or planning notes. User-facing docs describe the product, not our process.
2. **Isolated state.** Erebus owns its data directory and the provider homes. Never point a test or dev server at a live install (`~/.erebus`, `~/.codex`), and never edit a live SQLite database or state file.
3. **Portable history.** Threads and projects are portable. Only the workspace path is machine-local. Sync moves content and organization, never host paths, and it has one model.
4. **Fix causes.** Fix at the boundary that owns the problem. Prefer deleting code to adding a flag. Do not keep compatibility shims for old inconsistent states; repair the data explicitly when it matters.
5. **Performance is visible.** Long tasks must not freeze the UI. Audit WebSocket payloads, list rendering, re-renders, and background work. A spinner that lies is a bug.
6. **No inherited ceremony.** Do not reproduce T3 Code abstractions, process, or tooling unless it solves a current problem. Compatibility identifiers (`T3CODE_*`, `.t3`, `@t3tools/*`) stay until a deliberate migration.

## Surfaces

A behavior is done when it works everywhere it is reachable:

- Chat and composer, sidebar, command palette, settings, keybindings.
- Web and desktop. Mobile is dormant; keep the shared contract compiling.
- Codex, OpenCode, and Claude. Cursor and Grok are dormant. Erebus never runs, captures, or stores a Claude.ai sign-in: the user signs in with Claude Code's own `claude auth login`.
- Thread Sync: pull, push, conflicts, projects, archive and settled state.
- Modules and updates; web capture, browser sessions, extension; microVMs and Computer Use; personas and skills; Judge and Argos.
- Docs: user behavior in `docs/user/`, architecture in `docs/internals/`, runbooks in `docs/operations/`.

## Safety

- Never kill by name or pattern. Kill only a PID captured at spawn, or the owner of your port after confirming its working directory. On Windows use `Get-NetTCPConnection` and `Get-Process`; on Linux use `ss` and `/proc`; on macOS use `lsof -nP -iTCP:<port> -sTCP:LISTEN` and `lsof -p <pid> -a -d cwd`.
- Never start a dev server against a live profile. Copy consistent snapshots in, never out, and never through symlinks.
- Before a recursive delete, resolve the exact absolute target, confirm it is inside the intended task directory, and check for links or reparse points. Delete one literal path per command.
- Host Computer Use needs an explicit user request. MicroVM and browser-lab control is free inside its isolated guest.

## Dev

- `vp i` installs. `vp run dev` starts server and web; desktop runs from its own package. Read the real ports from the `[dev-runner]` line.
- In a worktree, state defaults to the gitignored `.t3`. Use `--home-dir` for an isolated profile. Never borrow the installed app's data.
- Hand over the pairing URL with its token, not the bare origin. The web app needs pairing; the desktop dev does not.
- Stop only what you started, by tracked PID. Restart the whole desktop after changing main-process code or native binaries.

## Test data

An empty database proves little. Snapshot real data into the dev profile with `VACUUM INTO`; copy attachments and workspaces only when the flow needs them. A plain copy is safe only with no writer open, and it must include `-wal` and `-shm`. Web capture data lives in `<workspace>\.erebus\web`, not in `state.sqlite`.

## Verification

- `pnpm test` is the cross-platform smoke suite. Use `vp test run <files>` for a focused area. `pnpm test:full` is the Linux-only deep suite.
- Test outcomes and valid states, not implementation pieces. No tests for prompt wording, tool names, generated schemas, CSS copy, or one assertion per historical bug. A regression test earns its place only when the same failure can return silently through an unrelated change.
- Every test must pass on Windows and Linux. No assumptions about path separators, locale, PIDs, symlinks, CRLF, or admin rights.
- Wait on receipts and worker drains, never on sleeps. A test that needs a timeout is wrong.
- Do not debug CI by pushing repeatedly. Run the same gate locally first; CI owns the final gate, not the discovery.
- UI changes get one integrated pass in the app when requested. Subagents do not start dev servers.

## Releases

- `main` is the only development line and always holds the latest code.
- `beta` and `stable` are release pointers advanced by the workflow after CI, installers, and the GitHub release succeed. Do not merge features into them.
- A release needs the package version bumped and a matching `CHANGELOG.md` section. The workflow creates the tag.
- PRs get a conventional title, one concern, and a short problem/fix description. Open one only when asked.

## Code map

- `apps/server` — WebSocket, orchestration, providers, persistence, research, web runtime supervision, microVMs. Effect-heavy; read `.repos/effect-smol/LLMS.md` before writing Effect code.
- `apps/web` — React/Vite UI. `apps/desktop` wraps it with Electron. `apps/mobile` is dormant.
- `packages/contracts` — wire schemas and small derived helpers. Change here and every client follows.
- `packages/client-runtime` — shared client logic. `packages/shared` — runtime utilities.
- `native/` — Rust sidecars for computer use, web capture, and the resource monitor.
- `.agents/skills` — native research skills.
- `scripts/`, `packaging/`, `release/` — dev runner, packaging, release metadata.
- `.repos/` — vendored read-only references. Never edit or import from them.

## Glossary

- **agent** — the model runtime the user directs. Codex, OpenCode, and Claude are supported.
- **provider** — an adapter that translates a runtime into Erebus events.
- **project** — a portable folder for organizing threads. Its local workspace link is optional and machine-local.
- **workspace** — the filesystem directory a project or standalone thread runs in. Standalone threads get a managed workspace.
- **thread** — durable conversation and work history. It may belong to a project or stand alone.
- **turn** — one user-to-agent cycle. It ends when the provider session leaves `running`.
- **co-agent** — a bounded child thread with its own runtime and a handback to the parent.
- **skill** — an optional method loaded when it improves the current decision. It is not a contract.
- **persona** — the stable voice and judgment preset the server injects.
- **Judge** — independent review of submitted findings. It does not change scope.
- **Argos** — durable knowledge graph. It does not own the research method.
- **Erebus home** — the application data directory (`userdata`). Dev profiles and standalone workspaces live beside it as configured.

## Taste

- Complexity belongs at the adapter boundary. Orchestration stays pure; UI stays dumb.
- Inferred types over annotations. `any` is the enemy.
- Comments describe how something is used, not every line.
- Prefer the smallest model that makes correct behavior unsurprising. Delete before adding.
- If a rule here fights the task, say so and get a human decision.
