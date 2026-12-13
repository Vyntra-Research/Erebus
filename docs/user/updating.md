# Update Erebus

Erebus checks GitHub Releases when it starts and at regular intervals. A prompt appears when a newer release is available; downloads and installation begin after you choose the update action.

Choose an update track under **Settings → About**:

- **Stable** receives full releases only.
- **Beta** receives full releases and prereleases, including a beta once it is promoted to Stable.
- **Nightly** receives full releases, prereleases, and automated development builds, whichever is newest.

Changing the track checks its feed immediately. You can return to Stable from Beta or Nightly through the same setting.

Before updating:

1. Let active agent work and terminal commands finish.
2. Pause active native goals or leave each task at a clear stopping point.
3. Select the update notice in the sidebar to download the release.
4. Confirm installation. On Windows and Linux, Erebus closes, installs the downloaded release, and opens again. On macOS, open the downloaded disk image and drag Erebus to Applications.

An update keeps projects, tasks, settings, native goals, and stored Judge reviews. If the built-in updater fails, download the newer Windows installer or Linux AppImage from [Erebus releases](https://github.com/Vyntra-Research/Erebus/releases).

The unsigned Apple Silicon macOS image cannot install updates in place. Erebus still checks GitHub Releases on the selected track, shows the same update prompt, and downloads the newer disk image to your Downloads folder. Open the downloaded image and drag Erebus to Applications; the update keeps projects, tasks, settings, native goals, and stored Judge reviews.

Linux auto-update is available when Erebus runs from its AppImage. Keep the AppImage in a user-writable location so Erebus can replace it after downloading an update. A package-manager installation should be updated through that package manager instead.

Erebus includes the tested Argos 0.1.0 release as an offline fallback. Erebus checks the latest stable Argos release at most once every 24 hours, verifies the exact release asset and SHA-256 digest, and installs it before the next provider environment starts. Settings shows the installed and available versions and can run the same verified update on demand. Erebus retains the active and one previous managed version while preserving every project's `.argos` knowledge database.

When a Codex home was copied or moved, Erebus repairs a stored rollout path only if the old path is missing and the matching rollout exists under the active home.
