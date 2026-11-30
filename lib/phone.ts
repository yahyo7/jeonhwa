// Phone-number safety helpers. Rule: never log a full number, never dial off-allowlist.
// Two allowlists: the static DIAL_ALLOWLIST (env: my phone + consenting businesses) and
// short-lived tester entries (tester mode: a passcode holder may call only their own phone).

const E164 = /^\+[1-9]\d{6,14}$/;

export function isE164(phone: string): boolean {
  return E164.test(phone);
}

/** Normalize user input like "010-1234-5678" or "+1 (415) 555-0100" to E.164 (KR default). */
export function normalizePhone(input: string): string | null {
  const trimmed = input.trim();
  const digits = trimmed.replace(/\D/g, "");
  let e164: string;
  if (trimmed.startsWith("+")) e164 = `+${digits}`;
  else if (digits.startsWith("010") || digits.startsWith("0")) e164 = `+82${digits.slice(1)}`;
  else if (digits.length === 10) e164 = `+1${digits}`;
  else e164 = `+${digits}`;
  return isE164(e164) ? e164 : null;
}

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

// ─── Tester entries (in-memory, expire) ─────────────────────────────

const g = globalThis as typeof globalThis & { __jeonhwaTempAllow?: Map<string, number> };
const tempAllow = (g.__jeonhwaTempAllow ??= new Map<string, number>());

export function allowTemporarily(phone: string, ttlMs = 60 * 60_000): void {
  if (!isE164(phone)) throw new Error(`Refusing to allow ${maskPhone(phone)}: not E.164`);
  tempAllow.set(phone, Date.now() + ttlMs);
}

function temporarilyAllowed(phone: string): boolean {
  const until = tempAllow.get(phone);
  if (until && until > Date.now()) return true;
  tempAllow.delete(phone);
  return false;
}

/** Throws unless `to` is valid E.164 and on the static list or a live tester entry. */
export function assertDialAllowed(to: string): void {
  if (!isE164(to)) throw new Error(`Refusing to dial ${maskPhone(to)}: not E.164`);
  const list = dialAllowlist();
  if (list.some((n) => n.includes("X"))) {
    throw new Error("DIAL_ALLOWLIST still has placeholder XXXX values — fill it in .env.local");
  }
  if (!list.includes(to) && !temporarilyAllowed(to)) {
    throw new Error(`Refusing to dial ${maskPhone(to)}: not in DIAL_ALLOWLIST`);
  }
}
