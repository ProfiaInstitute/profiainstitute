import type { ReactNode } from "react";
import { AdminPanelVisibilityContext } from "@/components/admin/admin-panel-visibility-context";

export function AdminPanelVisibilityProvider({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}) {
  return (
    <AdminPanelVisibilityContext.Provider value={active}>
      {children}
    </AdminPanelVisibilityContext.Provider>
  );
}
