import axios, { type InternalAxiosRequestConfig } from "axios";
import { isSafeApiRequestPath } from "./api-request-path";

const configuredApiUrl = String(import.meta.env.VITE_API_URL ?? "")
  .trim().replace(/\/+$/, "") || "/api/v1";
function resolveApiBaseUrl(): string {
  try {
    const configured = new URL(configuredApiUrl);
    if (["localhost", "127.0.0.1", "[::1]"].includes(configured.hostname)
      && configured.pathname.startsWith("/api/")) return configured.pathname;
  } catch { /* Preserve relative API URLs supplied by the environment. */ }
  return configuredApiUrl;
}
const apiBaseUrl = resolveApiBaseUrl();
const TENANT_STORAGE_KEY = "fades_tenant_slug";

function normalizeTenantSlug(value?: string | null): string | null {
  return String(value ?? "").trim().toLowerCase() || null;
}
function getExplicitTenantSlug(): string | null {
  if (typeof window === "undefined") return null;
  return normalizeTenantSlug(new URLSearchParams(window.location.search).get("tenant"));
}
export function getSelectedTenantSlug(): string | null {
  if (typeof window === "undefined") return null;
  const querySlug = getExplicitTenantSlug();
  if (querySlug) {
    setSelectedTenantSlug(querySlug);
    return querySlug;
  }
  try { return normalizeTenantSlug(window.localStorage.getItem(TENANT_STORAGE_KEY)); }
  catch { return null; }
}
export function setSelectedTenantSlug(slug: string): void {
  if (typeof window === "undefined") return;
  const normalized = normalizeTenantSlug(slug);
  try {
    if (normalized) window.localStorage.setItem(TENANT_STORAGE_KEY, normalized);
    else window.localStorage.removeItem(TENANT_STORAGE_KEY);
  } catch { /* La connexion reste possible lorsque le stockage est bloqué. */ }
}
export function clearSelectedTenantSlug(): void {
  if (typeof window === "undefined") return;
  try { window.localStorage.removeItem(TENANT_STORAGE_KEY); } catch { /* Stockage indisponible. */ }
}
export const api = axios.create({
  baseURL: apiBaseUrl, withCredentials: true, timeout: 15_000, allowAbsoluteUrls: false,
  headers: { Accept: "application/json" },
});
export const AUTH_STATE_CHECK_EVENT = "rh:auth-state-check";
export const STORAGE_QUOTA_EVENT = "rh:storage-quota-exceeded";
function setTenantHeader(config: InternalAxiosRequestConfig, slug: string): void {
  config.headers.set("x-tenant-slug", slug);
}
api.interceptors.request.use((config) => {
  if (!isSafeApiRequestPath(config.url)) {
    throw new Error("Adresse de requête API non autorisée.");
  }
  config.baseURL = apiBaseUrl;
  config.allowAbsoluteUrls = false;
  // A finite storage quota can require a provider inventory before an upload.
  if (typeof FormData !== "undefined" && config.data instanceof FormData && config.timeout === 15_000) config.timeout = 90_000;
  const isLoginRequest = /\/auth\/login\/?(?:\?|$)/.test(config.url ?? "");
  // Les anciennes sélections ne doivent pas limiter une connexion ordinaire.
  const tenantSlug = isLoginRequest ? getExplicitTenantSlug() : getSelectedTenantSlug();
  if (tenantSlug) setTenantHeader(config, tenantSlug);
  else config.headers.delete("x-tenant-slug");
  return config;
});

api.interceptors.response.use(response => response, error => {
  const url = String(error?.config?.url ?? "");
  const isAuthEndpoint = /^\/auth\/(?:login|logout|session|refresh|me|change-password)(?:[/?]|$)/.test(url);
  const requiresChange = error?.response?.data?.error?.code === "AUTH_PASSWORD_CHANGE_REQUIRED";
  if (typeof window !== "undefined" && error?.response?.data?.error?.code === "STORAGE_QUOTA_EXCEEDED") {
    window.dispatchEvent(new CustomEvent(STORAGE_QUOTA_EVENT, { detail: error.response.data.error.details }));
  }
  if (typeof window !== "undefined" && ["SAAS_LICENSE_REQUIRED", "SAAS_MODULE_DISABLED"].includes(error?.response?.data?.error?.code)) {
    window.dispatchEvent(new Event("rh:saas-access-check"));
  }
  if (typeof window !== "undefined" && (requiresChange || (error?.response?.status === 401 && !isAuthEndpoint))) {
    window.dispatchEvent(new Event(AUTH_STATE_CHECK_EVENT));
  }
  return Promise.reject(error);
});
