import { createContext, useContext } from "react";
import type { PublicTenantSettings } from "./settings.types";

export const SettingsContext = createContext<{
  settings: PublicTenantSettings | null; isLoading: boolean; isError: boolean; refetch: () => Promise<unknown>;
}>({ settings: null, isLoading: true, isError: false, refetch: async () => undefined });

export function useTenantSettings() { return useContext(SettingsContext); }
