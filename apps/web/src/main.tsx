import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import {
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { AuthProvider } from "./features/auth/AuthProvider";
import { TenantSettingsProvider } from "./features/settings/TenantSettingsProvider";
import ActionTooltip from "./components/ActionTooltip";
import "./styles/global.css";
import "./styles/ui-system.css";
import "./styles/tenant-appearance.css";
import "./styles/design-system.css";
import "./styles/compact-workspace.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
    mutations: {
      retry: 0,
    },
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <TenantSettingsProvider><App /><ActionTooltip /></TenantSettingsProvider>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
