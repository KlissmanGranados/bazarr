// Navigation blocker utility using React Router's useBlocker with Mantine confirmation modal

import { useEffect, useRef } from "react";
import { useBlocker } from "react-router";
import { modals } from "@mantine/modals";
import { t } from "@/i18n";

export const usePrompt = (when: boolean, message: string) => {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      when && currentLocation.pathname !== nextLocation.pathname,
  );

  const prevWhen = useRef(when);

  useEffect(() => {
    if (blocker.state === "blocked" && prevWhen.current === when) {
      modals.openConfirmModal({
        title: t("Unsaved Changes"),
        children: message,
        labels: { confirm: t("Leave"), cancel: t("Stay") },
        confirmProps: { color: "red" },
        onConfirm: () => blocker.proceed(),
        onCancel: () => blocker.reset(),
        closeOnCancel: true,
        closeOnConfirm: true,
      });
    }
    prevWhen.current = when;
  }, [blocker, message, when]);

  useEffect(() => {
    if (!when) return;

    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = message;
    };

    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [when, message]);
};
