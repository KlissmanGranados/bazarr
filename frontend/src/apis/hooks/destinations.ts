import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { QueryKeys } from "@/apis/queries/keys";
import api from "@/apis/raw";

const listKey = [QueryKeys.System, QueryKeys.Destinations];
const updateKey = [...listKey, "update"];

export const useDestinations = () =>
  useQuery({
    queryKey: listKey,
    queryFn: () => api.destinations.list(),
  });

export const useDestinationEvents = () =>
  useQuery({
    queryKey: [...listKey, "events"],
    queryFn: () => api.destinations.events(),
  });

const useRefreshDestinations = () => {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: listKey, exact: true });
};

export const useCreateDestination = () => {
  const refresh = useRefreshDestinations();
  return useMutation({
    mutationFn: (destination: Destination.Input) =>
      api.destinations.create(destination),
    onSuccess: refresh,
  });
};

/** Optimistic: the list shows the change at once and reverts if saving fails. */
export const useUpdateDestination = () => {
  const client = useQueryClient();
  const refresh = useRefreshDestinations();

  return useMutation({
    mutationKey: updateKey,
    // One request at a time, so quick toggles reach the server in order.
    scope: { id: "destinations-update" },
    mutationFn: (param: { id: number; changes: Destination.Changes }) =>
      api.destinations.update(param.id, param.changes),
    onMutate: async ({ id, changes }) => {
      await client.cancelQueries({ queryKey: listKey, exact: true });
      const previous = client.getQueryData<Destination.Item[]>(listKey);
      client.setQueryData<Destination.Item[]>(listKey, (items) =>
        items?.map((item) => (item.id === id ? { ...item, ...changes } : item)),
      );
      return { previous };
    },
    onError: (_error, _param, context) => {
      client.setQueryData(listKey, context?.previous);
    },
    onSettled: () => {
      // A refetch while other changes are pending would undo them on screen.
      if (client.isMutating({ mutationKey: updateKey }) === 1) {
        return refresh();
      }
    },
  });
};

export const useDeleteDestination = () => {
  const refresh = useRefreshDestinations();
  return useMutation({
    mutationFn: (id: number) => api.destinations.remove(id),
    onSuccess: refresh,
  });
};

export const useTestDestination = () =>
  useMutation({
    mutationFn: (destination: Pick<Destination.Input, "kind" | "config">) =>
      api.destinations.test(destination),
  });
