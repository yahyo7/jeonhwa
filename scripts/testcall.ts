// M1: dial TEST_PHONE with a fixed booking task; you role-play the receptionist.
//   pnpm testcall normal | full | kakao | hold
// Prints live turns, then the post-call result, and saves .data/reports/<id>.json.
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
import { mkdir, writeFile } from "node:fs/promises";
import { requireEnv } from "../lib/env";
import { maskPhone } from "../lib/phone";
import { dialAgent, upsertAgent } from "../lib/speko/agent";
import { followCall, waitForReport } from "../lib/speko/calls";

const SCENARIOS = {
  normal: "Say Saturday morning is fine; accept 10:30 when offered; mention bringing the ARC (외국인등록증).",
  full: "Say Saturday is fully booked (토요일은 예약이 다 찼어요). See if it asks for alternatives.",
  kakao: "Say you only take bookings via KakaoTalk channel (카카오톡으로만 예약 받아요).",
  hold: "Say 잠시만요 and stay silent ~10s, then come back and accept a time.",
} as const;

/** Next Saturday in Korea time, formatted to be SPOKEN ("12월 5일 토요일"). Computed here, never by the LLM. */
function nextSaturdayKo(): string {
  const now = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Seoul" }));
  const d = new Date(now);
  d.setDate(now.getDate() + ((6 - now.getDay() + 7) % 7 || 7));
  return `${d.getMonth() + 1}월 ${d.getDate()}일 토요일`;
}

async function main() {
  const scenario = (process.argv[2] ?? "normal") as keyof typeof SCENARIOS;
  if (!(scenario in SCENARIOS)) throw new Error(`scenario must be one of: ${Object.keys(SCENARIOS).join(", ")}`);
  const to = requireEnv("TEST_PHONE");
  const date = nextSaturdayKo();

  const { agent } = await upsertAgent(); // always run with the latest prompt
  console.log(`\n📞 Scenario "${scenario}" — your role: ${SCENARIOS[scenario]}`);
  console.log(`   Dialing ${maskPhone(to)} in a moment (caller ID will be Speko's US number)…\n`);

  const call = await dialAgent({
    to,
    agentId: agent.id,
    variables: {
      customer_name: "Yahyo (야흐요)",
      business_name: "강남피부과",
      goal_ko: `${date} 오전에 피부과 초진 예약을 하고 싶습니다.`,
      goal_short_ko: `${date} 오전 진료 예약`,
      details_ko: `날짜: ${date}. 선호 시간: 오전 10시 30분, 11시, 11시 30분 순서. 초진입니다.`,
      fallback_goal_ko: "가능한 다른 날짜·시간, 또는 온라인/카카오톡 예약 방법을 확인합니다.",
    },
    metadata: { source: "testcall", scenario },
  });
  console.log(`session ${call.sessionId}`);

  const started = Date.now();
  const t = () => `${((Date.now() - started) / 1000).toFixed(0).padStart(3)}s`;
  await followCall(
    call.sessionId,
    {
      onStatus: (s) => console.log(`${t()}  · ${s}`),
      onTurn: (turn) => console.log(`${t()}  ${turn.source === "agent" ? "🤖" : "🧑"} ${turn.text}`),
    },
    AbortSignal.timeout(6 * 60_000),
  );

  console.log("\n…waiting for post-call analysis");
  const result = await waitForReport(call.sessionId);
  if (!result) throw new Error("no report after 60s — try: pnpm report " + call.sessionId);

  await mkdir(".data/reports", { recursive: true });
  await writeFile(`.data/reports/${call.sessionId}.json`, JSON.stringify(result.raw, null, 2));

  const c = result.custom;
  console.log(`\n━━ Result (${scenario})`);
  console.log(`outcome:   ${result.outcome}`);
  console.log(`time:      ${c.confirmed_datetime || "—"}   name: ${c.confirmed_name || "—"}`);
  console.log(`bring:     ${c.things_to_bring_en || "—"}`);
  console.log(`alt:       ${c.alternative_en || "—"}`);
  console.log(`summary:   ${c.summary_en || result.summaryKo}`);
  const flagged = Object.entries(result.criteria).filter(([, v]) => v.result === "failure");
  console.log(`checks:    ${flagged.length ? "" : "no failures"}`);
  for (const [k, v] of flagged) console.log(`  ✗ ${k}: ${v.rationale}`);
  console.log(`saved .data/reports/${call.sessionId}.json`);
}

main().catch((e) => {
  console.error(`✗ ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
