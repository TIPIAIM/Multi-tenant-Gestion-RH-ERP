/** The billing screen must remain usable without mounting the ERP shell. */
export function resolveSaasRoute(blocked: boolean, pathname: string): "workspace" | "recovery" | "redirect" {
  if (!blocked) return "workspace";
  return pathname.replace(/\/+$/, "").toLowerCase() === "/abonnement" ? "recovery" : "redirect";
}
