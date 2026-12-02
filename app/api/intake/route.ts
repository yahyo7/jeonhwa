// POST /api/intake — the user's English request → a confirmed phone task.
//   multipart: audio=<16kHz mono WAV>   or   JSON: { "text": "..." }
// Router STT (en) → Router LLM (TaskJSON, zod-validated) → Router TTS (en confirmation).
// Every Router hop returns its route so the UI can show the provider/model cards.
import { pcmToWav } from "@/lib/audio";
import { contactPhone, getContact } from "@/lib/contacts";
import { demoUserLanguage } from "@/lib/languages";
import { respond, RouterError, synthesize, transcribe, type RouteInfo } from "@/lib/speko/router";
import { allow, clientIp } from "@/lib/rate-limit";
import { saveTask } from "@/lib/store";
import { displayDateEn, displayTimeEn, intakeSystemPrompt, TASK_JSON_SCHEMA, TaskSchema } from "@/lib/task";

const MAX_AUDIO_BYTES = 3 * 1024 * 1024; // ~90s of 16kHz mono PCM

export async function POST(request: Request) {
  // 15 requests / 10 min per visitor, 300 / hour overall.
  if (!allow(`intake:${clientIp(request)}`, 15, 10 * 60_000) || !allow("intake:all", 300, 60 * 60_000)) {
    return fail(429, "Too many requests. Try again in a few minutes.");
  }
  const lang = demoUserLanguage();
  const routes: RouteInfo[] = [];

  try {
    // 1. Speech → text (or accept typed text).
    let transcript: string;
    const type = request.headers.get("content-type") ?? "";
    if (type.startsWith("multipart/form-data")) {
      const audio = (await request.formData()).get("audio");
      if (!(audio instanceof Blob) || audio.size === 0) return fail(400, "No audio received. Try recording again.");
      if (audio.size > MAX_AUDIO_BYTES) return fail(400, "That recording is too long. Keep it under a minute.");
      const stt = await transcribe(new Uint8Array(await audio.arrayBuffer()), { language: lang, objective: "quality" });
      routes.push(stt.route);
      transcript = stt.data.text.trim();
    } else {
      const body = (await request.json().catch(() => ({}))) as { text?: unknown };
      transcript = typeof body.text === "string" ? body.text.trim() : "";
    }
    if (!transcript) return fail(422, "I didn't catch that. Try again a little closer to the mic.", routes);

    // 2. Text → structured task.
    const llm = await respond<unknown>({
      system: intakeSystemPrompt(),
      user: transcript,
      schema: { name: "phone_task", schema: TASK_JSON_SCHEMA },
      // balanced ≈ 2s (DeepSeek Flash) vs quality ≈ 4–6s (Claude); both produced valid tasks in M2 tests.
      objective: "balanced",
      maxOutputTokens: 600,
      temperature: 0.2,
    });
    routes.push(llm.route);
    const parsed = TaskSchema.safeParse(llm.data);
    if (!parsed.success) {
      console.error("intake: task failed validation", parsed.error.issues);
      return fail(502, "Couldn't turn that into a call. Try saying it another way.", routes, transcript);
    }
    const task = parsed.data;

    // 3. Spoken confirmation (or a clarifying question) in the user's language.
    const say = task.clarificationEn ?? task.confirmationEn;
    const tts = await synthesize(say, { language: lang, objective: "latency" });
    routes.push(tts.route);
    const audioWavBase64 = Buffer.from(pcmToWav(tts.data.pcm, tts.data.sampleRate)).toString("base64");

    if (task.clarificationEn) {
      return Response.json({ kind: "clarify", transcript, question: task.clarificationEn, audioWavBase64, routes });
    }

    const contact = getContact(task.businessId)!;
    const saved = saveTask({ task, transcript, routes });
    return Response.json({
      kind: "task",
      taskId: saved.id,
      transcript,
      business: { nameEn: contact.nameEn, nameKo: contact.nameKo, category: contact.category, area: contact.area },
      businessHasNumber: Boolean(contactPhone(contact)),
      request: task.requestEn,
      customerName: task.customerName,
      dateEn: task.date ? displayDateEn(task.date) : null,
      timesEn: task.preferredTimes.map(displayTimeEn),
      partySize: task.partySize,
      goalKo: task.goalKo,
      confirmationEn: task.confirmationEn,
      audioWavBase64,
      routes,
    });
  } catch (err) {
    console.error("intake failed", err);
    const msg = err instanceof RouterError && err.status === 429 ? "Speko is busy. Try again in a moment." : "Something went wrong. Try again.";
    return fail(502, msg, routes);
  }
}

function fail(status: number, error: string, routes: RouteInfo[] = [], transcript?: string) {
  return Response.json({ kind: "error", error, routes, transcript }, { status });
}
