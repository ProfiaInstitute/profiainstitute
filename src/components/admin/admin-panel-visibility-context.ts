import { createContext, useContext } from "react";

export const AdminPanelVisibilityContext = createContext(true);

export function useAdminPanelActive() {
  return useContext(AdminPanelVisibilityContext);
}
