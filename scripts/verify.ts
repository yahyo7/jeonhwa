// Verification against the real Speko APIs: models, STT, TTS, LLM, agent, optional test dial.
//   pnpm verify           → models, STT, TTS, LLM, agent upsert (no phone call)
//   pnpm verify --dial    → also dials TEST_PHONE once and streams the live session
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });

import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { pcmToWav } from "../lib/audio";
import { requireEnv } from "../lib/env";
import { maskPhone } from "../lib/phone";
import { dialAgent, upsertAgent } from "../lib/speko/agent";
import { speko } from "../lib/speko/client";
import { demoUserLanguage, USER_LANGUAGES } from "../lib/languages";
import { listModels, respond, synthesize, transcribe, type RouteInfo } from "../lib/speko/router";

// User side speaks DEMO_USER_LANGUAGE (default en); the call side is always Korean.
const USER_LANG = demoUserLanguage();
const LANGS = [USER_LANG, "ko"] as const;
const TTS_SAMPLES: Record<string, string> = {
  en: "Got it. I'll call the clinic and book you in for Saturday morning.",
  uz: "Xo'p, men klinikaga qo'ng'iroq qilib, shanba kuni ertalabga yozdiraman.",
  ru: "Хорошо, я позвоню в клинику и запишу вас на субботу утром.",
  ko: "안녕하세요, 저는 고객님을 대신해서 전화드린 AI 비서예요.",
};

const OUT = ".data/verify";
const results: { step: string; ok: boolean; note: string }[] = [];

const fmtRoute = (r: RouteInfo) =>
  `${r.kind.toUpperCase()}${r.language ? ` · ${r.language}` : ""} → ${r.provider}/${r.model} @${r.region} · ${r.latencyMs}ms`;

async function step(name: string, fn: () => Promise<string>) {
  console.log(`\n━━ ${name}`);
  try {
    const note = await fn();
    results.push({ step: name, ok: true, note });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.log(`  ✗ ${msg}`);
    results.push({ step: name, ok: false, note: msg });
  }
}

async function main() {
  requireEnv("SPEKO_API_KEY");
  await mkdir(OUT, { recursive: true });
  const dial = process.argv.includes("--dial");
  // --only=ko limits steps 1–3 to those languages; "--only=ko --dial" skips straight to the call path.
  const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7).split(",");
  const want = (lang: string) => !only || only.includes(lang);

  // 1. Which STT/TTS models does the Router rank for the user language + ko?
  await step(`1. Router models for ${LANGS.join(" / ")}`, async () => {
    const all = await listModels({});
    const lines: string[] = [`${all.length} models total`];
    console.log(`  catalog: ${all.length} models`);
    for (const kind of ["stt", "tts"] as const) {
      for (const language of LANGS.filter(want)) {
        const models = await listModels({ kind, language, objective: "quality" });
        const top = models.slice(0, 4).map((m) => `${m.provider}/${m.id}`).join(", ");
        console.log(`  ${kind} ${language}: ${models.length} → ${top || "(none)"}`);
        lines.push(`${kind}/${language}=${models.length}`);
      }
    }
    await writeFile(`${OUT}/models.json`, JSON.stringify(all, null, 2));
    return lines.join(" ");
  });

  // 2. STT on the fixture clips, quality vs latency (the "why routing" shot).
  for (const [lang, file] of LANGS.filter(want).map((l) => [l, `fixtures/${l}.wav`] as const)) {
    await step(`2. STT ${lang} (${file})`, async () => {
      if (!existsSync(file)) throw new Error(`${file} missing — record a 5s WAV clip`);
      const audio = new Uint8Array(await readFile(file));
      const notes: string[] = [];
      for (const objective of ["quality", "latency"] as const) {
        const { data, route } = await transcribe(audio, { language: lang, objective });
        console.log(`  [${objective}] ${fmtRoute(route)}  req=${route.requestId}`);
        console.log(`    "${data.text}"`);
        notes.push(`${objective}: ${route.provider}/${route.model}`);
      }
      return notes.join("; ");
    });
  }

  // 3. TTS in the user language + Korean, saved so you can listen.
  for (const lang of LANGS.filter(want)) {
    const text = TTS_SAMPLES[lang];
    await step(`3. TTS ${lang}`, async () => {
      const { data, route } = await synthesize(text, { language: lang });
      const out = `${OUT}/tts-${lang}.wav`;
      await writeFile(out, pcmToWav(data.pcm, data.sampleRate));
      console.log(`  ${fmtRoute(route)} → ${out} (${data.pcm.byteLength} bytes)`);
      return `${route.provider}/${route.model}`;
    });
  }

  // 4. LLM round trip (translation is what M4 needs most).
  await step(`4. LLM ko→${USER_LANG} translation`, async () => {
    const { data, route } = await respond<string>({
      system: `Translate the Korean phone-call line into ${USER_LANGUAGES[USER_LANG].translateTo}. Output only the translation.`,
      user: "네, 토요일 오전 10시 30분에 예약 가능합니다. 외국인등록증 가지고 오세요.",
      maxOutputTokens: 200,
    });
    console.log(`  ${fmtRoute(route)}\n    "${data}"`);
    return `${route.provider}/${route.model}`;
  });

  // 5. Create or patch the Korean agent from prompts/.
  let agentId: string | undefined;
  await step("5. Agent upsert (ko-KR / latency)", async () => {
    const { agent, created } = await upsertAgent();
    agentId = agent.id;
    console.log(`  ${created ? "created" : "updated"} ${agent.id} · voice=${agent.voice ?? "(default)"}`);
    if (created) console.log(`  → put SPEKO_AGENT_ID=${agent.id} in .env.local`);
    return agent.id;
  });

  // 6. One real call to TEST_PHONE, only with --dial.
  if (!dial) {
    console.log("\n(skipping dial — rerun with --dial to call TEST_PHONE)");
  } else {
    await step("6. Dial TEST_PHONE + live session stream", async () => {
      if (!agentId) throw new Error("no agent (step 5 failed)");
      const to = requireEnv("TEST_PHONE");
      const call = await dialAgent({
        to,
        agentId,
        variables: {
          customer_name: "Yahyo (야흐요)",
          business_name: "강남피부과",
          goal_ko: "이번 주 토요일 오전에 피부과 진료 예약을 하고 싶습니다.",
          goal_short_ko: "토요일 오전 진료 예약",
          details_ko: "선호 시간: 토요일 오전 10시~12시. 초진입니다.",
          fallback_goal_ko: "가능한 다른 시간이나 온라인/카카오톡 예약 방법을 확인합니다.",
        },
        metadata: { source: "verify" },
      });
      console.log(`  session=${call.sessionId} status=${call.status} to=${maskPhone(call.to)} from=${call.from}`);
      if (call.status === "dialing-stub") throw new Error("dialing-stub: managed telephony not configured on this org");

      // Live stream: proves we can build subtitles without webhooks.
      const stop = AbortSignal.timeout(6 * 60_000);
      const turns: unknown[] = [];
      for await (const ev of speko().sessions.stream(call.sessionId, { signal: stop })) {
        if (ev.type === "status") console.log(`  [status] ${ev.status}`);
        if (ev.type === "event") console.log(`  [event] ${ev.event.event_type}`);
        if (ev.type === "transcript") {
          turns.push(ev.turn);
          console.log(`  [${ev.turn.source}] ${ev.turn.text}  (${ev.turn.startedAt})`);
        }
        if (ev.type === "end") break;
      }
      await writeFile(`${OUT}/stream-turns.json`, JSON.stringify(turns, null, 2));

      const report = await speko().calls.report(call.sessionId).catch((e: Error) => ({ error: e.message }));
      await writeFile(`${OUT}/report.json`, JSON.stringify(report, null, 2));
      console.log(`  report saved → ${OUT}/report.json (check transcript entry shape + timestamps)`);
      return `session ${call.sessionId}, ${turns.length} live turns`;
    });
  }

  console.log("\n━━ Summary");
  for (const r of results) console.log(`  ${r.ok ? "✓" : "✗"} ${r.step}: ${r.note}`);
  process.exitCode = results.every((r) => r.ok) ? 0 : 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? `✗ ${err.message}` : err);
  process.exit(1);
});
