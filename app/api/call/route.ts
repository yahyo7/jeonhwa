// POST /api/call  { taskId, passcode?, testerPhone? }  →  { callId }
// Dials by stored taskId (the browser never supplies the business number).
// Tester mode: with TESTER_PASSCODE, a passcode holder may enter the number to call (their OWN
// phone; they play the business): allowed for 1h, capped at TESTER_MAX_CALLS and per visitor.
// Without a passcode configured (local dev), an entered number must already be on DIAL_ALLOWLIST.
import { timingSafeEqual } from "node:crypto";
import { runCall } from "@/lib/call-runner";
import { contactPhone, getContact } from "@/lib/contacts";
import { assertDialAllowed, allowTemporarily, maskPhone, normalizePhone } from "@/lib/phone";
import { allow, clientIp } from "@/lib/rate-limit";
import { upsertAgent } from "@/lib/speko/agent";
import { countTesterCall, createCall, getTask, testerCallCount } from "@/lib/store";
import { toCallVariables } from "@/lib/task";

let agentIdCache: string | undefined;
async function agentId(): Promise<string> {
  agentIdCache ??= process.env.SPEKO_AGENT_ID?.trim() || (await upsertAgent()).agent.id;
  return agentIdCache;
}

function passcodeOk(given: unknown): boolean {
  const expected = process.env.TESTER_PASSCODE?.trim();
  // No passcode: only OK on localhost dev. A public deployment without one would let
  // anyone with the URL make the agent call the allowlisted numbers.
  if (!expected) return process.env.NODE_ENV !== "production";
  if (typeof given !== "string") return false;
  const a = Buffer.from(given.trim());
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { taskId?: unknown; passcode?: unknown; testerPhone?: unknown };
  const stored = typeof body.taskId === "string" ? getTask(body.taskId) : undefined;
  if (!stored) return fail(404, "That request expired. Record it again.");
  if (!passcodeOk(body.passcode)) return fail(401, "Wrong passcode.");
  if (!allow(`call:${clientIp(request)}`, 10, 60 * 60_000)) return fail(429, "Too many calls. Try again later.");

  const contact = getContact(stored.task.businessId);
  if (!contact) return fail(400, "Unknown business.");

  let to: string | undefined;
  if (typeof body.testerPhone === "string" && body.testerPhone.trim()) {
    const phone = normalizePhone(body.testerPhone);
    if (!phone) return fail(400, "Enter your number with country code, like +1 415 555 0100 or 010-1234-5678.");
    const max = Number(process.env.TESTER_MAX_CALLS ?? 3);
    if (testerCallCount(phone) >= max) return fail(429, `You've used all ${max} test calls for this number.`);
    // Fail closed: only a configured passcode can grant a new number temporary permission.
    // Without one (local dev, reachable on the LAN), the number must already be on DIAL_ALLOWLIST.
    if (process.env.TESTER_PASSCODE?.trim()) allowTemporarily(phone);
    countTesterCall(phone);
    to = phone;
    console.log(`tester call → ${maskPhone(phone)} (${testerCallCount(phone)}/${max})`);
  } else {
    to = contactPhone(contact);
  }

  if (!to) return fail(400, "Enter the phone number the agent should call.");
  try {
    assertDialAllowed(to);
  } catch {
    return fail(403, "That number isn't allowed for this demo.");
  }

  let id: string;
  try {
    id = await agentId();
  } catch (err) {
    console.error("agent lookup failed", err);
    return fail(502, "Couldn't reach Speko. Try again.");
  }

  const call = createCall(stored.id);
  void runCall(call, {
    to,
    agentId: id,
    variables: toCallVariables(stored.task),
    businessNameKo: contact.nameKo,
    businessDisplay: `${contact.nameKo} · ${contact.nameEn}`,
    request: stored.transcript,
    intakeRoutes: stored.routes,
  });
  return Response.json({ callId: call.id });
}

function fail(status: number, error: string) {
  return Response.json({ error }, { status });
}
