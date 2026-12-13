import type { DesktopUpdateState } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { resolveDesktopUpdateNotification } from "./DesktopUpdateLaunchNotification.logic";

const baseState: DesktopUpdateState = {
  enabled: true,
  status: "idle",
  channel: "beta",
  currentVersion: "2.0.0-beta.69",
  hostArch: "arm64",
  appArch: "arm64",
  runningUnderArm64Translation: false,
  manualInstall: false,
  availableVersion: null,
  downloadedVersion: null,
  downloadedPath: null,
  releaseNotes: [],
  downloadPercent: null,
  checkedAt: null,
  message: null,
  errorContext: null,
  canRetry: false,
};

describe("resolveDesktopUpdateNotification", () => {
  it("ignores disabled updaters", () => {
    expect(
      resolveDesktopUpdateNotification({ ...baseState, enabled: false, status: "disabled" }),
    ).toBeNull();
  });

  it("prompts to download a manual macOS installer", () => {
    const notification = resolveDesktopUpdateNotification({
      ...baseState,
      status: "available",
      manualInstall: true,
      availableVersion: "2.0.0-beta.70",
    });

    expect(notification).toMatchObject({
      key: "available:beta:2.0.0-beta.70",
      action: "download",
      actionLabel: "Download",
    });
    expect(notification?.description).toContain("Downloads folder");
  });

  it("shows where the manual installer was saved", () => {
    const notification = resolveDesktopUpdateNotification({
      ...baseState,
      status: "downloaded",
      manualInstall: true,
      availableVersion: "2.0.0-beta.70",
      downloadedVersion: "2.0.0-beta.70",
      downloadedPath: "/Users/capri/Downloads/Erebus-2.0.0-beta.70-arm64.dmg",
    });

    expect(notification).toMatchObject({
      key: "downloaded:beta:2.0.0-beta.70",
      action: "install",
      actionLabel: "Open installer",
    });
    expect(notification?.description).toContain(
      "/Users/capri/Downloads/Erebus-2.0.0-beta.70-arm64.dmg",
    );
  });

  it("keeps the automatic update prompt on atomic-update platforms", () => {
    const notification = resolveDesktopUpdateNotification({
      ...baseState,
      status: "downloaded",
      availableVersion: "2.0.0-beta.70",
      downloadedVersion: "2.0.0-beta.70",
    });

    expect(notification?.actionLabel).toBe("Restart and install");
    expect(notification?.description).toContain("install the update");
  });
});
