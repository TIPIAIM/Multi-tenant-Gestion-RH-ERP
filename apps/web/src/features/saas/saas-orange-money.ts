export function normalizePayerPhone(value: string): string | null {
  const national = value.trim().replace(/[\s-]/g, "").replace(/^(?:\+224|00224)/, "");
  return /^6\d{8}$/.test(national) ? national : null;
}

export function orangeMoneyCode(recipient: string, amount: number): string | null {
  if (!/^6\d{8}$/.test(recipient) || !Number.isSafeInteger(amount) || amount <= 0) return null;
  return "*144*1*1*" + recipient + "*" + amount + "*2*1*VOTRE_CODE_SECRET#";
}

export function formatGuineanPhone(value: string) {
  return /^\d{9}$/.test(value) ? value.replace(/(\d{3})(\d{3})(\d{3})/, "$1 $2 $3") : value;
}