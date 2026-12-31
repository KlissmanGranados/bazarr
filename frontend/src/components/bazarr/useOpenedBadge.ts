import { useCallback, useState } from "react";

// A table rebuilds its cells on every status refresh, which would close a badge
// keeping its own state, so the page holds which row's details are open.
export const useOpenedBadge = () => {
  const [openedId, setOpenedId] = useState<number | null>(null);

  return useCallback(
    (id: number) => ({
      opened: openedId === id,
      onOpenedChange: (opened: boolean) =>
        setOpenedId((current) => {
          if (opened) {
            return id;
          }

          // Opening another row must survive this one closing itself.
          return current === id ? null : current;
        }),
    }),
    [openedId],
  );
};
