import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  loginRequest,
  logoutRequest,
  restoreSessionRequest,
  type AuthenticatedUser,
  type LoginInput,
} from "./auth.api";

type AuthContextValue = {
  user: AuthenticatedUser | null;
  isAuthenticated: boolean;
  isBootstrapping: boolean;
  login: (input: LoginInput) => Promise<AuthenticatedUser>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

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

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isAuthenticated: Boolean(user),
      isBootstrapping,
      login,
      logout,
    }),
    [user, isBootstrapping, login, logout],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error("useAuth doit être utilisé dans AuthProvider.");
  }

  return context;
}
