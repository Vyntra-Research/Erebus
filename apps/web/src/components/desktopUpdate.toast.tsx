import type { DesktopBridge, DesktopUpdateState } from "@t3tools/contracts";
import { ArrowRightIcon } from "lucide-react";

import {
  getDesktopUpdateDownloadedVersion,
  getDesktopUpdateReleaseUrl,
} from "./desktopUpdate.logic";
import { toastManager } from "./ui/toast";

type DesktopUpdateShell = Pick<DesktopBridge, "openExternal">;

const shownDownloadedUpdateToasts = new Set<string>();

function downloadedToastKey(state: DesktopUpdateState): string {
  return `${state.channel}:${state.downloadedVersion ?? state.availableVersion ?? "unknown"}`;
}

/** The sidebar already told the user about this download; the global prompt must not repeat it. */
export function hasShownDesktopUpdateDownloadedToast(state: DesktopUpdateState): boolean {
  return shownDownloadedUpdateToasts.has(downloadedToastKey(state));
}

function ReleaseNotesLink({
  shell,
  releaseUrl,
}: {
  shell: DesktopUpdateShell;
  releaseUrl: string;
}) {
  return (
    <button
      className="ml-2 inline cursor-pointer text-muted-foreground underline decoration-dotted underline-offset-4 transition-colors hover:text-foreground"
      onClick={() => {
        void (async () => {
          try {
            if (await shell.openExternal(releaseUrl)) return;
          } catch {
            // Surface rejected IPC calls through the same user-visible fallback.
          }
          toastManager.add({ type: "error", title: "Unable to open release notes" });
        })();
      }}
      type="button"
    >
      Read more
      <ArrowRightIcon
        aria-hidden
        className="ml-1 inline size-3 -rotate-45 align-[-0.125em]"
        strokeWidth={2.25}
      />
    </button>
  );
}

export function showDesktopUpdateDownloadedToast(
  shell: DesktopUpdateShell,
  state: DesktopUpdateState,
): void {
  shownDownloadedUpdateToasts.add(downloadedToastKey(state));
  const releaseUrl = getDesktopUpdateReleaseUrl(getDesktopUpdateDownloadedVersion(state));
  if (state.manualInstall) {
    toastManager.add({
      type: "success",
      title: "Installer downloaded",
      description: (
        <>
          Saved to {state.downloadedPath ?? "your Downloads folder"}. Open it and drag Erebus to
          Applications to finish installing.
          {releaseUrl ? <ReleaseNotesLink releaseUrl={releaseUrl} shell={shell} /> : null}
        </>
      ),
      timeout: 0,
    });
    return;
  }
  toastManager.add({
    type: "success",
    title: "Update downloaded",
    description: (
      <>
        Restart the app from the update button to install it.
        {releaseUrl ? <ReleaseNotesLink releaseUrl={releaseUrl} shell={shell} /> : null}
      </>
    ),
  });
}
