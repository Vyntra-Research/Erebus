# Providers and accounts

Erebus supports Codex, OpenCode, and Claude. All three use the same Erebus thread, workspace, checkpoints, research tools, and co-agent tools. The provider supplies the model runtime; Erebus owns the durable task state around it.

## OpenCode

Add one OpenCode instance from **Settings → Providers → Add provider**. Erebus starts the installed OpenCode CLI by default, reads its connected providers and models, and exposes each model's variants and agent modes in the composer. A custom executable, server URL, password, and environment variables are available in the provider settings.

OpenCode authentication remains in the OpenCode configuration on the device. Use the OpenCode CLI to add or change model-provider credentials, then refresh the provider in Erebus. Erebus installs its research skills and native tools into the OpenCode session without replacing that configuration.

## Claude

Erebus drives the Claude Code CLI installed on the device through the Claude Agent SDK. Install Claude Code first, then open **Settings → Providers → Claude**. A custom executable, config directory, launch arguments, and environment variables are available in the provider settings.

Erebus uses an isolated Claude configuration directory by default, so your own `~/.claude` hooks, memory, plugins, and history stay out of Erebus sessions. Leave **CLAUDE_CONFIG_DIR path** empty to use the managed directory, normally:

```text
%USERPROFILE%\.erebus\userdata\providers\claude
```

On Linux and macOS, the default is:

```text
$HOME/.erebus/userdata/providers/claude
```

Erebus never signs in to Claude for you and never handles Claude credentials. Sign in once for that directory with Claude Code's own flow in a terminal. On Linux and macOS:

```sh
CLAUDE_CONFIG_DIR="$HOME/.erebus/userdata/providers/claude" claude auth login
```

On Windows:

```powershell
$env:CLAUDE_CONFIG_DIR="$env:USERPROFILE\.erebus\userdata\providers\claude"; claude auth login
```

The provider status shows the effective command when the directory is signed out. Claude Code keeps a separate login for each configuration directory, including its macOS Keychain entry, so signing in here does not change your own Claude Code login. To use an Anthropic API key or a cloud provider instead, set `ANTHROPIC_API_KEY`, `CLAUDE_CODE_USE_BEDROCK`, or `CLAUDE_CODE_USE_VERTEX` with its credentials in the instance's environment variables.

Erebus loads its research skills as a local Claude Code plugin, connects the same Erebus MCP tools that OpenCode receives: the collaborative browser, web evidence, microVMs, research findings, co-agents, and swarms, and installs the managed Argos memory. Claude keeps its own plan mode. The Judge can use a Codex, OpenCode, or Claude model.

A Claude.ai sign-in also carries the account's claude.ai connectors, such as Gmail, Google Drive, and Calendar. Erebus agents read untrusted target content, so Erebus starts Claude with those connectors off. Set `ENABLE_CLAUDEAI_MCP_SERVERS=true` in the instance's environment variables to turn them on.

Erebus loads the project's `CLAUDE.md` and permission settings, but disables Claude Code hooks and uses only the MCP servers Erebus passes. Project `.mcp.json` and plugin MCP definitions are ignored, so checking out a target repository cannot start its hooks or MCP servers before the agent reads it.

Switching between Codex, OpenCode, and Claude keeps the Erebus thread and workspace. The next request starts or resumes a session for the selected provider with the bounded conversation context needed to continue.

## Codex profiles

Erebus uses an isolated Codex profile by default. This prevents its app-server, sessions, configuration, plugins, and background work from contending with the Codex desktop app.

### Default profile

Leave **CODEX_HOME path** empty in the Codex provider settings. Erebus resolves it to its managed provider directory, normally:

```text
%USERPROFILE%\.erebus\userdata\providers\codex
```

On Linux and macOS, the default is:

```text
$HOME/.erebus/userdata/providers/codex
```

The development build uses its worktree-local `.t3` state instead. The provider status always shows the effective login command when authentication is missing.

On Windows, the default packaged command is:

```powershell
$env:CODEX_HOME="$env:USERPROFILE\.erebus\userdata\providers\codex"; codex login
```

After login, return to **Settings -> Providers -> Codex** and refresh the provider status.

On Linux and macOS, the default packaged command is:

```sh
CODEX_HOME="$HOME/.erebus/userdata/providers/codex" codex login
```

### GPT-6 Sol and Daybreak

Select **GPT-6 Sol** as the model. If the signed-in account has Daybreak access for it, open the options beside the composer and choose **Daybreak Blue** under **Daybreak**. The choice applies to the next turn and stays separate from the model and speed settings. Choose **Standard** to turn it off.

Older tasks that already use the Daybreak Blue model alias keep that selection. The alias stays out of the model picker when GPT-6 Sol offers the Daybreak option, unless it is the model selected in the open task.

## Agent persona

Choose an agent persona under **Settings → General**. **Standard** keeps the usual Erebus behavior. **Capri** uses a stronger, more direct operating style: it favors high-value work, challenges weak premises, cuts repeated work, and keeps conclusions tied to evidence.

The choice applies to the next provider request, including requests in an open thread or co-agent thread. Thread history, model, reasoning effort, permission mode, and hard safety limits stay unchanged.

### More than one Codex account

Use **Add Codex account** to add another login. Erebus creates its account profile and keeps `auth.json` separate. Sessions, configuration, skills, plugins, MCPs, and memories continue to use the default Erebus Codex home. Erebus uses symbolic links on Linux, and directory junctions plus verified hard links on Windows. The Windows setup runs in a standard user session.

Sign in from the new account card, then choose which account is **Primary**. Automatic routing prefers that account until its remaining quota reaches the configured switch point. It then sends new model requests to a signed-in fallback account. When the primary quota resets, later requests return to it. Erebus applies account changes while preserving the Codex task. If an account rejects a request for lack of quota before streaming begins, Erebus can retry through another usable account. Once output begins, that request stays on its selected account.

The default switch point is 5% remaining. A fallback is preserved at 1% when the primary still has quota. You can change both values or disable automatic routing under **Advanced provider settings**.

Avoid pointing Erebus at the Codex desktop app's main home. Sharing it can mix client versions and saturate or corrupt active app-server work. If you set a custom home, use a directory dedicated to Erebus.

## Feedback to OpenAI

In an existing Codex task, send `/feedback` with an optional description. Erebus asks Codex to upload the relevant task and logs, then shows the returned task ID.
