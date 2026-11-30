// Runs one call end to end on the server and emits CallEvents for the UI:
// dial → live turns (sessions.stream) → per-turn ko→en translation → report → spoken summary.
// Started by /api/call and left running in the background; the browser follows via SSE.
import { pcmToWav } from "./audio";
import type { CallStatus, RouteCardData } from "./call-events";
import { demoUserLanguage, USER_LANGUAGES } from "./languages";
import { dialAgent, type PromptVariables } from "./speko/agent";
import { followCall, waitForReport } from "./speko/calls";
import { respond, synthesize, type RouteInfo } from "./speko/router";
import { saveCallLog } from "./replay";
import { emit, type StoredCall } from "./store";

const SPEKO_STATUS: Record<string, CallStatus> = {
  connecting: "ringing",
  ringing: "ringing",
  active: "in_call",
  ended: "ended",
};

const card = (r: RouteInfo, label?: RouteCardData["label"]): RouteCardData => ({ ...r, label });

export async function runCall(
  call: StoredCall,
  opts: {
    to: string;
    agentId: string;
    variables: PromptVariables;
    businessNameKo: string;
    /** For the saved log → /replay. */
    businessDisplay: string;
    request: string;
    intakeRoutes: RouteCardData[];
  },
): Promise<void> {
  const lang = demoUserLanguage();
  const history: string[] = [];
  const translations: Promise<void>[] = [];
  let agentCardShown = false;
  let translateCardShown = false;

  try {
    emit(call, { type: "status", status: "dialing" });
    const dial = await dialAgent({
      to: opts.to,
      agentId: opts.agentId,
      variables: opts.variables,
      metadata: { taskId: call.taskId, callId: call.id },
    });
    call.sessionId = dial.sessionId;
    console.log(`call ${call.id} → session ${dial.sessionId}`);
    if (dial.status === "dialing-stub") throw new Error("Phone calling isn't enabled on this Speko workspace.");

    await followCall(
      dial.sessionId,
      {
        onStatus: (s) => {
          const mapped = SPEKO_STATUS[s];
          if (mapped && mapped !== "ended") emit(call, { type: "status", status: mapped });
        },
        onEvent: (type) => {
          if (type === "sip.ringing") emit(call, { type: "status", status: "ringing" });
        },
        onTurn: (turn) => {
          if (turn.source !== "agent" && turn.source !== "user") return;
          if (turn.text.trim() === "Ended the call") return; // hang-up marker, not speech
          const speaker = turn.source === "agent" ? "agent" : "business";
          emit(call, { type: "turn", index: turn.index, speaker, ko: turn.text, at: turn.startedAt });

          if (speaker === "agent" && !agentCardShown && turn.provider && turn.model) {
            agentCardShown = true;
            emit(call, {
              type: "route",
              route: { kind: "llm", language: "ko", provider: turn.provider, model: turn.model, region: "", latencyMs: null, requestId: null, label: "agent" },
            });
          }

          const context = history.slice(-3).join("\n");
          history.push(`${speaker === "agent" ? "AI" : opts.businessNameKo}: ${turn.text}`);
          translations.push(
            translate(turn.text, speaker, context, lang)
              .then(({ data, route }) => {
                emit(call, { type: "translation", index: turn.index, en: data.trim() });
                if (!translateCardShown) {
                  translateCardShown = true;
                  emit(call, { type: "route", route: card(route, "translate") });
                }
              })
              .catch((err) => console.error("translate failed", err)),
          );
        },
      },
      AbortSignal.timeout(7 * 60_000),
    );

    await Promise.allSettled(translations);
    emit(call, { type: "status", status: "ended" });

    const report = await waitForReport(dial.sessionId, 90_000);
    if (!report) throw new Error("The call ended, but the summary didn't arrive. Try reloading in a minute.");
    const c = report.custom as Record<string, string | undefined>;
    const summaryEn = c.summary_en || "The call ended. See the transcript for details.";

    let audioWavBase64: string | null = null;
    try {
      const tts = await synthesize(summaryEn, { language: lang, objective: "latency" });
      emit(call, { type: "route", route: card(tts.route, "summary") });
      audioWavBase64 = Buffer.from(pcmToWav(tts.data.pcm, tts.data.sampleRate)).toString("base64");
    } catch (err) {
      console.error("summary tts failed", err);
    }

    emit(call, {
      type: "result",
      result: {
        outcome: report.outcome,
        confirmedDatetime: c.confirmed_datetime ?? "",
        confirmedName: c.confirmed_name ?? "",
        thingsToBring: c.things_to_bring_en ?? "",
        alternative: c.alternative_en ?? "",
        summaryEn,
        audioWavBase64,
      },
    });
  } catch (err) {
    console.error("call failed", err);
    emit(call, { type: "error", message: friendlyError(err) });
    emit(call, { type: "status", status: "failed" });
  } finally {
    call.done = true;
    if (call.sessionId) {
      await saveCallLog({
        sessionId: call.sessionId,
        businessName: opts.businessDisplay,
        request: opts.request,
        intakeRoutes: opts.intakeRoutes,
        events: call.events.map((e) => (e.type === "result" ? { ...e, result: { ...e.result, audioWavBase64: null } } : e)),
      }).catch((err) => console.error("saving call log failed", err));
    }
  }
}

function translate(ko: string, speaker: "agent" | "business", context: string, lang: keyof typeof USER_LANGUAGES) {
  return respond<string>({
    system:
      `You write live subtitles for a phone call in Korea. Translate the Korean line into ${USER_LANGUAGES[lang].translateTo}. ` +
      "Short, natural, spoken style. Keep names as written. 외국인등록증 = ARC. 초진 = first visit. 카카오톡 = KakaoTalk. " +
      "Output only the translation, no quotes.",
    user: `${context ? `Earlier:\n${context}\n\n` : ""}${speaker === "agent" ? "AI assistant" : "Business"} says: ${ko}`,
    objective: "latency",
    // 200 truncated subtitles mid-sentence on DeepSeek Flash (M3); 400+ came back whole.
    maxOutputTokens: 500,
    temperature: 0.2,
  });
}

function friendlyError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes("business declaration")) return "Calling isn't enabled yet: the Speko workspace needs its business declaration.";
  if (/rate|limit|429/i.test(msg)) return "Too many calls right now. Try again in a few minutes.";
  if (msg.startsWith("Refusing to dial")) return "That number isn't allowed for this demo.";
  return msg.length < 140 ? msg : "The call couldn't be completed. Try again.";
}
