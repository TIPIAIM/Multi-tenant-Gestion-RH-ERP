import axios from "axios";
import { api, setSelectedTenantSlug } from "../../lib/api";

export type AuthenticatedUser = {
  id: string; tenantId: string; agentId?: string | null;
  fullName: string; email: string;
  role: "TENANT_ADMIN" | "DIRECTION" | "RH_MANAGER" | "SERVICE_MANAGER" | "AGENT";
  isActive: boolean; mustChangePassword: boolean;
  emailVerifiedAt?: string | null; lastLoginAt?: string | null;
  createdAt?: string; updatedAt?: string;
};
export type LoginInput = { email: string; password: string; verificationCode?: string };
type ApiSuccess<T> = { success: true; data: T };
type SessionRestorePayload = {
  authenticated: boolean; user: AuthenticatedUser | null;
  tenant: { id: string; slug: string } | null;
};
export async function loginRequest(input: LoginInput): Promise<AuthenticatedUser> {
  const response = await api.post<ApiSuccess<{
    user: AuthenticatedUser; tenant: { id: string; slug: string };
  }>>("/auth/login", {
    email: input.email.trim().toLowerCase(), password: input.password,
    ...(input.verificationCode?.trim() ? { verificationCode: input.verificationCode.trim() } : {}),
  });
  setSelectedTenantSlug(response.data.data.tenant.slug);
  // A successful POST alone does not prove that the browser accepted the cookies.
  try {
    const currentUser = await getCurrentUser();
    if (currentUser.id !== response.data.data.user.id || currentUser.tenantId !== response.data.data.tenant.id) {
      throw new Error("Le navigateur a conservé une autre session. Déconnectez-vous de celle-ci ou effacez les cookies de la plateforme avant de réessayer.");
    }
    return currentUser;
  } catch (error) {
    if (isUnauthorizedError(error)) {
      throw new Error("La session n'a pas été enregistrée par le navigateur. Vérifiez que les cookies sont autorisés et que la plateforme utilise une adresse compatible.", { cause: error });
    }
    throw error;
  }
}
let pendingRestore: Promise<AuthenticatedUser | null> | undefined;
async function fetchSession(): Promise<SessionRestorePayload> {
  const request = () => api.get<ApiSuccess<SessionRestorePayload>>("/auth/session", { timeout: 10_000 });
  try {
    return (await request()).data.data;
  } catch (error) {
    if (!axios.isAxiosError(error) || error.response?.data?.error?.code !== "AUTH_REFRESH_CONFLICT") throw error;
    // In another browser tab a renewal may be completing; try the new cookie once.
    await new Promise<void>(resolve => setTimeout(resolve, 200));
    return (await request()).data.data;
  }
}
export async function restoreSessionRequest(): Promise<AuthenticatedUser | null> {
  // StrictMode can mount the provider twice; never renew the same session twice.
  pendingRestore ??= fetchSession()
    .then(data => {
      if (data.authenticated && data.user && data.tenant) {
        setSelectedTenantSlug(data.tenant.slug);
        return data.user;
      }
      return null;
    }).finally(() => { pendingRestore = undefined; });
  return pendingRestore;
}
export async function getCurrentUser(): Promise<AuthenticatedUser> {
  const response = await api.get<ApiSuccess<{ user: AuthenticatedUser }>>("/auth/me");
  return response.data.data.user;
}
export async function refreshSession(): Promise<AuthenticatedUser> {
  const response = await api.post<ApiSuccess<{ user: AuthenticatedUser }>>("/auth/refresh");
  return response.data.data.user;
}
export async function logoutRequest(): Promise<void> { await api.post("/auth/logout"); }
export async function changePasswordRequest(input: {
  currentPassword: string; newPassword: string;
}): Promise<AuthenticatedUser> {
  const response = await api.post<ApiSuccess<{ user: AuthenticatedUser }>>("/auth/change-password", input);
  return response.data.data.user;
}
export function isUnauthorizedError(error: unknown): boolean {
  return axios.isAxiosError(error) && error.response?.status === 401;
}
export function getApiErrorCode(error: unknown): string | undefined {
  return axios.isAxiosError(error) ? error.response?.data?.error?.code : undefined;
}
export function getApiErrorMessage(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as {
      message?: string; error?: string | { message?: string; code?: string };
    } | undefined;
    if (typeof data?.error === "object" && data.error?.message) return data.error.message;
    if (typeof data?.error === "string" && data.error.trim()) return data.error;
    if (data?.message) return data.message;
    if (error.code === "ECONNABORTED") return "Le serveur met trop de temps à répondre.";
    if (!error.response) return "Impossible de joindre le serveur RH.";
  }
  if (error instanceof Error && error.message) return error.message;
  return "Une erreur est survenue.";
}
