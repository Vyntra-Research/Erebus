# Thread history sync

Erebus can store portable thread history in a Git repository so the same work can continue on another device. Use the sync control at the bottom of the sidebar.

## What sync includes

The mirror contains primary thread history and attachments for every primary thread, including active, settled, and archived ones, plus the project folders that organize them. Archived state travels with the thread, so archiving on one device hides it on the others. Empty project folders are included. The following state stays local:

- co-agent histories
- Codex accounts and credentials
- provider, model, and permission settings
- sidebar preferences, including the automatic settle-after-days policy
- wallpapers and other device-local appearance data
- project paths on the current device

Deleting a synced thread publishes a tombstone. Other devices remove that thread on their next pull instead of restoring it from an older copy.

Use a private repository when the conversations or attachments are private.

## Connect a repository

Create an empty Git repository, then enter its clone URL under **Git remote**. Choose the branch and fetch interval. Git must already be able to authenticate from the machine running Erebus.

The sync control supports three actions:

- **Check** fetches remote state for comparison.
- **Pull** imports remote changes.
- **Push** writes local changes on top of the newest remote revision.

Erebus reports local and remote changes separately. **Check** compares them, while **Push** publishes local changes.

## Resolve conflicts

Resolve each conflicting thread on its own. You can use the remote history, keep both histories as separate threads, or replace that remote thread with the local history during a push. Replacement stays scoped to the selected thread.

## Projects on another device

The mirror stores each project's portable identity, name, and thread membership. On pull, Erebus creates any missing project as an unlinked organizational folder and places its threads there. This also reassociates threads that an older Erebus version imported as standalone.

Map a project to a filesystem path during pull through **Optional project links**, or link it later from the project's `...` menu or **Settings > Projects**. Project paths never enter the sync repository and can differ between devices.
