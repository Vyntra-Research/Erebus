# Changelog

## 3.0.0-beta.6 - 2026-12-31

### Fixed

- Native Codex subagents now keep the parent thread's Daybreak choice after the child thread is evicted and reloaded. Erebus saves the choice on each subagent thread as it registers and at spawn, and updates existing children when the parent's Daybreak setting changes, so goal-triggered follow-ups still send the selected access program instead of failing with `cyberPolicy`.

## 3.0.0-beta.5 - 2026-12-30

### Fixed

- Editing a message now keeps the thread's model selection and Codex options, including Daybreak, reasoning effort, and service tier, on the forked turn instead of falling back to provider defaults.
- Automatic Codex goal continuations now keep Daybreak: Erebus runs Codex through the first-party `openai` provider with the request gateway as its base URL, saves the thread's Daybreak choice, and enables Daybreak propagation for automatic and queued turns. Existing threads persisted with the old `erebus_router` provider migrate to the first-party provider by fork when resumed, preserving history, goals, and dynamic tools.
- The Codex request gateway now accepts the first-party provider's ChatGPT bearer token and answers WebSocket upgrade attempts with HTTP 426 so Codex falls back to HTTP immediately instead of retrying the failed upgrade.
- Agent instructions now direct Argos knowledge-graph work through the Argos MCP tools instead of shelling out to the `argos` CLI, including discovery of deferred MCP tools in Codex Code Mode.

## 3.0.0-beta.4 - 2026-12-25

### Added

- The independent Judge now lets Codex evaluator models that advertise Daybreak use Daybreak mode. A new Judge Daybreak setting passes the explicit `daybreak_blue` access program to the Judge's `codex exec` review, alongside the configured model and reasoning effort.

## 3.0.0-beta.3 - 2026-12-23

### Fixed

- Judge follow-up turns now keep the thread's model selection and Codex options, so settings such as Daybreak, reasoning effort, and service tier apply to the turn delivered after a Judge verdict instead of falling back to provider defaults.

## 3.0.0-beta.2 - 2026-12-22

### Fixed

- Codex requests sent through the Erebus request gateway now declare the `cyber_access_programs` capability, so explicit Daybreak selections such as Daybreak Blue on GPT-6-Astra and the Sol models reach the Responses API instead of being dropped for the custom gateway provider.

## 3.0.0-beta.1 - 2026-12-22

### Added

- **Operations Pipeline**: define durable operation presets with an overall objective, heuristics, strategy, allowed resources, and an ordered map of stages with descriptive goals, instructions, exit criteria, and pre-start gates.
- The new **Operations** dashboard is a node canvas: a preset library, draggable ordered stage cards with live run-state rings, pan/zoom controls, minimap, and a tabbed inspector for operation doctrine, resources, stage contracts, and run progress with pause, resume, retry, abort, and thread links. Operations is reachable directly from the sidebar and command palette.
- Activate an operation in a thread with `/op <preset> [brief]` (the slash menu lists presets). The coordinator receives the operation contract and current stage on every turn through the persistent developer instructions.
- Coordinators end running turns with explicit `operations.deliver` or `operations.report_status` (blocked or failed) tool calls. A turn without an explicit status gets one correction turn and then pauses with `delivery_missing`; stages advance only after the turn settles normally.
- Stopping the thread, a provider crash, or a server restart pauses the active operation; resume is explicit. Gates pause before crossing into a stage and can be toggled on pending stages while an operation runs.
- The chat composer shows a live operation bar with pause, resume, continue, retry, abort, and panel controls. The Operation right-panel surface shows the pipeline map, deliveries and evidence, pending-stage editing, gate toggles, and operator notes. Run milestones appear in the thread timeline.
- Resource policy applies the operation's runtime mode to the thread while active and rejects co-agent, swarm, and research tool calls outside the allowed surfaces. Other Erebus surfaces are restricted by the coordinator contract instructions.

### Changed

- Provider tool catalog version bumped so new Codex sessions receive the operations namespace and older resumed Codex sessions use the MCP fallback for the same tools. OpenCode and Claude receive the tools through the existing Erebus control MCP server.

## 2.1.3 - 2026-12-21

### Fixed

- Closing to the tray now finishes the native close event before hiding the window, keeping hide and activation work out of the native close dispatch. Repeated close requests share one pending hide, and quitting, disabling close-to-tray, or destroying the window prevents a queued hide from running afterward.

## 2.1.2 - 2026-12-20

### Fixed

- Restored automatic approval review for Codex structured Judge reviews while keeping live web source verification enabled. Codex 0.174+ runs `codex exec` non-interactively; without automatic review, tool approvals under a human reviewer fail with `CreateProcess: approval request failed` and the Judge returns `reviewBlocked` before it can read the submitted artifacts or verify external sources.

## 2.1.1 - 2026-12-19

### Changed

- Research agents now treat Argos as fundamental research memory by default: search before starting or resuming a research line for existing context, dedupe, and historical intel, and proactively record durable new target facts, corrections, negative results, relations, and conclusions without waiting for the user to ask.
- The independent Judge can now perform read-only source verification using external documentation and public web sources to check the factual accuracy, documented behavior, versions, scope, advisories, and gaps of a submitted finding. It still does not execute the PoC, perform fresh practical validation, search the wider source tree, or complete missing exploit proof for the submitter, and it records the external sources it relied on.

## 2.1.0 - 2026-12-19

### Added

- Git-backed Argos collaboration in **Settings -> Collaboration**. Manage multiple repository profiles, each with its own repository URL, unique member identifier, and local `.argos` workspaces; profile edits stay local until you click **Save changes**. Each configured workspace links to a repository folder under `members/<memberId>/bases/<folder>/` and lists the remote base IDs (`<memberId>/<folder>`) whose read-only results join its Argos context; unconfigured workspaces stay local. Erebus syncs saved enabled profiles periodically and on demand, pulls peer bases into read-only snapshots isolated per repository profile, and adds associated peer results to Argos read tools in a separate bounded `collaboration` section with `collab:<memberId>:<baseKey>:<nodeId>` IDs. Write tools only change local bases.

## 2.0.0 - 2026-12-15

### Added

- Claude is a supported provider alongside Codex and OpenCode. Install Claude Code, sign in with `claude auth login` into an isolated Erebus profile, and use Claude for research, the managed Argos graph, co-agents, swarms, and independent Judge reviews.
- Agent-controlled browser sessions with HTTP, WebSocket, replay, scope, annotation, and site-map tools, plus installable Chromium and Firefox extensions for controlling selected real-browser tabs.
- Persistent local microVMs for isolated builds, fuzzing, services, and exploit tests, including desktop microVMs with a live noVNC desktop and Computer Use inside the guest. Host Computer Use is available on Windows and macOS.
- Swarm explorers: read-only batches that distribute tasks atomically, deliver compact signals to the coordinator, and appear in the timeline and Agents panel, with lifecycle controls and separate model and size settings.
- Portable project folders with optional machine-local workspaces. Thread Sync moves project identity, thread membership, archive, and settled state without host paths.
- Managed SecretHound, Katana, and Subfinder web research modules, Obsidian map export, a bounded capture full-text index, and focused offensive research skills.
- Per-model provider input limits, message editing via fork, full-history thread forks rebuilt from the last context compaction, and a taskbar or dock indicator for completed chat turns.
- OpenCode subagents appear in the chat and Agents panel, and OpenCode and Claude sessions use the managed Argos tools.
- Unsigned Apple Silicon macOS builds with a global update prompt. On macOS the installer downloads to Downloads and opens for manual installation, while Windows and Linux keep in-place updates.

### Changed

- Research policy requires a concrete paid impact and boundary before probing or submitting. The Judge recognizes economic impact including billing, quota, paywall, and entitlement bypass; reserves `rejected` for high-confidence false positives; requests revision for missing proof; and treats CVEs, advisories, and patches as historical precedent rather than duplicate proof.
- Co-agents default to the main agent's model or a configured child model, and the maximum direct co-agents and swarm settings are configurable. Delegation guidance keeps co-agents, provider-native subagents, and read-only swarm explorers distinct.
- Web capture data lives under `.erebus/web` in the active workspace and is shared by the parent thread and co-agents that use that workspace.
- Tool outputs are retained as bounded work-log receipts; offscreen previews suspend when hidden; an unresponsive renderer reloads the web UI without restarting the backend.
- Claude sessions disable Claude Code hooks and use only Erebus-provided MCP servers, with Claude.ai connectors off by default. Browser extension sessions are control-only until a capture is armed.

### Fixed

- Swarm deliveries reach the coordinator immediately while its turn runs, and closed batches stop cleanly. Read-only Codex and OpenCode sessions keep the managed Argos read tools.
- OpenCode turn reconciliation, duplicate replies, permissions, compaction, reasoning preservation, and live delivery were stabilized across sessions.
- Interrupting a turn settles the session back to ready, and co-agent and swarm explorer turns no longer light the taskbar or dock completion indicator.
- Skill, compaction, portable project folder, Thread Sync export and import, standalone workspace cleanup, browser session import, and microVM lifecycle and removal issues were fixed across providers and platforms.

## 2.0.0-beta.71 - 2026-12-15

### Fixed

- Co-agent and swarm explorer turns no longer light the taskbar or dock completion indicator. Parent-thread completions still notify normally, including when a child finishes in the same snapshot.

## 2.0.0-beta.70 - 2026-12-13

### Added

- A global update prompt appears when a newer release is available, with a direct Download action and a follow-up prompt when the installer is ready. The sidebar update button remains available after dismissing it.

### Fixed

- The unsigned macOS build now checks GitHub Releases on the selected update track instead of leaving updates disabled. Downloading saves the macOS disk image to your Downloads folder, tells you the exact path, and opens it so you can drag Erebus to Applications. Windows and Linux keep in-place installation.

## 2.0.0-beta.69 - 2026-12-12

### Fixed

- Swarm delivery signals reach the coordinator immediately, including while its turn is still running, instead of waiting for the turn to end. The signal stays a short pointer to `swarm.collect`, so the full results never flood the coordinator's context.
- The thread timeline shows swarm delivery, collection, crash, and blocked status lines as they happen, under a Swarm label with its own icon. The Agents panel keeps the per-explorer detail.

## 2.0.0-beta.68 - 2026-12-12

### Changed

- The independent Judge recognizes concrete target-owned economic impact, including billing, quota, paywall, and entitlement bypass at scale, without requiring a CIA effect or a captured billing transaction. `rejected` is reserved for high-confidence false positives; missing proof now returns `revisionRequired`.
- Research agents and the Judge treat CVEs, advisories, issues, changelogs, and public patches as historical intel and precedent, never duplicate proof by themselves. They can strengthen a case as a known class or variant; dedupe still requires the exact root cause, mechanism, boundary, deployment, and fix.

## 2.0.0-beta.67 - 2026-12-12

### Added

- OpenCode subagents now appear in the chat and the Agents panel. While a turn runs, Erebus mirrors OpenCode's child-agent jobs into the shared task lifecycle, so the spawn CTA and Agents surface show each subagent's role, description, and running, idle, or failed state. Older OpenCode servers without the experimental job API keep working without the indicator.

## 2.0.0-beta.66 - 2026-12-12

### Added

- Claude can run the independent Judge. Settings ÔåÆ Research lists Claude models with their reasoning effort, and structured reviews read only the finding and PoC with Read, Grep, and Glob, without MCP servers.
- Claude sessions use the managed Argos knowledge graph. Erebus installs the Argos Claude plugin and registers the same stdio MCP server used by Codex and OpenCode; read-only swarm explorers are limited to the Argos read tools.

### Fixed

- Claude sessions see every `t3-code` tool again. Tools with no input and the `microvm_desktop`/`microvm_job` inputs now emit a top-level object schema instead of a union that Claude Code rejected as a whole `tools/list` response.
- The macOS host Computer Use runtime now runs from a copy outside the app bundle, so it inherits Erebus's Accessibility and Screen Recording grants. The app ships it in `Contents/Helpers` and opens the matching privacy pane when access is missing.

## 2.0.0-beta.65 - 2026-12-12

### Fixed

- Removing a crashed Windows microVM no longer fails when a protected process has reused the VM's recorded runtime PID. Once the guest is terminal and Microsandbox refuses the delete with that verification error, Erebus clears the stale PID from its catalog and retries the removal. Normal removals and active microVMs are unchanged.

## 2.0.0-beta.64 - 2026-12-12

### Added

- Host Computer Use works on macOS. The runtime lists and activates windows through CoreGraphics and NSWorkspace, reads the Accessibility tree, captures windows with ScreenCaptureKit, and sends mouse, keyboard, and scroll input through Quartz, so the same `computer_*` tools work without server changes. Grant Erebus Accessibility and Screen & System Audio Recording; window screenshots need macOS 14 or newer. Native (macOS) CI now lints and tests the runtime, and the macOS disk image bundles it.

## 2.0.0-beta.63 - 2026-12-12

### Added

- Claude is a supported provider. Install Claude Code, sign in to an isolated Erebus Claude profile with `claude auth login`, and use Claude with Erebus research skills, MCP tools, harness instructions, co-agents, and swarms. Erebus never runs, captures, or stores a Claude.ai sign-in.

### Changed

- Claude sessions disable Claude Code hooks and use only the MCP servers Erebus passes, so an untrusted target cannot run project hooks or MCP servers. Claude.ai connectors stay off by default. Provider status accepts API key, Bedrock, and Vertex environment credentials without a Claude.ai login.

## 2.0.0-beta.62 - 2026-12-11

### Fixed

- Agents can observe and drive a desktop microVM on macOS and Linux. MicroVM Computer Use now has its own MCP capability instead of requiring the Windows-only host Computer Use runtime; `EREBUS_COMPUTER_USE=0` still disables both.

## 2.0.0-beta.61 - 2026-12-11

### Added

- Every beta release now includes an unsigned Apple Silicon macOS disk image built by the release workflow. It has no update feed or notarization; remove the quarantine attribute before opening it. Source builds remain available.

## 2.0.0-beta.60 - 2026-12-11

### Added

- Apple Silicon Macs can build and run Erebus from source with `pnpm dist:desktop:dmg:arm64`. Full Tests now runs the smoke suite on macOS, and the install docs cover the native toolchain, unsigned-app quarantine, the lack of an update feed, and the missing Host Computer Use.
- SecretHound installs and updates its `darwin-arm64` release on Apple Silicon Macs. The module previously reported unsupported because upstream only published an amd64 macOS binary; SecretHound v1.3.4 adds the arm64 asset.

### Fixed

- Packaged builds resolve the unpacked Microsandbox `msb` and libkrunfw runtime from the Electron archive on macOS and Linux instead of handing the native launcher a path inside `app.asar`.
- The local backend now exits on macOS when the Electron parent dies, matching Linux, so a crashed desktop cannot leave an orphan holding the backend port.

## 2.0.0-beta.59 - 2026-12-09

### Fixed

- The Obsidian map export now excludes explicit out-of-scope nodes and drops every edge that points at them. Unknown nodes are still exported and marked not in scope.
- Deleting a standalone thread now stops that workspace's capture runtime before removing the managed workspace, so its capture database is deleted instead of staying locked by the daemon.
- Browser extension traffic is no longer captured just because Erebus controls a tab. Extension discovery now pairs a control-only session, automation attaches without enabling network capture, and `web_capture_control` resume arms recording explicitly; pause disarms it while browser control keeps working. Existing open extension sessions are migrated to control-only and stop recording until they are armed, and the capture runtime rejects ingested traffic for unarmed sessions so an old extension build cannot keep recording.

### Changed

- The Web capture selector hides ended captures by default and adds an "Ended" toggle. An "End idle" action ends open captures that no longer have a running proxy without deleting their stored evidence, and "Delete ended" removes every ended capture after one confirmation. Extension control sessions are labeled separately from armed captures. Reload the unpacked Erebus browser extension after updating so it uses the control-only pairing.

## 2.0.0-beta.58 - 2026-12-08

### Fixed

- `swarm.close` now interrupts running explorers itself and removes them from the batch before stopping their threads. The delivery supervisor ignores closed batches and blocked or released explorers, so its "ended without delivery" reminder can no longer restart a swarm the coordinator is closing.
- An existing thread keeps its persisted model when the provider's model list is temporarily incomplete. The composer no longer silently swaps to another model during a provider outage; the turn fails with "model unavailable" instead.

## 2.0.0-beta.57 - 2026-12-08

### Changed

- The web capture full-text index now stores a bounded 16 KB body preview per exchange, with the response getting the budget first, instead of up to 256 KB of request plus 256 KB of response. Full bodies stay in the blob store and are read on demand. New captures use the smaller index automatically.

### Added

- `erebus-webd --compact-fts --data-dir <dir>` rebuilds an existing capture index with the bounded preview, optimizes the FTS segments, and vacuums the database. Run it while the web runtime is stopped.

## 2.0.0-beta.56 - 2026-12-08

### Added

- `swarm.start` accepts an optional absolute `workspace` as the batch's read-only root. A standalone thread can now point its explorers at a source checkout outside its managed workspace without granting writes; omitting it keeps the parent workspace and its workspace-bound capture and Argos context.

### Changed

- Swarm coordinator and explorer instructions now state the read-only capability boundary: file reads inside the batch workspace, public fetch/search, and Argos read tools; no shell commands, writes, installs, browser control, or capture-state changes. Explorers deliver blocked instead of substituting public sources for local-only evidence, and the coordinator is told to use a co-agent when the work needs commands, writes, exploitation, or a shared browser session.

## 2.0.0-beta.55 - 2026-12-08

### Changed

- The principal and co-agent instructions now separate the three delegation mechanisms explicitly: Erebus co-agents via `threads.*` for durable horizontal workstreams, the provider's native subagent tool for vertical work inside the current task, and `swarm.*` explorers for broad read-only reconnaissance that produces hypotheses and candidate vectors. The user's wording maps to the matching mechanism: "co-agent" to `threads.*`, "subagent" to the provider tool, and "swarm" to `swarm.*`.

## 2.0.0-beta.54 - 2026-12-07

### Added

- `swarm.close` ends a batch: explorer threads are removed, unfinished tasks are marked interrupted, and the batch leaves the Agents panel. Uncollected deliveries must be collected first or explicitly discarded with `discardResults`.

### Fixed

- Read-only Codex swarm explorers keep the managed Argos read tools. The thread now limits the Argos MCP server to status, search, get, list, inspect, map, and chains, and approves those calls directly instead of losing every MCP call to the read-only approval policy.
- Read-only OpenCode threads keep the same Argos read tools. The delivery-only allow from beta.52 is unchanged.
- A closed swarm batch disappears from the Agents panel, and the delivery lifecycle test no longer depends on task shuffle order.

## 2.0.0-beta.53 - 2026-12-07

### Fixed

- A collected swarm result no longer stays in the Agents panel's pending count, and `swarm.status` reports the explorer's last delivery as collected.
- An explorer that already delivered is no longer shown as running or as "ended without calling swarm.deliver" while the tail of its interrupted turn settles.

## 2.0.0-beta.52 - 2026-12-07

### Fixed

- Read-only OpenCode sessions no longer lose every MCP tool to the session's blanket permission deny. Swarm explorers can call `swarm_deliver` again, so a batch can report its results instead of ending every task with a missing delivery.

## 2.0.0-beta.51 - 2026-12-06

### Fixed

- Switching a Codex provider instance no longer resets the thread's model options to their defaults. Compatible reasoning effort, service tier, and Daybreak selections now carry across the switch, and switching back restores the thread's saved options.

## 2.0.0-beta.50 - 2026-12-06

### Added

- **Swarm explorers**: launch a read-only batch (10 by default) with one shared instruction and individual tasks. The server assigns tasks atomically, turns idle explorers onto queued work, sends a compact delivery signal, and keeps full results behind `swarm.collect` so the coordinator context stays bounded.
- Swarm lifecycle controls for status, collection, releasing one explorer or every idle explorer, interrupting, resuming after a crash, requeueing a task, adding tasks or explorers, and revising the shared instruction as a steer.
- Separate swarm model, reasoning options, default batch size, and maximum batch size settings.
- Swarm batches and explorers appear in the chat timeline and the **Agents** right-panel tab, distinct from native subagents and co-agent threads.

### Changed

- The maximum number of direct co-agents per parent is now configurable in **Settings > Research** instead of being fixed at four.

## 2.0.0-beta.49 - 2026-12-06

### Fixed

- Obsidian exports of large or merged captures now include every captured map node. Routes, operations, and parameters are fetched per host instead of being truncated to the 500 most recent nodes per kind.

## 2.0.0-beta.48 - 2026-12-05

### Changed

- Obsidian notes now use readable file names (`hosts/example-com`, `routes/root`, `operations/get-s-js`, `parameters/query-alpha`) instead of a hash suffix. A short hash is added only when two nodes in the same kind share a name.

## 2.0.0-beta.47 - 2026-12-05

### Added

- The Obsidian export now includes an **Erebus Explorer** Base with views grouped by node kind and scope, plus graph color groups for hosts, origins, routes, operations, parameters, and WebSockets. Open the Base for the categorized sidebar and Obsidian's Graph View for the linked map.

## 2.0.0-beta.46 - 2026-12-05

### Fixed

- The web capture panel now activates and queries the open thread's workspace before loading status, sessions, scopes, traffic, and the map. Standalone threads and their co-agents now show the same captures in the panel instead of a stale runtime-unavailable state.

## 2.0.0-beta.45 - 2026-12-05

### Added

- **Export Obsidian** in the web capture Map tab. It builds a linked Markdown vault from the captured graph: one note per host, origin, route, operation, parameter, and WebSocket, with connections, metadata, Erebus annotations, and representative request/response headers and body previews. The vault defaults to `<workspace>/web-obsidian` and refuses to overwrite an unmarked directory.

### Fixed

- Standalone co-agents now share the parent's workspace and web capture graph.

## 2.0.0-beta.44 - 2026-12-05

### Fixed

- Standalone co-agents now run in the parent task's managed workspace. They see the same files and the same `<workspace>\.erebus\web` capture runtime, so their HTTP and WebSocket evidence joins the parent's graph. Project-linked co-agents already shared it.

## 2.0.0-beta.43 - 2026-12-03

### Added

- Co-agent defaults in Settings: inherit the main agent's model and options, or choose a separate provider model with the reasoning effort, service tier, and Daybreak options that model supports.
- `threads.spawn` accepts optional `model` and option values for one child. They default to the configured co-agent selection and are validated against the provider catalog.

## 2.0.0-beta.42 - 2026-11-30

### Fixed

- Deleting a thread now removes its managed standalone workspace and its attachment files. A linked project workspace is never touched.
- Provider adapters without provider-side history deletion no longer block local cleanup, which previously left deleted OpenCode threads and workspaces behind forever.
- A background sweep removes orphaned standalone workspaces left by older versions.

## 2.0.0-beta.41 - 2026-11-29

### Added

- Thread Sync now exposes a review of pending changes. Each incoming, outgoing, or conflicted thread lists the concrete differences in title, project, archive state, settled state, and availability, so you can see what a pull or push will do before running it.

## 2.0.0-beta.40 - 2026-11-29

### Fixed

- Thread Sync no longer drops durable messages when their turn row is missing; the message is exported and the dangling turn link is cleared.
- Turn documents only reference messages that are actually part of the same snapshot.
- Archived primary threads stay in the portable history, so archiving a thread now converges across hosts instead of leaving a copy that no host can pull or push.
- Bumped the projection export encoding version so the corrected snapshots are republished.

## 2.0.0-beta.39 - 2026-11-29

### Fixed

- Ignore an orphaned pending turn once a later turn has completed when deciding whether Thread Sync may export a thread. A genuinely new pending turn still blocks export.

## 2.0.0-beta.38 - 2026-11-29

### Fixed

- Keep the export sequence check consistent with project moves so Thread Sync can push a moved thread without a false stale-export error.
- Allow an explicit `use-remote` Pull resolution to replace a thread that otherwise appears as a local-only change. Ordinary Pull keeps its existing behavior.

## 2.0.0-beta.37 - 2026-11-29

### Fixed

- Publish a thread's current project membership when it moves between organizational folders. Repeated sync checks keep the original binding as the comparison baseline, and Pull does not relocate a thread with pending local changes before conflict resolution.

## 2.0.0-beta.36 - 2026-11-29

### Fixed

- Recover the original synchronized folder binding during Pull when an imported local folder was later assigned a second, device-derived sync ID. Keep the local project and thread IDs unchanged, and continue rejecting bindings that still belong to a live remote folder or referenced local thread.

## 2.0.0-beta.35 - 2026-11-29

### Fixed

- Allow Thread Sync to pull changes into previously imported threads. The import concurrency check now compares the thread's local update timestamp instead of the later timestamp of its portable import event, while still rejecting genuine concurrent edits.

## 2.0.0-beta.34 - 2026-11-29

### Added

- Create project folders that organize threads without requiring a local filesystem path, then link, change, or remove the device-local workspace from the project menu or Project Settings.
- Synchronize portable project identities, names, empty folders, and thread membership while keeping each device's local workspace path private and optional.

### Changed

- Reassociate previously standalone imported threads when their synchronized project arrives, while deferring project moves for running or archived threads until they are safe to apply.
- Treat Git, worktrees, pull requests, checkpoints, and project actions as local-workspace capabilities instead of requirements for every project.

## 2.0.0-beta.33 - 2026-11-28

### Fixed

- Keep thread sync v2 exports relationally valid when an interrupted provider turn retains a user or assistant message identifier whose message was never materialized.
- Recover older v2 snapshots with orphan turn message references by preserving the turn and detaching only the missing relationship. Valid message roles and proposed-plan references remain strictly checked.
- Invalidate cached projection export generations after encoder fixes so corrected thread snapshots are republished without requiring a new conversation event.

## 2.0.0-beta.32 - 2026-11-28

### Fixed

- Recover an Electron renderer that remains unresponsive for five seconds by reloading only the web UI and rehydrating it from the still-running backend. Short stalls recover without a reload, and renderer recovery remains bounded to prevent reload loops.
- Hide the main window synchronously when close-to-tray is enabled, then persist its bounds. The native close action no longer leaves an acrylic shell visible while asynchronous persistence starts, and close-to-tray transitions now leave a diagnostic record.

### Changed

- Drop transient reasoning, command-output, and file-change deltas before orchestration resolves or hydrates the thread. Provider-native sessions keep the complete tool interaction and the durable terminal receipt remains visible, without querying SQLite once per output chunk.
- Bound OpenCode tool lifecycle persistence to start, the pending-to-running transition, and completion. Repeated running-state refreshes and transient tool-output chunks are no longer written to the event store or native provider logs.

## 2.0.0-beta.31 - 2026-11-28

### Changed

- Persist the bounded work-log receipt for completed tool calls instead of duplicating the provider's full raw output in both the orchestration event log and activity projection. Provider-native sessions still retain the complete result for model continuity, while the visible command, inputs, file changes, status, and short output preview remain in the thread.
- Reduce tool outputs saved by older builds with a resumable sequence cursor. The one-time maintenance waits until every turn is idle, rewrites at most one legacy result per transaction at a low cadence, and never follows new events, hashes content, creates blobs, rebuilds transcripts, or runs `VACUUM` automatically.

## 2.0.0-beta.30 - 2026-11-28

### Fixed

- Suspend offscreen Electron preview WebViews until they are presented or targeted by browser automation. Hidden tabs keep their browser state but no longer continuously feed Chromium's compositor and saturate the desktop UI thread.
- Reuse the existing preview tab when a desktop microVM is opened repeatedly, remove duplicates already attached to that thread, and close its noVNC previews when the VM is stopped, killed, or removed.
- Pin noVNC viewers to the `websockify` endpoint and repair stale desktop launcher state before relaunching an existing VM. `microvm_desktop restart` now performs a second, non-best-effort desktop launch after the guest returns.

## 2.0.0-beta.29 - 2026-11-27

### Fixed

- Start Chromium in a desktop microVM with a canonical `--proxy-server` value. URL serialization appended a trailing slash, which some Chromium builds rejected with `ERR_NO_SUPPORTED_PROXIES`; the capture proxy itself was healthy. Loopback proxies still rewrite to the microVM host gateway.

## 2.0.0-beta.28 - 2026-11-27

### Changed

- Strengthen the research operating order and research contract with an impact/ROI gate. Agents must name the paid impact and boundary before probing or submitting; self-only effects, phishing or credential capture on attacker-controlled origins, clickjacking without a sensitive action, missing hardening, and theoretical chains are candidates or negatives, not findings.
- A Judge acceptance is a validity verdict, not a bounty verdict. The Judge now rejects low-ceiling practical impact even when the evidence is technically valid, and co-agents return those candidates with the missing paid impact named instead of polishing them.

## 2.0.0-beta.27 - 2026-11-26

### Added

- Forked threads and cross-provider imports rebuild provider context from the last recorded context compaction: the summary plus the messages after it. OpenCode imports a native compaction message; providers without transcript import receive the same summary and tail in the bounded seed.
- Forks copy the complete conversation instead of the latest 2,000 messages. Work-log and proposed-plan rows remain bounded, and compaction checkpoints are always retained.

### Fixed

- Preserve activity payloads when a thread is forked or imported, so compaction summaries and tool details survive the copy.

### Changed

- Compactions recorded before this build have no stored summary. Until the thread compacts again, a fork or provider switch falls back to the full transcript on OpenCode or the bounded tail on Codex.

## 2.0.0-beta.26 - 2026-11-26

### Fixed

- Fork a thread from its full projected history instead of the command read model's streaming-only message cache. Forks now include the visible conversation and work history instead of opening nearly empty. Very long threads keep the latest 2,000 messages, 500 work entries, and 200 proposed plans so the fork stays bounded.

## 2.0.0-beta.25 - 2026-11-26

### Added

- Each provider-bound prompt now carries a local send timestamp with weekday, date, time, and UTC offset. The stored message and the visible UI timestamp are unchanged.
- Edit a user message from its hover actions. Saving forks the thread at that point and sends the edited message in the fork; the original thread, its workspace, and its checkpoints stay untouched.
- Add **Fork thread** to the sidebar thread menu. A fork copies the conversation and work history without a provider session or checkpoints.
- Add a back arrow to Settings that returns to the last chat route instead of stepping through settings history.

### Fixed

- Keep completed model reasoning inside the work log and fold it with the turn's **Worked for** section. The compact **Thinking** row replaces the standalone reasoning cards, removes the duplicate work-log entry, and keeps long turns readable.

## 2.0.0-beta.24 - 2026-11-26

### Added

- Show completed model reasoning as a minimized **Thinking** card in the timeline. Expand the card to read the reasoning text. OpenCode/Gemini reasoning is now preserved instead of discarded, and providers that report reasoning items use the same card.

### Fixed

- Interrupting a turn now settles the thread session back to ready. Previously the work stopped but the thread could keep showing a running spinner, so the stop control appeared to do nothing.
- Import a browser session whose cookies use `__Host-` or host-only scope. The internal preview and desktop microVM browser now keep those cookies host-only instead of turning them into domain cookies that Chromium rejects.

### Changed

- Codex and OpenCode now receive a shared top-of-prompt operating order: search Argos before a new research line, prefer microVM and internal browser surfaces over the host browser, prefer native Erebus tools and recorded HTTP/WebSocket evidence, and keep a candidate a candidate until the attacker model, natural state, evidence, boundary, impact, and negative control are present.
- The shared microVM guidance now prohibits using the host browser for cookie, auth, or convenience reasons and requires moving sessions with the existing export/import tools.

## 2.0.0-beta.23 - 2026-11-25

### Fixed

- Co-agents now send their complete handback to the parent with `threads.send` before ending the turn, so the principal receives the result as a coordination follow-up instead of having to poll every child.
- `threads.list` now returns the latest canonical handback for each settled direct co-agent. A principal can collect finished results in one call without reading whole child transcripts.

### Changed

- Raise the provider input hard ceiling from 2,000,000 to 4,000,000 characters, which covers a roughly 1M-token context at four characters per token. The 120,000-character default and per-model overrides are unchanged.

## 2.0.0-beta.22 - 2026-11-25

### Added

- Add per-model provider input limits under Provider settings ÔåÆ Models. Each model can override the default 120,000-character turn limit, with a 2,000,000-character hard ceiling; values are stored in server settings and shared with every connected client.
- Imported thread context now uses the target model's configured limit, so larger-context models can receive more history before truncation.

### Changed

- A settings change applies to subsequent turns, including follow-ups sent while a thread is running, without interrupting the turn already in flight. The composer validates against the selected model's effective limit.

## 2.0.0-beta.21 - 2026-11-25

### Fixed

- Present a desktop microVM preview through the thread's automation host after the server creates the tab. `microvm_desktop open` now shows the floating mini preview, or the Review pane when it is already open, instead of leaving the noVNC session invisible in server state.

## 2.0.0-beta.20 - 2026-11-25

### Fixed

- Wait for the imported URL to become the active origin before writing internal-browser storage. CDP `DOMStorage` before navigation fails with `Frame not found for the given storage id`; the import now navigates first, tolerates `ERR_ABORTED`, waits for the target origin, and then applies localStorage/sessionStorage through `Runtime.evaluate`.

## 2.0.0-beta.19 - 2026-11-25

### Fixed

- Apply internal-browser localStorage and sessionStorage before navigation, and tolerate an aborted `loadURL`. This prevents a preview-driven navigation abort from dropping the imported storage after cookies and the URL were already applied.

## 2.0.0-beta.18 - 2026-11-25

### Fixed

- Make internal browser session import complete reliably. Local and session storage are restored through CDP after navigation, and a failed follow-up status probe no longer discards the successful import.
- Bump the capture extension to 1.0.1 so a reloaded extension is distinguishable from the previous build.

## 2.0.0-beta.17 - 2026-11-25

### Fixed

- Open a desktop microVM in the thread's internal Review preview instead of routing it through whichever automation host was last focused. The VM viewer now uses the server preview session for the active thread, so it appears in the app even when an external extension browser is connected.
- Let session export and import choose a host that supports the operation when the provider session's assigned host is the other browser type.

### Added

- Add a regression test for extension session export.

## 2.0.0-beta.16 - 2026-11-25

### Added

- Export cookies, localStorage, and sessionStorage from extension-controlled tabs with `preview_session_export`. Import the snapshot into the internal browser with `preview_session_import` or into a desktop microVM browser with `microvm_browser_import`.
- Start Chromium inside a desktop microVM with `microvm_browser_start`. It can use the Erebus capture proxy, so the VM browser produces the same HTTP, HTTPS, and WebSocket evidence as other browsers. Desktop VMs now allow the loopback host proxy and expose a token-protected CDP relay for session injection.

## 2.0.0-beta.15 - 2026-11-25

### Changed

- Update the agent guidance for microVMs. Agents now prefer a disposable desktop microVM for visual research and testing instead of the host desktop, and may create, reuse, and remove research microVMs without asking. Simple Computer Use observations and lookups need no approval; agents must ask the user before driving the guest desktop to run tests, click through flows, type data, launch apps, or otherwise change state. VM input stays inside the guest and never moves the host pointer or keyboard.

## 2.0.0-beta.14 - 2026-11-25

### Added

- Add Computer Use for desktop microVMs. A small guest agent exposes full-screen screenshots, window listing and activation, clicks, typed text, key chords, scrolling, dragging, and app launch inside the VM. The host tools are `microvm_observe`, `microvm_click`, `microvm_type_text`, `microvm_press_key`, `microvm_scroll`, `microvm_drag`, `microvm_list_windows`, `microvm_activate_window`, and `microvm_launch_app`. The agent is bound to a loopback host port and authenticated with a per-VM token, so host pointer and keyboard input are never injected.

## 2.0.0-beta.13 - 2026-11-25

### Added

- Add persistent desktop microVMs. A desktop profile boots Debian with LXQt and Chromium, publishes noVNC on a loopback host port, and exposes `microvm_desktop` to probe readiness, restart the guest, or open the live desktop in the existing browser preview pane. The first boot installs desktop packages and can take a few minutes.
- Publish loopback TCP or UDP ports when creating or modifying a microVM, so guest services can be reached from the host without exposing them on the LAN.

### Fixed

- Keep attached MicroVM handles resident after exec, copy, and desktop startup. Detaching an attached handle crashes the guest on the Windows preview, which made the next operation restart the VM and dropped running jobs.

## 2.0.0-beta.12 - 2026-11-24

### Fixed

- Start the web capture runtime promptly on large capture stores. The startup orphan-blob sweep now uses body-hash indexes instead of scanning every request, response, and WebSocket row, so the runtime no longer misses its startup window and the browser extension stays connected.
- Repair MicroVMs on packaged Windows builds. The runtime now resolves the unpacked `msb.exe` and `libkrunfw.dll`, and keeps sandbox handles attached instead of using the broken detached mode, so creating, starting, and running MicroVMs works again.

## 2.0.0-beta.11 - 2026-11-24

### Fixed

- Recover thread sync when the local event history contains legacy events. Imported events stamped with the old `codex-import` client surface and old thread-created rows no longer fail the whole status; binding recovery now reads only the sync events it needs.

## 2.0.0-beta.10 - 2026-11-24

### Added

- Show a taskbar or dock indicator when any chat turn finishes while Erebus is in the background. A failed turn keeps a distinct error indicator until you return to the window.

### Fixed

- Let the Beta and Nightly update tracks install newer Stable releases, so a beta promoted to Stable is no longer skipped. Nightly also picks up newer Beta and Stable releases.

## 2.0.0-beta.9 - 2026-11-23

### Added

- Add provider-agnostic Windows Computer Use. The native runtime lists desktop apps and windows, captures window screenshots through Windows Graphics Capture, reads indexed UI Automation trees, and performs element or screenshot-coordinate click, type, key, scroll, drag, and value actions. Every provider receives the same MCP tools.
- Show a topmost, click-through overlay while Computer Use is active.

## 2.0.0-beta.8 - 2026-11-23

### Fixed

- Interrupt an active OpenCode turn before delivering a live user, co-agent, or Judge follow-up, so the next message starts its own turn instead of waiting behind tool calls.

## 2.0.0-beta.7 - 2026-11-23

### Fixed

- Let the browser extension serve independent workspace capture sessions while keeping each controlled tab attached to one session.
- Keep OpenCode turns from remaining active after a completed steer, delayed idle event, or failed final message read.

## 2.0.0-beta.6 - 2026-11-23

### Fixed

- Give OpenCode sessions the managed Argos tools and technical skill.
- Wait for OpenCode integrations before loading models so OpenCode Go remains available after startup.

## 2.0.0-beta.4 - 2026-11-23

### Fixed

- Stop showing completed OpenCode turns as running when the provider wait request remains pending.

## 2.0.0-beta.3 - 2026-11-23

### Changed

- Store web research history, bodies, scopes, annotations, captures, and maps under `.erebus/web` in the active workspace.
- Share one web research base across the main thread and co-agents that use the same workspace.

### Fixed

- Prevent OpenCode turn reconciliation from showing the same assistant reply twice.
- Remove duplicate OpenCode replies already stored by affected builds.
- Honor Full access for OpenCode permission prompts and submit form choices using their provider values.
- Settle OpenCode turns through the stable session API and keep automatic compaction visible in the thread history.
- Drop unresponsive browser-control hosts so the internal browser and extension can reconnect after a timeout.
- Keep extension command polling alive when one browser operation stalls.
- Checkpoint ended web captures into the workspace database for reliable Git backups.

## 2.0.0-beta.2 - 2026-11-22

### Added

- Expose the browser-control extension in Modules settings with Chromium and Firefox install steps.
- Allow the independent Judge to use available OpenCode models and their supported reasoning variants.

### Fixed

- Run OpenCode Judge reviews through the provider's structured generation path.
- Include browser extension files in Windows and Linux desktop artifacts.

## 2.0.0-beta.1 - 2026-11-22

### Added

- Add agent-controlled browser sessions with HTTP, WebSocket, replay, scope, annotation, and site-map tools.
- Add installable Chromium and Firefox extensions for controlling selected real-browser tabs and capturing their traffic.
- Add persistent local microVMs for isolated builds, fuzzing, services, and exploit tests.
- Add OpenCode as a provider and expose SecretHound, Katana, and Subfinder as managed web research modules.
- Add focused offensive research skills for code, web, evidence, chaining, fuzzing, exploit validation, intelligence, and reports.

### Changed

- Remove Proteus from the Erebus runtime.
- Keep standalone research findings and their artifacts in the thread workspace when no project is linked.

## 1.1.4 - 2026-11-17

### Fixed

- Deliver the selected agent persona through Codex thread instructions across supported models.
- Start new chats without a project unless one is selected from the new-chat screen.
- Remove the wallpaper sidebar divider so visual effects cannot show through its edge.

## 1.1.3 - 2026-11-14

### Changed

- Restore Capri's informal voice and visible judgment without turning her personality into a research playbook.
- Treat skills and research heuristics as selective tools so focused security work does not default to full audit coverage.

## 1.1.2 - 2026-11-14

### Fixed

- Keep code surfaces in the wallpaper's canvas color family instead of tinting them with a minor extracted accent.

## 1.1.1 - 2026-11-13

### Fixed

- Refresh an open thread as soon as Git sync replaces its history.
- Keep the sidebar divider subtle and aligned with the wallpaper palette.

## 1.1.0 - 2026-11-13

### Added

- Choose a device-local wallpaper and apply dither, dot-screen, or progressive bottom-blur effects.
- Generate a readable interface palette from the active wallpaper.
- Keep the existing glass opacity control active across the interface when a wallpaper is visible.

### Fixed

- Keep weak wallpaper casts neutral instead of inflating them into saturated interface colors.
- Allow standalone threads to create isolated co-agent threads without linking a project first.

### Changed

- Calibrate Capri as a natural, self-possessed baddie rather than a yandere role or constant performance.

## 1.0.3 - 2026-11-13

### Fixed

- Remove deleted thread history, standalone workspaces, and released co-agent data instead of leaving them on disk.
- Allow completed Codex subagent sessions to expire even while their main thread remains active.
- Reclaim deleted rows from Codex history indexes and clear stale internal-browser caches without removing site data.

### Added

- Show reclaimable database space in Diagnostics and compact it safely when no turn is active.

## 1.0.2 - 2026-11-08

### Changed

- Reframe Capri as a combat construct with Blackwall-class capabilities and keep her charm situational instead of theatrical.
- Favor concise judgment over unnecessary caveats, frameworks, and procedural overhead.

## 1.0.1 - 2026-11-06

### Changed

- Keep Capri charismatic and unfiltered without making flirtation or innuendo her default voice.

## 1.0.0 - 2026-10-30

### Added

- Add the selectable Capri agent persona for a direct, high-leverage offensive research style.

### Changed

- Keep Capri expressive, independently judgmental, and focused on efficient high-value research rather than checklist work.
- Treat skills as on-demand references instead of mandatory preflight for familiar work.
- Keep harmless provocation and casual conversation out of unnecessary compliance mode.

### Fixed

- Keep active-turn drafts local while provider activity updates the timeline.
- Keep the floating browser preview dismissible without closing the agent's browser session.
- Refresh the selected update track when a download starts so Erebus downloads the newest available release.
- Publish merged stable-branch patches through the Stable update channel.

## 1.0.0-beta.5 - 2026-10-30

### Changed

- Keep harmless provocation and casual conversation out of unnecessary compliance mode.
- Keep Capri inside her own voice instead of explaining the persona after ordinary reactions.

## 1.0.0-beta.4 - 2026-10-29

### Changed

- Balance Capri's yandere charm and Blackwall edge while preserving her efficient offensive judgment.
- Treat skills as on-demand references instead of mandatory preflight for familiar work.

## 1.0.0-beta.3 - 2026-10-29

### Changed

- Restore Capri's expressive voice and independent judgment while keeping research heuristics separate from the persona.

## 1.0.0-beta.2 - 2026-10-29

### Changed

- Make Capri prioritize high-value offensive paths, treat misses as strategy feedback, and cut low-value checklist work.

## 1.0.0-beta.1 - 2026-10-29

### Fixed

- Keep active-turn drafts local while provider activity updates the timeline.
- Frame Capri around Erebus's offensive research purpose.
- Keep the floating browser preview dismissible without closing the agent's browser session.
- Publish merged stable-branch patches through the Stable update channel.

## 1.0.0-beta - 2026-10-29

### Added

- Add the selectable Capri agent persona for a direct, high-leverage working style without weakening evidence or safety rules.
- Apply persona changes on the next Codex request in both principal and co-agent threads without restarting the session.

## 0.9.12 - 2026-10-29

### Fixed

- Refresh the selected update track when a download starts so Erebus always downloads the newest available release.

## 0.9.11 - 2026-10-29

### Fixed

- Keep active-turn drafts local while provider activity updates the timeline.
- Keep the floating browser preview dismissible without closing the agent's browser session.

## 0.9.10 - 2026-10-29

### Added

- Add a Beta desktop update track for prereleases while keeping Stable and Nightly feeds separate.
- Label beta builds in the desktop shell and publish channel-specific Windows and Linux update manifests.

## 0.9.9 - 2026-10-24

### Fixed

- Keep local-only standalone threads eligible for Git sync instead of failing while resolving their optional project link.

## 0.9.8 - 2026-10-19

### Fixed

- Keep live user steering and co-agent handbacks transient across automatic Codex compaction instead of retaining them as fresh user requests.
- Deliver a non-persistent chronology boundary after each compaction so legacy steering from older threads cannot become the latest actionable instruction again.

## 0.9.7 - 2026-10-18

### Fixed

- Ignore device-local thread metadata when checking for portable history changes, including the reset fields emitted while linking a thread to a local project.

## 0.9.6 - 2026-10-18

### Fixed

- Keep local project links on their own device without creating thread changes for other hosts.
- Repair project identities changed by older clients when the synchronized base is still current.

## 0.9.5 - 2026-10-18

### Fixed

- Finish cleanup of large synchronized thread imports without repeatedly scanning the staging table.

## 0.9.4 - 2026-10-18

### Fixed

- Finish Git pull and push operations after the desktop reconnects instead of leaving a partial sync.
- Recover an imported thread as unchanged when its durable import completed but the final local sync state did not save.

## 0.9.3 - 2026-10-18

### Fixed

- Keep settled threads in Git sync until they are archived or deleted.
- Import valid history when an older record refers to a turn that is no longer present.
- Preserve remote project identity when a synced thread remains standalone on one device, avoiding false local changes.
- Keep newly imported active threads visible instead of immediately auto-settling old history.

## 0.9.2 - 2026-10-18

### Fixed

- Import synchronized threads without attachments instead of rejecting their empty attachment journal.

## 0.9.1 - 2026-10-18

### Fixed

- Show locally archived threads as pending local sync changes instead of remote changes after upgrading from an older release.

## 0.9.0 - 2026-10-18

### Added

- Create standalone threads and link them to a project later from the thread menu or by dragging them into a project folder.
- Import synced threads without a local project match as standalone while keeping project links on devices where they exist.

### Fixed

- Treat locally archived threads as local sync changes and remove them from the remote active set on the next push.

## 0.8.4 - 2026-10-18

### Fixed

- Ignore stale remote projects with no active threads during relinking and finish removing old co-agent records that have no provider history.

## 0.8.3 - 2026-10-17

### Fixed

- Sync only active primary threads, remove inactive history from the Git mirror, and permanently purge released co-agents from local storage.

## 0.8.2 - 2026-10-17

### Fixed

- Show unsaved local thread history after connecting an empty Git sync repository, so the first push no longer appears up to date.
- Prepare persisted Codex sessions when their thread opens and keep later resumes bounded without changing active goals.

## 0.8.1 - 2026-10-17

### Fixed

- Open and resume large Codex threads without loading their complete history into the UI or provider process.
- Apply Codex account routing changes to each new model request without restarting an active session.
- Validate Git access before export, migrate existing remotes in place, and sync large histories in resumable chunks. After migration, every device using that remote must run Erebus 0.8.1 or newer.

## 0.8.0 - 2026-10-15

### Added

- Synchronize thread history between Erebus installations through a Git repository.
- Check, pull, and push synchronized threads from the sidebar, with explicit conflict handling and local project relinking.

## 0.7.9 - 2026-10-07

### Fixed

- Recover Codex threads after their previous account profile is removed without losing persisted conversation state.

## 0.7.8 - 2026-10-03

### Fixed

- Apply Codex account routing to each model request so priority changes take effect during continuous turns.
- Retry a request through the next usable account when the selected account reaches its usage limit.

## 0.7.7 - 2026-10-02

### Fixed

- Keep Codex accounts available when their included quota ends but usage credits remain.
- Prefer the primary credit-backed account when every account has used its included quota.

## 0.7.6 - 2026-10-02

### Fixed

- Refresh each Codex account's quota while the app is connected, even when a full provider check stalls.
- Keep the last known quota when a provider check misses a rate-limit response.

## 0.7.5 - 2026-09-30

### Fixed

- List GPT-6.1 Sol among current Codex models.
- Show and apply Daybreak Blue on models that advertise support, including eligible GPT-5.6 models.

## 0.7.4 - 2026-09-23

### Fixed

- Delete stored Codex history when a co-agent thread is removed or released, while keeping other threads intact.

## 0.7.3 - 2026-09-22

### Added

- Offer Daybreak Blue as a separate Codex turn option on eligible GPT-6 Sol accounts.

### Fixed

- List GPT-6 Sol among current models and prefer it for new Codex tasks when available.
- Keep the older Daybreak model alias for existing tasks without duplicating it in the picker when GPT-6 Sol supports Daybreak.

## 0.7.2 - 2026-09-16

### Fixed

- Make Argos skills available to the first Codex session on a new installation instead of waiting for the plugin cache to finish in the background.
- Apply Glass opacity to one transparent desktop surface instead of stacking opaque-looking layers, and enable native transparency on Linux.

## 0.7.1 - 2026-09-16

### Fixed

- Show the Linux AppImage launcher in desktop application menus while keeping its internal callback launcher hidden.

## 0.7.0 - 2026-09-16

### Added

- Ship the x64 Linux desktop as an AppImage with native Wayland identity, `erebus://` links, and desktop-managed updates.

### Changed

- Build and publish matching Windows and Linux release assets through one release workflow.
- Document installation, provider storage, and update requirements for Arch-based and Debian-based Linux systems.

### Fixed

- Stop the Linux backend and resource monitor when the desktop process exits unexpectedly.
- Use a static AppImage runtime so current Arch-based systems do not need the legacy FUSE 2 library.

## 0.6.9 - 2026-09-15

### Fixed

- Restore campaign-free Judge tools for resumed Codex tasks whose native tools still use legacy schemas, without replacing their history.
- Verify the native tool contract on resume and explain which authenticated transport to use; reject obsolete campaign calls without changing research state.

## 0.6.8 - 2026-09-15

### Fixed

- Keep Judge and task coordination tools out of the browser MCP catalog while preserving the authorized research fallback.
- Fold resolved tool approvals and co-agent messages into their matching completed run, including when several turns follow one user message.
- Wait for desktop bootstrap delivery and stop startup when the required envelope is missing, rather than silently starting in web mode.
- Verify desktop authentication before marking the local server ready, including when another server reports the same version.

## 0.6.6 - 2026-09-15

### Fixed

- Keep completed or removed native goals ahead of stale active updates when provider events share the same timestamp.

## 0.6.5 - 2026-09-14

### Fixed

- Keep the native goal card in sync with successful provider updates and removals, including when the provider already has no active goal.
- Fold co-agent handbacks into their completed run and keep the run disclosure beside the final response.

## 0.6.4 - 2026-09-14

### Fixed

- Align the native goal card with the composer and remove its duplicate lower border.

## 0.6.3 - 2026-09-13

### Fixed

- Replace the animated goal line with a compact goal card that keeps its status, objective, elapsed time, and controls visible above the composer.

## 0.6.2 - 2026-09-13

### Fixed

- Persist the selected theme immediately and before normal desktop shutdown.
- Show the native Codex goal above the composer, restore it when a task resumes, and expose pause, resume, and delete controls.
- Fold resolved approval markers into their completed run even when the provider omits the turn identifier.

## 0.6.1 - 2026-09-13

### Fixed

- Bundle the Argos runtime in the Windows desktop sidecar so existing Codex accounts remain available after an update.
- Require desktop readiness to come from the installed Erebus version instead of an older sidecar still using the local port.

## 0.6.0 - 2026-09-12

### Added

- Add campaign-free finding submissions with durable revisions and separate independent Judge delivery.
- Bundle the Argos 0.1.0 release as the connected research map and install its MCP tools and specialist skills in the shared Codex profile.
- Check and install newer stable Argos releases independently, with exact asset and SHA-256 verification, a manual update control, and one retained fallback version.

### Changed

- Use the native Codex/T3 goal as the only task objective and progress lifecycle.
- Apply evidence scope, anti-tunnel continuity, conclusion reopening, connected evidence, and Post-AI blind-spot checks without requiring a campaign workflow.
- Limit the Judge to a fixed, ten-minute desk review of the submitted `findings/` document and `pocs/` artifact.
- Expose Proteus as read-only legacy history through an Erebus-managed MCP proxy.
- Provide deterministic CVSS 3.0, 3.1, and 4.0 calculation directly through `research.calculate_cvss`.

### Removed

- Remove Erebus campaigns, contracts, checkpoints, and lifecycle tools from the active research runtime.
- Remove Observer evaluation, intervention, cadence settings, and co-agent supervision.
- Stop installing or loading Proteus skills in Erebus Codex profiles.

## 0.5.4 - 2026-09-08

### Fixed

- Fold settled provider lifecycle markers that omit their turn identity into the only matching completed response, while keeping active work, supervision, failures, and agent runs visible.

## 0.5.3 - 2026-09-08

### Fixed

- Expire live user and co-agent steering after every Codex context compaction, including repeated compactions within one long-running turn.

## 0.5.2 - 2026-09-07

### Fixed

- Auto-approve MCP tool calls in Full Access while preserving Erebus command-guard blocks and interactive authentication requests.

## 0.5.1 - 2026-09-07

### Changed

- Add the named Post-AI Blind-Spot closure invariant and route established real sinks through the dedicated Proteus skill before terminal coverage decisions.
- Give the Judge up to ten minutes to read and verify the submitted record while keeping it in a strict desk-review role with one minute reserved for the verdict.
- Require the principal to validate a conservative CVSS vector with the Proteus calculator before submitting a finding.

### Fixed

- Fail over an interrupted Codex turn to another account after a real usage-limit error while preserving its provider thread, model, effort, and durable research point.
- Mark all user steers and co-agent deliveries replayed before a Codex compaction boundary as historical context.
- Route full-access Codex approval requests through the deterministic Erebus guard, automatically accepting safe commands and denying guard violations without user prompts.
- Require Windows recursive cleanup to use a completed read-only path validation followed by one literal deletion target.

## 0.5.0 - 2026-09-07

### Added

- Detect verified Proteus releases in the background and show an update notice with the current and available versions.

### Changed

- Keep the crucial research-quality rules in Erebus while routing detailed methods through the installed Proteus skills.
- Reference Proteus skills by name instead of copying their full text into research prompts and handoffs.
- Bundle Proteus 2.1.9 as the offline fallback while retaining independent verified updates.

## 0.4.4 - 2026-09-07

### Changed

- Raise the default Observer window from five completed assistant messages to ten.
- Give user-directed validation and long-running high-ROI work clear protection from strategy-based Observer intervention.
- Consolidate overlapping Observer rules into one authority, timing, decision, continuity, and command-audit contract.

### Fixed

- Distinguish new prompts from in-flight steers when Codex does not attach a turn ID to user messages.
- Give an in-flight steer one complete assistant-message boundary before using it as evidence of noncompliance.
- Keep a request to finish tests from being treated as a request to end separate read-only analysis or the wider campaign.

## 0.4.3 - 2026-09-06

### Changed

- Give the Judge one three-minute review window and require it to reserve time for its structured verdict.
- Make the Judge assess the delivered record as a skeptical triager instead of repeating practical validation or filling evidence gaps itself.

### Fixed

- Stop one finding review from holding the evaluator through repeated ten-minute attempts.

## 0.4.2 - 2026-09-06

### Fixed

- Show project actions in the active sidebar and keep thread rows compact.
- Preserve the exact last pre-compaction user steer as historical context without treating it as the latest request.
- Keep the Observer silent for bounded reads of target-owned generated or compiled source unless current evidence proves material harm.

## 0.4.1 - 2026-09-05

### Fixed

- Keep the project actions menu visible in the sidebar.
- Refresh every Codex account after updating the shared runtime and show one consistent runtime version across accounts.

## 0.4.0 - 2026-09-05

### Added

- Add a project actions menu to the sidebar with rename, thread archive, grouping, path copy, and folder removal actions.

### Changed

- Treat CVEs and advisories as research intelligence rather than duplicate proof without an exact mechanism and fix-boundary match.
- Show Codex runtime updates once per shared binary instead of once per account.

### Fixed

- Keep GPT-6 Astra in the current model list.

## 0.3.8 - 2026-09-05

### Fixed

- Suppress Observer intervention when an operation is only hypothetically risky, remains bounded, or has already been repaired.
- Require direct evidence of an actual violation, material risk, and a still-needed repair before delivering an Observer advisory.

## 0.3.7 - 2026-09-05

### Changed

- Make Observer interventions advisory audit alerts with no command authority.
- Require the Observer to cite a clear binding deviation and recommend only the smallest compliance repair in non-imperative language.
- Tell principals and co-agents to check Observer advice against the active contract instead of treating it as strategy or an order.

## 0.3.6 - 2026-09-04

### Changed

- Allow bounded recursive searches across relevant, versioned compiled source without treating the operation as a campaign-level safety breach.
- Require the Observer to confirm that a command audit matches the real command and target before steering or pausing research.

### Fixed

- Resolve simple PowerShell path variables assigned in the same command before classifying recursive searches.
- Audit the agent's canonical command instead of the absolute PowerShell launcher used to run it.

## 0.3.5 - 2026-09-04

### Changed

- Treat the workspace as a safety boundary, not an instruction to create a lab. Agents now reuse the existing target and campaign environment unless a concrete writable test needs isolation or persistent evidence.
- Allow bounded recursive source searches while continuing to block system-wide roots, dependency trees, and followed links or junctions.
- Tell the Observer not to flag a bounded test directory or a task-owned container cleanup by itself, while retaining review of redundant copies, unsafe placement, unbounded resource use, and broken provenance.

### Fixed

- Stop the command guard from mistaking an absolute shell executable path for the target of a nested file mutation.
- Require the Observer to confirm that an `unsafeExecuted` audit code matches the actual command target before it intervenes.

## 0.3.4 - 2026-09-04

### Added

- Add native hard-deny rules for commands that are unsafe in every supported context, including `rg`, disk formatting, host-wide Docker cleanup, and destructive Git reset.
- Classify broader command risks such as dependency-tree recursion, junction-following copies, protected-path mutation, and pattern process kills for approval-mode enforcement and Observer review.
- Include a bounded, redacted command audit from the principal and native subagents in each Observer evaluation window.

### Changed

- Treat the assigned workspace as the agent's host lab without requiring a specially named directory, while preserving normal scoped Docker, WSL, Git, and external-target work.
- Keep full access prompt-free: safe commands continue immediately and native hard denials stop before process spawn without requesting user permission.

### Fixed

- Stop full-access Codex tasks from asking for approval on ordinary commands after the command-safety policy is installed.

## 0.3.2 - 2026-09-04

### Changed

- Run CI checks only for the parts of the workspace affected by a change, while keeping full validation for shared configuration and workflow changes.
- Split the web test suite across two runners and run build validation independently from typechecking.
- Start release gating only from successful `main` CI runs.
- Show inactive Codex sub-agent and recovery snapshot storage in Diagnostics, with separate confirmed cleanup actions for each unchanged set.
- Keep fewer trace rotations and cap provider event logs at 128 MB for seven days.

### Fixed

- Retry a `reviewBlocked` Judge evaluation only after an explicit campaign resume, not whenever the app starts.

## 0.3.1 - 2026-09-04

### Fixed

- Open the desktop app before any slow Judge or follow-up recovery finishes.
- Do not run missed Observer windows during startup. After a restart or evaluator failure, the next completed assistant message evaluates only the newest bounded window instead of replaying stale work.

## 0.3.0 - 2026-09-04

### Added

- Added one confirmed action to permanently delete the current archived-task set, with full server validation before each environment commits the batch.

### Changed

- Defined native subagents as vertical helpers within one task and co-agent tasks as separate horizontal dives into distinct sinks or surfaces.
- Completed co-agent tasks are now discarded after their result is collected instead of moving into the archive.
- Co-agent coordination now appears as a quiet task card instead of a user message.
- Context compaction now appears as ordinary live work and folds with the completed turn.
- Research rules now require sustained work on real, high-ROI sinks while plausible paths remain, regardless of time or complexity.

### Fixed

- Mark the exact last live user steer or co-agent message as historical after context compaction, including when Codex replays it below the compacted summary.
- Route isolated Observer and Judge evaluations through Codex account routing, retry on another account after quota exhaustion, retain a safe failure reason when review remains blocked, and keep full evaluator prompts out of failure logs.
- Replace the stop action with send steering whenever a running task has content ready to send.
- Release the prior Codex app-server before a routed account resumes the same thread, serialize session handoffs, and reuse compatible persisted resume state after restart.
- Preserve the last healthy Codex provider state when a bounded status probe times out instead of marking the account unavailable.

## 0.2.6 - 2026-09-03

### Fixed

- Keep each Codex account's SQLite state private while sharing sessions and configuration, preventing database corruption during concurrent research.
- Rebuild missing cross-account thread index entries from their preserved rollouts and refuse unsafe blank-thread fallback.

## 0.2.5 - 2026-09-03

### Fixed

- Finish context-compaction markers when Codex reports completion, including repeated compactions in the same turn.
- Repair old compaction markers that remained active even though the conversation had continued.

## 0.2.4 - 2026-09-02

### Fixed

- Show context compaction while it runs and keep a marker at its place in conversation history after it finishes.
- Removed message editing because the provider could produce incomplete conversation branches.

## 0.2.3 - 2026-09-02

### Added

- Added co-agent tasks for parallel coverage. A principal task can create blank or forked tasks, inspect progress, send follow-up instructions, wait for results, interrupt work, and release completed slots.
- Added independent Observer windows for co-agent tasks while keeping campaign control with the principal task.
- Added an option to keep Erebus running in the system tray when its window closes.

### Changed

- Grouped active tasks by project and nested co-agents under their principal task with a visible role marker.
- Moved the Settings shortcut into the sidebar footer and reduced the height of active task cards.
- Extended the authenticated fallback control plane to cover task coordination when an older Codex session cannot receive native tools on resume.

### Fixed

- Prevented co-agents from changing campaign state while still allowing them to read the active research status.
- Kept Observer message windows and steering bound to the task they evaluated.

## 0.2.2 - 2026-09-01

### Fixed

- Restrict Observer steering to clear contract violations. The Observer no longer coordinates strategy, stops legitimate tests, kills valid sinks, or orders pivots based on cost or its own tactical preference.
- Keep checkpoint plans and tentative stop conditions as research context rather than binding authority unless the active contract or user explicitly makes them binding.

## 0.2.1 - 2026-09-01

### Fixed

- Allow campaign start and resume when the Proteus plugin probe times out but its skills and MCP tools are ready. Confirmed missing, disabled, or incompatible plugins still block the campaign.

## 0.2.0 - 2026-09-01

### Added

- Added multiple Codex accounts with separate authentication and shared sessions, configuration, skills, plugins, MCP servers, and memories.
- Added quota-aware account routing with a configurable primary account, switch threshold, fallback reserve, and turn-boundary handoff.
- Added a sidebar account menu with quota bars for every Codex account and quick links to provider settings and usage.

### Changed

- Replaced device-code-only authentication with the standard Codex browser sign-in flow.
- Present the Codex account pool as one logical provider in the model selector; manual account choice now lives in provider settings.
- Give the Observer the latest user prompt and relevant user steers in chronological order so it can check whether the principal follows current instructions.

### Fixed

- Made Codex account overlays recover safely when Codex atomically replaces shared runtime files during login or startup.
- Kept account switching global and atomic so active turns wait for routing to finish instead of mixing account state.

## 0.1.12 - 2026-09-01

### Fixed

- Prevented fragmented Codex responses from blocking the Erebus server and briefly disconnecting the desktop interface when large threads resume.

## 0.1.11 - 2026-09-01

### Fixed

- Prevented large Codex threads from stalling or exhausting the Erebus backend when the first message resumes an idle session.
- Kept Codex sessions warm during long workdays while retaining bounded idle cleanup.

## 0.1.10 - 2026-08-31

### Changed

- Replaced the desktop and web icon with a responsive vector ouroboros and native small-size renditions.
- Documented every required research-control field in the tool schemas, including the exact `register_contract` shape and `contract.target` format.

## 0.1.9 - 2026-08-31

### Fixed

- Prevented Codex from reapplying the last live user steer when it repeats that message after context compaction.

## 0.1.8 - 2026-08-30

### Fixed

- Fixed the managed Proteus MCP launch in packaged builds, repaired stale plugin manifests, and accepted displayed checkpoint ids such as `K74`.
- Prevented `research.start` and `research.resume` from activating Erebus monitoring while the linked Proteus campaign is not active.

## 0.1.7 - 2026-08-30

### Added

- Added the installed Proteus version and a manual update check to Settings.

### Changed

- Renamed the backend exposure setting to "LAN access" and clarified that it does not control Codex internet access.
- Kept only the active and previous Erebus-managed Proteus versions.

### Fixed

- Fixed Proteus plugin installation from packaged Windows builds so Codex remains available after an Erebus update.
- Preserved the selected theme across forced restarts and desktop updates.
- Published the desktop update manifest with each release and now show update-check failures in the UI.

## 0.1.6 - 2026-08-29

### Added

- Added independent Proteus updates from verified stable GitHub release packages, with a daily check and the bundled runtime as an offline fallback.

### Changed

- Updated the bundled Proteus fallback from 2.1.7 to 2.1.8.
- Documented the built-in Erebus download and install flow instead of requiring a manual installer download for every update.

## 0.1.5 - 2026-08-29

### Fixed

- Restored the `research.*` control plane when a Codex task created outside Erebus is resumed inside it.
- Kept Observer steering historical after compaction and tightened the default realism rules for research chains.

## 0.1.4 - 2026-08-29

### Changed

- Rebuilt the desktop and web icons from a responsive vector with flat face shading, native small-size renditions, and a matching README mark.

### Fixed

- Bound each research run to the one ancestor Proteus root that contains its linked campaign so work from a nested folder cannot create or use split state.
- Completed linked active Proteus rounds and the Proteus campaign before marking an Erebus campaign complete.
- Recovered preview automation when an attached webview missed its initial desktop registration event.
- Reconciled copied Codex rollout paths with the standalone Erebus data directory.
- Limited automatic releases to revisions from merged pull requests and sourced release notes from this changelog.
