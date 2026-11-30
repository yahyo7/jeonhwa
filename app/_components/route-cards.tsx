import type { RouteInfo } from "@/lib/speko/router";

const KIND_LABEL: Record<RouteInfo["kind"], string> = { stt: "STT", llm: "LLM", tts: "TTS" };

/** The router overlay: which provider/model Speko picked for each hop. Newest first. */
export function RouteCards({ routes }: { routes: RouteInfo[] }) {
  if (!routes.length) return null;
  return (
    <ul className="flex flex-col gap-1.5" aria-label="Speko routing">
      {[...routes].reverse().map((r) => (
        <li
          key={r.requestId ?? `${r.kind}-${r.provider}-${r.latencyMs}`}
          className="animate-[fadeIn_300ms_ease-out] rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5 font-mono text-[11px] leading-tight text-neutral-300"
        >
          <span className="text-emerald-300">{KIND_LABEL[r.kind]}</span>
          {r.language ? <span className="text-neutral-400"> · {r.language}</span> : null}
          <span className="text-neutral-500"> → </span>
          {r.provider}/{r.model}
          <span className="text-neutral-500"> · {r.latencyMs}ms</span>
        </li>
      ))}
    </ul>
  );
}
