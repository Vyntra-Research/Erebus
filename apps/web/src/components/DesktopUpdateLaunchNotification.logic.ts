import type { DesktopUpdateState } from "@t3tools/contracts";

export type DesktopUpdateNotificationAction = "download" | "install";

export interface DesktopUpdateNotification {
  readonly key: string;
  readonly title: string;
  readonly description: string;
  readonly action: DesktopUpdateNotificationAction;
  readonly actionLabel: string;
}

/**
 * One persistent prompt per version and stage. The available prompt turns into
 * the downloaded prompt after the installer lands, so the user always knows
 * whether to download or where the file went.
 */
export function resolveDesktopUpdateNotification(
  state: DesktopUpdateState | null,
): DesktopUpdateNotification | null {
  if (!state?.enabled) return null;

  if (state.status === "available" && state.availableVersion) {
    return {
      key: `available:${state.channel}:${state.availableVersion}`,
      title: `Erebus ${state.availableVersion} is available`,
      description: state.manualInstall
        ? "Download the macOS installer to your Downloads folder. Erebus shows you where it saved it."
        : "A new version is ready to download.",
      action: "download",
      actionLabel: "Download",
    };
  }

  if (state.status === "downloaded") {
    const version = state.downloadedVersion ?? state.availableVersion;
    if (!version) return null;
    return {
      key: `downloaded:${state.channel}:${version}`,
      title: state.manualInstall
        ? `Erebus ${version} installer downloaded`
        : `Erebus ${version} downloaded`,
      description: state.manualInstall
        ? `Saved to ${state.downloadedPath ?? "your Downloads folder"}. Open it and drag Erebus to Applications.`
        : "Erebus will close, install the update, and open again. Running tasks will be interrupted.",
      action: "install",
      actionLabel: state.manualInstall ? "Open installer" : "Restart and install",
    };
  }

  return null;
}
