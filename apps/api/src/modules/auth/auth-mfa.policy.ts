import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const MFA_SETUP_TTL_MS = 10 * 60_000;
export function encodeBase32(bytes: Uint8Array): string {
  let acc = 0, bits = 0, result = "";
  for (const byte of bytes) { acc = (acc << 8) | byte; bits += 8; while (bits >= 5) { bits -= 5; result += alphabet[(acc >>> bits) & 31]; } }
  if (bits) result += alphabet[(acc << (5 - bits)) & 31];
  return result;
}
export function decodeBase32(secret: string): Buffer {
  let acc = 0, bits = 0; const bytes: number[] = [];
  for (const c of secret) { const n = alphabet.indexOf(c); if (n < 0) throw new Error("Invalid authenticator key"); acc = (acc << 5) | n; bits += 5; if (bits >= 8) { bits -= 8; bytes.push((acc >>> bits) & 255); } }
  return Buffer.from(bytes);
}
export function totpAtCounter(secret: string, counter: number): string {
  const time = Buffer.alloc(8); time.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac("sha1", decodeBase32(secret)).update(time).digest();
  const offset = hmac[hmac.length - 1]! & 15;
  return String((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
export function matchTotp(secret: string, code: string, now = Date.now(), lastCounter = -1): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const step = Math.floor(now / 30_000);
  for (const offset of [0, -1, 1]) { const counter = step + offset; if (counter >= 0 && counter > lastCounter && timingSafeEqual(Buffer.from(totpAtCounter(secret, counter)), Buffer.from(code))) return counter; }
  return null;
}
export function recoveryHash(code: string): string | null {
  const normalized = code.trim().replace(/[ -]/g, "").toLowerCase();
  return /^[a-f0-9]{20}$/.test(normalized) ? createHash("sha256").update(normalized).digest("hex") : null;
}
export function createMfaMaterial() {
  const secret = encodeBase32(randomBytes(20));
  const recoveryCodes = Array.from({ length: 8 }, () => randomBytes(10).toString("hex").match(/.{5}/g)!.join("-"));
  return { secret, recoveryCodes, hashes: recoveryCodes.map(code => recoveryHash(code)!) };
}
// Domain-separated encryption. AES-GCM protects integrity as well as secrecy.
function encryptionKey(root: string) { return Buffer.from(hkdfSync("sha256", Buffer.from(root), Buffer.from("rh-platform-mfa-v1"), Buffer.from("aes-256-gcm"), 32)); }
export function sealMfa(value: string, root: string, purpose: string): string {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", encryptionKey(root), iv);
  cipher.setAAD(Buffer.from(purpose));
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv.toString("base64url"), encrypted.toString("base64url"), cipher.getAuthTag().toString("base64url")].join(".");
}
export function openMfa(value: string, root: string, purpose: string): string {
  const parts = value.split("."); if (parts.length !== 3) throw new Error("Invalid encrypted value");
  const [iv, body, tag] = parts.map(p => Buffer.from(p, "base64url"));
  if (iv?.length !== 12 || tag?.length !== 16 || !body) throw new Error("Invalid encrypted value");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(root), iv); decipher.setAAD(Buffer.from(purpose)); decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
}
