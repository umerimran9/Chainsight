import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, type Dispatch, type SetStateAction } from "react";

// The router owns this cache for the current tab, including while a module is unmounted.
export function useModuleState<T>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const client = useQueryClient();
  const { data } = useQuery<T>({
    queryKey: ["module-state", key],
    queryFn: skipToken,
    initialData: initial,
    staleTime: Infinity,
    gcTime: Infinity,
  });

  const set = useCallback((update: SetStateAction<T>) => {
    client.setQueryData<T>(["module-state", key], (previous) => {
      const current = previous === undefined ? initial : previous;
      return typeof update === "function" ? (update as (value: T) => T)(current) : update;
    });
  }, [client, initial, key]);

  return [data === undefined ? initial : data, set];
}
