# Install Erebus

The current Erebus release targets Windows 10 and newer, current x64 glibc-based Linux distributions, and Apple Silicon macOS. It runs locally with Codex or OpenCode.

## Desktop release

Download the Windows installer or Linux AppImage from [Erebus releases](https://github.com/Vyntra-Research/Erebus/releases). Beta releases also publish an unsigned Apple Silicon macOS disk image. The macOS build cannot install updates in place; it still checks GitHub Releases and downloads a newer disk image to your Downloads folder for a manual install.

On macOS, remove the quarantine attribute after copying the app from another machine:

```sh
xattr -dr com.apple.quarantine "/Applications/Erebus (Beta).app"
```

You need:

- Git, for repository projects.
- The Codex CLI and a ChatGPT account with Codex access, or an installed and configured OpenCode CLI.
- Hardware virtualization with Windows Hypervisor Platform or KVM when using microVMs.

On Linux, make the AppImage executable and start it directly:

```sh
chmod +x Erebus-*.AppImage
./Erebus-*.AppImage
```

Erebus uses GNOME Keyring through libsecret on GNOME, Hyprland, and other non-KDE desktops. KDE can use KWallet. `xdg-utils` and an active, unlocked Secret Service must be available in the graphical session so Erebus can protect credentials and register its application launcher and `erebus://` login callbacks.

Erebus keeps each Codex account under its own application data, isolated from the Codex desktop app. OpenCode uses its local CLI configuration and connected providers.

## Add a provider

Open **Settings -> Providers**, select **Add provider**, then choose Codex or OpenCode.

For Codex, select **Sign in to Codex**. Erebus opens the standard browser sign-in flow and writes the session to the selected isolated profile.

The provider status also shows a platform-specific fallback with the exact profile path. On Windows, the default packaged path uses this form:

```powershell
$env:CODEX_HOME="$env:USERPROFILE\.erebus\userdata\providers\codex"; codex login
```

Run it only if the in-app flow cannot start, then refresh the Codex provider status.

On Linux, the fallback has this form:

```sh
CODEX_HOME="$HOME/.erebus/userdata/providers/codex" codex login
```

For OpenCode, sign in and configure model providers through the OpenCode CLI first. Erebus reads the connected model inventory from that installation. You can set a custom executable, server URL, password, or environment variables in the provider settings.

## Argos

Erebus includes the tested Argos 0.1.0 release and installs its MCP and operational skill in each enabled provider. Argos keeps the current project's graph in `.argos/knowledge.sqlite`; tasks in that project use the same map. Erebus supplies its research-method skills separately.

The managed MCP runs through Erebus's Node runtime. Direct CLI use remains available through the standalone [Argos project](https://github.com/rafabd1/Argos).

Erebus checks for a newer stable Argos release at most once every 24 hours. It verifies the release asset size and SHA-256 digest before installation, retains the active and previous managed versions, and falls back to the last verified or bundled version if an update fails.

## Build from source

Source builds need Node.js 24.13.1 or newer within the Node 24 line, plus pnpm 11. Clone the repository first:

```sh
git clone --recurse-submodules https://github.com/Vyntra-Research/Erebus.git
cd Erebus
```

The web capture runtime builds from the `native/erebus-web` submodule. In an existing clone, run `git submodule update --init native/erebus-web` before packaging.

Build the Windows installer on Windows:

```powershell
pnpm install
pnpm dist:desktop:win:x64
```

Build the Linux AppImage on Linux. Install the native dependencies before `pnpm install`, because packages such as `node-pty` may compile during installation. Arch-based systems need Python, Rust, the base development tools, pkgconf, and ImageMagick for the build. The running app also needs GTK 3, libsecret, xdg-utils, and a Secret Service such as GNOME Keyring:

```sh
sudo pacman -S --needed python rust base-devel pkgconf imagemagick gtk3 libsecret xdg-utils gnome-keyring
pnpm install
pnpm dist:desktop:linux
```

On Ubuntu or Debian, install a current stable Rust toolchain and the native packages first:

```sh
sudo apt-get update
sudo apt-get install -y build-essential python3 pkg-config imagemagick libgtk-3-bin libsecret-1-0 xdg-utils gnome-keyring
pnpm install
pnpm dist:desktop:linux
```

Build the macOS disk image on an Apple Silicon Mac. Install the Xcode Command Line Tools and a current stable Rust toolchain first. The packaging script uses `sips`, `iconutil`, and `lipo` from macOS:

```sh
xcode-select --install
pnpm install
pnpm dist:desktop:dmg:arm64
```

The unsigned development artifacts are written under `release/`. The Windows installer may still show a trust warning until release signing is configured. An unsigned macOS app built on the same Mac opens directly. If you copy it from another machine, macOS quarantines it; remove the quarantine attribute before opening it:

```sh
xattr -dr com.apple.quarantine "/Applications/Erebus (Beta).app"
```

The macOS build cannot install updates in place, so Erebus checks for a newer release and downloads its disk image to Downloads when you accept the notice. Open the downloaded image and drag Erebus to Applications.

Host Computer Use on macOS needs two permissions for Erebus under **System Settings → Privacy & Security**:

- **Accessibility**, to read windows and send mouse and keyboard input. macOS 27 and later name this pane **Device Control and Data Access**.
- **Screen & System Audio Recording**, for window screenshots, which need macOS 14 or newer. Listing windows and sending input still work on older macOS versions.

The first time an agent needs a permission that is missing, Erebus opens the matching pane. Turn on **Erebus** there, adding the app with **+** if it is not listed. Restart Erebus after granting Screen Recording. The image is unsigned, so macOS treats a new build as a different app: grant both permissions again after updating, and remove a stale Erebus entry if the toggle has no effect. While an agent acts on the computer, a banner at the bottom of the screen says so.

Grant access to Erebus only, not to the `erebus-computer-use` runtime. Erebus runs the runtime from a copy in its data directory, outside the app, so it inherits the grants given to Erebus. A separate entry for the runtime, including one left over from running a development build, can take precedence over that inherited grant and block Computer Use even while Erebus is allowed.

Linux has no host Computer Use; agents can still observe and drive the display of a desktop microVM.

## Next steps

- [Providers and accounts](./providers-codex.md)
- [Permission modes](./permission-modes.md)
- [Research and independent review](./research-supervision.md)
- [Persistent microVMs](./microvms.md)
