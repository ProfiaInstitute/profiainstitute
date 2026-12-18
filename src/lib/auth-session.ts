import type { QueryClient } from "@tanstack/react-query";

export function resetSameUserAccessQueries(queryClient: QueryClient, userId: string) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ["my_roles", userId] }),
    queryClient.resetQueries({
      queryKey: ["admin", "facilitator-evaluation-access", userId],
    }),
    queryClient.resetQueries({
      queryKey: ["admin", "facilitator-evaluations", userId],
    }),
  ]);
}
