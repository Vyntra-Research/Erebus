# Argos collaboration

Argos collaboration shares selected local `.argos` knowledge bases with peers through Git repositories. Configure it under **Settings -> Collaboration**.

## Manage repository profiles

You can configure multiple independent repository profiles. Each profile has its own repository URL, member identity, and shared workspaces, so separate teams or repositories keep their bases apart.

1. Click **Add repository profile**.
2. Enter the repository URL. HTTPS, SSH, and local file URLs are supported; configure Git authentication on the machine instead of putting credentials in the URL.
3. Choose a **Member ID** that is unique to this member or machine in that repository, such as `alice-laptop`. It must use lowercase letters, digits, dots, hyphens, or underscores, and start and end with a letter or digit.
4. Configure the profile's workspaces, turn on **Enabled**, and click **Save changes**.

Profile edits are local until you save them. Nothing in a profile starts syncing until you click **Save changes**; saving an enabled, valid profile starts syncing it. Each profile has its own **Sync now** button, status, and last sync time.

## Configure workspaces

Argos bases are per workspace. Only workspaces added to a repository profile's **Shared workspaces** are published for collaboration; other local `.argos` bases stay local. A local workspace can belong to only one repository profile. Each workspace entry has:

- **Local `.argos` workspace**: the absolute path of the workspace whose `.argos` base is shared.
- **Repository folder**: the folder name under `members/<memberId>/bases/` that holds that workspace's base. Folder names use 1-48 lowercase letters, digits, or hyphens, and must be unique within the member.
- **Associated remote base IDs**: comma-separated remote base IDs such as `bob/notes`, where the ID is `<memberId>/<folder>`. Only these peer bases from the profile's repository join that workspace's Argos collaboration context. You can type IDs before a peer has synced, and toggle synced peers once they appear as checkboxes.

A peer's remote base ID is visible in **Shared bases** as `<memberId>/<folder>` alongside its name, node count, and edge count, grouped under its repository profile.

## Sync behavior

The settings page shows each profile's local and peer bases, status, last sync time, and errors. **Sync now** runs an immediate sync for that profile; otherwise Erebus syncs enabled, saved profiles periodically in the background.

Each sync snapshots each configured workspace's local Argos database consistently, commits the member's directory, pushes to that profile's repository default branch, and pulls the latest peer snapshots. Peer bases are cached as read-only copies with automatic Obsidian sync disabled. Removing a workspace entry or workspace and saving removes its published base on the next sync.

If two machines use the same Member ID in the same repository, their updates can conflict. Sync stops with a conflict error instead of silently replacing data. Give one machine a different Member ID and sync again.

## Reading peer bases

Argos read tools keep local results unchanged and add associated peer results in a separate `collaboration` section, filtered by the repository profile and remote base IDs configured for the workspace in the tool call's `root`. The section is bounded so large peer graphs do not flood the context. Peer node identifiers are prefixed as `collab:<memberId>:<baseKey>:<nodeId>`; pass them to read tools such as `argos_get_node`, `argos_inspect_node`, `argos_map`, `argos_find_chains`, and `argos_find_gaps` to read from that peer base.

Peer bases are read-only. Write tools reject `collab:` identifiers and only change local bases. Disabling a repository profile and saving hides its cached peer bases immediately.

## Repository contents

Each member's directory contains the Argos database and config for that member's configured workspaces in that repository. Erebus does not commit workspace paths, remote ID bindings, credentials, or other Erebus state. Treat repositories as sensitive as the research knowledge they contain and use a private repository when appropriate.
