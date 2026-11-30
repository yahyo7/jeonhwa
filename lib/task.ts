// TaskJSON: what the LLM extracts from the user's request, plus the deterministic
// helpers that turn it into the Korean call variables. Dates/times are formatted in
// code, never by a model (M1 finding: the agent mis-states computed dates).
import { z } from "zod";
import { CONTACT_IDS, CONTACTS, getContact } from "./contacts";
import type { PromptVariables } from "./speko/agent";

export const TaskSchema = z.object({
  businessId: z.enum(CONTACT_IDS),
  requestEn: z.string().min(1),
  customerName: z.string().min(1),
  customerNameKo: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  preferredTimes: z.array(z.string().regex(/^\d{2}:\d{2}$/)).max(4),
  partySize: z.number().int().positive().nullable(),
  goalKo: z.string().min(1),
  notesKo: z.string(),
  confirmationEn: z.string().min(1),
  clarificationEn: z.string().nullable(),
});
export type Task = z.infer<typeof TaskSchema>;

const nullable = (type: string, extra: object = {}) => ({ type: [type, "null"], ...extra });

/** Hand-written strict JSON schema (every property required, no extras) for Router structured output. */
export const TASK_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "businessId", "requestEn", "customerName", "customerNameKo", "date", "preferredTimes",
    "partySize", "goalKo", "notesKo", "confirmationEn", "clarificationEn",
  ],
  properties: {
    businessId: { type: "string", enum: CONTACT_IDS },
    requestEn: { type: "string", description: "Short English label, e.g. 'First-visit dermatology appointment'" },
    customerName: { type: "string" },
    customerNameKo: { type: "string", description: "Customer name transliterated to Hangul" },
    date: nullable("string", { description: "YYYY-MM-DD, copied from the calendar list, or null" }),
    preferredTimes: { type: "array", items: { type: "string", description: "HH:MM 24h" } },
    partySize: nullable("integer"),
    goalKo: {
      type: "string",
      description:
        "One polite Korean sentence: WHAT to book only. No day/date/time words at all (no 내일, 오늘, 토요일, 오전, 오후, 시) — those are added separately.",
    },
    notesKo: { type: "string", description: "Extra details in Korean (first visit, allergies…), or empty" },
    confirmationEn: { type: "string", description: "One short spoken English sentence confirming what you'll do" },
    clarificationEn: nullable("string", { description: "If the request is too unclear to call, ask ONE short question; else null" }),
  },
} as const;

// ─── Dates (Asia/Seoul) ─────────────────────────────────────────────

const KO_DAYS = ["일", "월", "화", "수", "목", "금", "토"];
const EN_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function seoulToday(): Date {
  const s = new Date().toLocaleString("en-US", { timeZone: "Asia/Seoul" });
  const d = new Date(s);
  d.setHours(12, 0, 0, 0);
  return d;
}

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** The next 14 days as "YYYY-MM-DD Sat" so the LLM copies a date instead of computing one. */
export function calendarLines(days = 14): string[] {
  const today = seoulToday();
  return Array.from({ length: days }, (_, i) => {
    const d = new Date(today);
    d.setDate(today.getDate() + i);
    return `${iso(d)} ${EN_DAYS[d.getDay()]}${i === 0 ? " (today)" : i === 1 ? " (tomorrow)" : ""}`;
  });
}

/** "2026-12-05" → "12월 5일 토요일" (spoken form for the agent). */
export function spokenDateKo(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(y, m - 1, d, 12);
  return `${m}월 ${d}일 ${KO_DAYS[dt.getDay()]}요일`;
}

/** "2026-12-05" → "Sat, Dec 5". */
export function displayDateEn(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(y, m - 1, d, 12).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

/** "10:30" → "오전 10시 30분", "14:00" → "오후 2시". */
export function spokenTimeKo(hhmm: string): string {
  const [h, min] = hhmm.split(":").map(Number);
  const period = h < 12 ? "오전" : "오후";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${period} ${h12}시${min ? ` ${min}분` : ""}`;
}

/** "14:00" → "2:00 PM". */
export function displayTimeEn(hhmm: string): string {
  const [h, min] = hhmm.split(":").map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(min).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

// ─── Prompt + call variables ────────────────────────────────────────

export function intakeSystemPrompt(): string {
  const businesses = CONTACTS.map((c) => `- ${c.id}: ${c.nameEn} (${c.nameKo}) — ${c.category}, ${c.area}`).join("\n");
  return [
    "You turn a foreign resident's spoken English request into a phone task for a Korean-speaking AI agent.",
    "Pick the single best matching business from this list (only these ids exist):",
    businesses,
    "",
    "Calendar (Korea time). If a day is mentioned, copy its date from this list exactly; never compute dates:",
    ...calendarLines(),
    "",
    "Rules:",
    "- 'morning' = 10:00, 10:30, 11:00; 'afternoon' = 14:00, 15:00; 'evening' = 18:00, 19:00. Max 4 times, best first.",
    "- partySize only for restaurant tables; null for clinics, salons and everything else.",
    "- If the user gives no name, use \"Customer\" / \"고객\".",
    "- goalKo is polite 해요체/하십시오체 Korean and says only WHAT to book. Never put day/date/time words in it",
    "  (내일, 오늘, 토요일, 오전, 오후, 시…); the date and times are added from the other fields.",
    "- confirmationEn: warm, one sentence, mentions the business, day and time window, e.g.",
    "  \"I'll call Gangnam Dermatology and ask for a first-visit appointment this Saturday morning.\"",
    "- If the request isn't something a phone call can do, set clarificationEn to one short question.",
  ].join("\n");
}

/** Turn a validated task into the agent's {{variables}} (all Korean, all formatted in code). */
export function toCallVariables(task: Task): PromptVariables {
  const contact = getContact(task.businessId);
  if (!contact) throw new Error(`unknown business ${task.businessId}`);
  const day = task.date ? spokenDateKo(task.date) : "가능한 가장 빠른 날";
  const times = task.preferredTimes.map(spokenTimeKo);
  const details = [
    `날짜: ${day}.`,
    times.length ? `선호 시간: ${times.join(", ")} 순서.` : "시간은 상관없습니다.",
    task.partySize ? `인원: ${task.partySize}명.` : "",
    task.notesKo,
  ]
    .filter(Boolean)
    .join(" ");
  return {
    customer_name: `${task.customerName} (${task.customerNameKo})`,
    business_name: contact.nameKo,
    goal_ko: `${day}${times[0] ? ` ${times[0]}쯤` : ""} — ${task.goalKo}`,
    goal_short_ko: `${day} 예약`,
    details_ko: details,
    fallback_goal_ko: "가능한 다른 날짜·시간, 또는 온라인/카카오톡 예약 방법을 확인합니다.",
  };
}
