import {
  useCreateDestination,
  useDestinationEvents,
} from "@/apis/hooks/destinations";
import { kinds } from "./kinds";

/**
 * Adds a media server as a destination. It has nothing to fill in, so adding
 * it is one request, with every event its kind can receive.
 */
export const useAddServer = () => {
  const { data: catalog } = useDestinationEvents();
  const create = useCreateDestination();

  const add = (server: Destination.Kind, onSuccess?: () => void) =>
    create.mutate(
      {
        kind: server,
        name: kinds[server].label,
        config: {},
        events:
          catalog?.kinds.find((entry) => entry.kind === server)?.events ?? [],
      },
      { onSuccess },
    );

  return { add, ready: !!catalog && !create.isPending, error: create.error };
};
