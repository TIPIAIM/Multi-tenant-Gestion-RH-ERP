import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AUTH_STATE_CHECK_EVENT } from "../../lib/api";
import {
  changePasswordRequest,
  loginRequest,
  logoutRequest,
  restoreSessionRequest,
  type AuthenticatedUser,
  type LoginInput,
} from "./auth.api";

import { AuthContext, type AuthContextValue } from "./auth.context";

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [isBootstrapping, setIsBootstrapping] = useState(true);

  useEffect(() => {
    /**
     * IMPORTANT :
     * Ne pas protéger cet effet avec un useRef "hasRestoredSession".
     *
     * En React 18/19 avec StrictMode en développement, React exécute
     * volontairement :
     *
     *   setup -> cleanup -> setup
     *
     * Si le premier cleanup annule la mise à jour puis qu'un useRef empêche
     * le second setup de s'exécuter, setIsBootstrapping(false) n'est jamais
     * appelé et l'application reste figée sur le loader.
     */
    let active = true;

    const bootstrapSession = async (): Promise<void> => {
      try {
        const restoredUser = await restoreSessionRequest();

        if (active) {
          setUser(restoredUser);
        }
      } catch (error) {
        /**
         * Une absence de session, un cookie expiré ou une indisponibilité
         * ponctuelle de l'API ne doit jamais bloquer le rendu de l'application.
         */
        if (active) {
          setUser(null);
        }

        if (import.meta.env.DEV) {
          console.warn(
            "[RH] Restauration de session impossible. Affichage de la connexion.",
            error,
          );
        }
      } finally {
        /**
         * C'est la garantie principale :
         * chaque exécution active du bootstrap libère toujours le routeur.
         */
        if (active) {
          setIsBootstrapping(false);
        }
      }
    };

    void bootstrapSession();

    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(
    async (input: LoginInput): Promise<AuthenticatedUser> => {
      const authenticatedUser = await loginRequest(input);

      // Discard both query and mutation caches before entering another session.
      // No cached HR response from an earlier account should survive login.
      queryClient.clear();
      setUser(authenticatedUser);
      setIsBootstrapping(false);

      return authenticatedUser;
    },
    [queryClient],
  );

  const logout = useCallback(async (): Promise<void> => {
    try {
      await logoutRequest();
    } finally {
      queryClient.clear();
      setUser(null);
      setIsBootstrapping(false);
    }
  }, [queryClient]);

  const changePassword = useCallback(async (input: { currentPassword: string; newPassword: string }) => {
    const updated = await changePasswordRequest(input);
    queryClient.clear();
    setUser(updated);
  }, [queryClient]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    let checking = false;
    const recheck = async () => {
      if (checking || document.visibilityState === "hidden") return;
      checking = true;
      try {
        const current = await restoreSessionRequest();
        if (!active) return;
        if (!current || current.id !== user.id || current.tenantId !== user.tenantId || current.role !== user.role || current.mustChangePassword !== user.mustChangePassword) {
          queryClient.clear();
          setUser(current);
        }
      } catch { /* A temporary network/database outage does not erase a valid session. */ }
      finally { checking = false; }
    };
    const check = () => { void recheck(); };
    window.addEventListener("focus", check);
    window.addEventListener(AUTH_STATE_CHECK_EVENT, check);
    const timer = window.setInterval(check, 60_000);
    return () => {
      active = false;
      window.removeEventListener("focus", check);
      window.removeEventListener(AUTH_STATE_CHECK_EVENT, check);
      window.clearInterval(timer);
    };
  }, [user, queryClient]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isAuthenticated: Boolean(user),
      isBootstrapping,
      login,
      changePassword,
      logout,
    }),
    [user, isBootstrapping, login, changePassword, logout],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}
