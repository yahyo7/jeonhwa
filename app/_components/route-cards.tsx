import type { RouteCardData } from "@/lib/call-events";

const KIND_LABEL: Record<RouteCardData["kind"], string> = { stt: "STT", llm: "LLM", tts: "TTS" };
const SCOPE_LABEL: Record<NonNullable<RouteCardData["label"]>, string> = {
  agent: "Phone agent",
  translate: "Subtitles",
  summary: "Summary",
};

/** The router overlay: which provider/model Speko picked for each hop. Newest first. */
export function RouteCards({ routes, max = 6 }: { routes: RouteCardData[]; max?: number }) {
  if (!routes.length) return null;
  return (
    <ul className="flex flex-col gap-1.5" aria-label="Speko routing">
      {[...routes]
        .reverse()
        .slice(0, max)
        .map((r, i) => (
          <li
            key={r.requestId ?? `${r.label}-${r.kind}-${r.provider}-${i}`}
            className="animate-[fadeIn_300ms_ease-out] rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5 font-mono text-[11px] leading-tight text-neutral-300"
          >
            {r.label ? <span className="text-neutral-500">{SCOPE_LABEL[r.label]} · </span> : null}
            <span className="text-emerald-300">{KIND_LABEL[r.kind]}</span>
            {r.language ? <span className="text-neutral-400"> · {r.language}</span> : null}
            <span className="text-neutral-500"> → </span>
            {r.provider}/{r.model}
            {r.latencyMs != null ? <span className="text-neutral-500"> · {r.latencyMs}ms</span> : null}
          </li>
        ))}
    </ul>
  );
}
