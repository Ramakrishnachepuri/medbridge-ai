// Named testers: whether the signed-in account is a named tester (GET /auth/options tester), set by WorkspaceView.
import { createContext, useContext } from "react";

export const TesterContext = createContext(false);

export function useTester(): boolean {
  return useContext(TesterContext);
}
