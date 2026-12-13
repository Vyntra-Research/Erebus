import { DownloadIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef } from "react";

import { ensureLocalApi } from "../localApi";
import { useDesktopUpdateState } from "../state/desktopUpdate";
import { getDesktopUpdateInstallConfirmationMessage } from "./desktopUpdate.logic";
import { hasShownDesktopUpdateDownloadedToast } from "./desktopUpdate.toast";
import { resolveDesktopUpdateNotification } from "./DesktopUpdateLaunchNotification.logic";
import { stackedThreadToast, toastManager } from "./ui/toast";

// One prompt per version per app launch. The sidebar pill keeps the state
// visible after the user dismisses the prompt.
const seenDesktopUpdateNotifications = new Set<string>();

export function DesktopUpdateLaunchNotification() {
  const state = useDesktopUpdateState();
  const notification = resolveDesktopUpdateNotification(state);
  const activeToastRef = useRef<ReturnType<typeof toastManager.add> | null>(null);

  const runAction = useEffectEvent(async () => {
    const bridge = window.desktopBridge;
    if (!bridge || !state) return;

    if (notification?.action === "download") {
      try {
        const result = await bridge.downloadUpdate();
        const message = result.state.message?.trim();
        if (result.accepted && !result.completed && message) {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: "Could not download update",
              description: message,
            }),
          );
        }
      } catch (error) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Could not start update download",
            description: error instanceof Error ? error.message : "Download failed.",
          }),
        );
      }
      return;
    }

    if (notification?.action !== "install") return;
    try {
      if (!state.manualInstall) {
        const confirmed = await ensureLocalApi().dialogs.confirm(
          getDesktopUpdateInstallConfirmationMessage(state),
        );
        if (!confirmed) return;
      }
      const result = await bridge.installUpdate();
      const message = result.state.message?.trim();
      if (result.accepted && !result.completed && message) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Could not open the installer",
            description: message,
          }),
        );
      }
    } catch (error) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Could not open the installer",
          description:
            error instanceof Error ? error.message : "The installer could not be opened.",
        }),
      );
    }
  });

  useEffect(() => {
    if (!window.desktopBridge || !notification) return;
    if (seenDesktopUpdateNotifications.has(notification.key)) return;
    // A download started from the sidebar already showed its own completion
    // toast with the release-notes link.
    if (state && notification.action === "install" && hasShownDesktopUpdateDownloadedToast(state)) {
      seenDesktopUpdateNotifications.add(notification.key);
      return;
    }
    seenDesktopUpdateNotifications.add(notification.key);

    if (activeToastRef.current !== null) {
      toastManager.close(activeToastRef.current);
      activeToastRef.current = null;
    }

    activeToastRef.current = toastManager.add(
      stackedThreadToast({
        type: "success",
        title: notification.title,
        description: notification.description,
        timeout: 0,
        actionVariant: "outline",
        actionProps: {
          children: notification.actionLabel,
          onClick: () => {
            void runAction();
          },
        },
        data: {
          hideCopyButton: true,
          leadingIcon: <DownloadIcon aria-hidden="true" className="size-4 text-success" />,
        },
      }),
    );
  }, [notification, runAction]);

  useEffect(
    () => () => {
      if (activeToastRef.current !== null) {
        toastManager.close(activeToastRef.current);
        activeToastRef.current = null;
      }
    },
    [],
  );

  return null;
}
