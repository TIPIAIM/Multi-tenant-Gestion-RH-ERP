export function passwordPolicyError(password: string): string | null {
  if (password.length < 12) return "Le mot de passe doit contenir au moins 12 caractères.";
  if (new TextEncoder().encode(password).byteLength > 72) return "Le mot de passe ne doit pas dépasser 72 octets UTF-8.";
  return null;
}
