// Phone-number safety helpers. Rule: never log a full number, never dial off-allowlist.

const E164 = /^\+[1-9]\d{6,14}$/;

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return `${phone.startsWith("+") ? "+" : ""}***${digits.slice(-4)}`;
}

export function dialAllowlist(): string[] {
  return (process.env.DIAL_ALLOWLIST ?? "")
    .split(",")
    .map((n) => n.trim())
    .filter(Boolean);
}

/** Throws unless `to` is valid E.164 and exactly matches an allowlist entry. */
export function assertDialAllowed(to: string): void {
  if (!E164.test(to)) throw new Error(`Refusing to dial ${maskPhone(to)}: not E.164`);
  const list = dialAllowlist();
  if (list.some((n) => n.includes("X"))) {
    throw new Error("DIAL_ALLOWLIST still has placeholder XXXX values — fill it in .env.local");
  }
  if (!list.includes(to)) {
    throw new Error(`Refusing to dial ${maskPhone(to)}: not in DIAL_ALLOWLIST`);
  }
}
