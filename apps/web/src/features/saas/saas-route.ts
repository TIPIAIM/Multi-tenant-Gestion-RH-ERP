/** The billing screen must remain usable without mounting the ERP shell. */
export function resolveSaasRoute(blocked: boolean, pathname: string, owner = false, billingAllowed = true): "workspace" | "recovery" | "owner" | "redirect" | "unavailable" {
  if (owner) return pathname.replace(/\/+$/, "").toLowerCase() === "/abonnement" ? "owner" : "redirect";
  if (!blocked) return !billingAllowed && pathname.replace(/\/+$/, "").toLowerCase() === "/abonnement" ? "unavailable" : "workspace";
  return pathname.replace(/\/+$/, "").toLowerCase() === "/abonnement" ? "recovery" : "redirect";
}
