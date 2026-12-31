import { useCallback, useContext, useMemo } from "react";
import { ModalSettings, useModals as useMantineModals } from "@mantine/modals";
import { t } from "@/i18n";
import { ModalComponent, ModalIdContext } from "./WithModal";

export const useModals = () => {
  const { openContextModal: openMantineContextModal, ...rest } =
    useMantineModals();

  const openContextModal = useCallback(
    <ARGS extends {}>(
      modal: ModalComponent<ARGS>,
      props: ARGS,
      settings?: ModalSettings,
    ) => {
      // The modal's own title is fixed text marked with msg(); a title given by
      // the caller is already what it wants to show.
      const title = modal.settings?.title;

      openMantineContextModal(modal.modalKey, {
        ...modal.settings,
        ...(typeof title === "string" && { title: t(title) }),
        ...settings,
        innerProps: props,
      });
    },
    [openMantineContextModal],
  );

  const closeContext = useCallback(
    (modal: ModalComponent) => {
      rest.closeModal(modal.modalKey);
    },
    [rest],
  );

  const id = useContext(ModalIdContext);

  const closeSelf = useCallback(() => {
    if (id) {
      rest.closeModal(id);
    }
  }, [id, rest]);

  // TODO: Performance
  return useMemo(
    () => ({ openContextModal, closeContext, closeSelf, ...rest }),
    [closeContext, closeSelf, openContextModal, rest],
  );
};
