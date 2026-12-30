/** The billing screen must remain usable without mounting the ERP shell. */
export function resolveSaasRoute(blocked: boolean, pathname: string, owner = false): "workspace" | "recovery" | "owner" | "redirect" {
  if (owner) return pathname.replace(/\/+$/, "").toLowerCase() === "/abonnement" ? "owner" : "redirect";
  if (!blocked) return "workspace";
  return pathname.replace(/\/+$/, "").toLowerCase() === "/abonnement" ? "recovery" : "redirect";
}
