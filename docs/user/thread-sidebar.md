# Organizing threads

The main **New thread** action creates a standalone thread. Shift-click it to create the thread in the current project, or use the new-thread action beside a project name.

A standalone thread appears under **Threads**. Link it later from its context menu with **Add to project**, or drag it into a project folder. A linked thread can move to another project through the same menu. The conversation history stays with the thread.

Projects are organizational folders in Erebus. They may be linked to a local folder, but do not need one. Under **Add project**, choose **Empty folder** to create an unlinked project. Use the project's `...` menu or **Settings > Projects** to link, change, or unlink its local folder later.

Agents in an unlinked project use an Erebus-managed workspace. Git, terminal, diff, pull request, and project-script actions require a linked local folder.

## Active, settled, and archived

Settle completed work that should remain visible. Un-settling returns it to the active list with its original timestamps. Erebus can settle a thread after its linked pull request merges or after the configured idle period.

Archive a thread when it should leave the normal sidebar. Deleting a thread removes its Erebus history and cannot be undone.

Pin a thread to keep it above other work. Drag pinned threads to change their order.

## Fork a thread

Use **Fork thread** in a thread's context menu to copy its complete conversation and recent work history into a new thread. The fork keeps the project, model, runtime mode, and workspace, but starts with no provider session or checkpoints. On the first request in the fork, Erebus rebuilds the provider context from the last recorded context compaction: the compaction summary plus the conversation after it. If no compaction was recorded, it uses the full copied transcript. The original thread is unchanged. Fork a settled thread when you want to branch the conversation without editing the original.

## Co-agent threads

Co-agents appear beneath their parent while they work. Releasing or deleting a co-agent removes its stored provider conversation and the history of native subagents it started. Collect the handback first. The parent and other threads remain intact.

Standalone threads can create co-agents. Their child workspaces remain isolated from unrelated standalone threads.

## Pull requests and titles

Link a pull request from its thread action so its state appears in the sidebar. Erebus can settle the thread when that pull request merges. The same action unlinks it.

Use **Regenerate title** in the thread menu to create a new title from the conversation.

## Git sync

The sync control at the bottom of the sidebar moves portable thread history and project organization between Erebus installations. Local filesystem links remain specific to each device. See [Thread history sync](./thread-sync.md).
