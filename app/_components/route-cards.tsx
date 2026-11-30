import type { RouteCardData } from "@/lib/call-events";

const KIND: Record<RouteCardData["kind"], { label: string; tone: string }> = {
  stt: { label: "STT", tone: "bg-sky-400/15 text-sky-300" },
  llm: { label: "LLM", tone: "bg-violet-400/15 text-violet-300" },
  tts: { label: "TTS", tone: "bg-emerald-400/15 text-emerald-300" },
};

const SCOPE: Record<NonNullable<RouteCardData["label"]>, string> = {
  agent: "Phone agent",
  translate: "Subtitles",
  summary: "Summary voice",
};

const DEFAULT_SCOPE: Record<RouteCardData["kind"], string> = {
  stt: "Your voice",
  llm: "Understanding",
  tts: "Reply voice",
};

/** The router overlay: which provider/model Speko picked for each step. Newest first. */
export function RouteCards({ routes, max = 6 }: { routes: RouteCardData[]; max?: number }) {
  if (!routes.length) return null;
  return (
    <section aria-label="Speko routing" className="flex flex-col gap-1.5">
      <p className="text-[11px] font-medium uppercase tracking-wider text-neutral-500">Routed by Speko</p>
      <ul className="flex flex-col gap-1.5">
        {[...routes]
          .reverse()
          .slice(0, max)
          .map((r, i) => (
            <li
              key={r.requestId ?? `${r.label}-${r.kind}-${r.provider}-${i}`}
              className="flex animate-[fadeIn_300ms_ease-out] items-center gap-2.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-2"
            >
              <span className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${KIND[r.kind].tone}`}>
                {KIND[r.kind].label}
              </span>
              <div className="min-w-0 flex-1 leading-tight">
                <p className="text-[11px] text-neutral-500">
                  {r.label ? SCOPE[r.label] : DEFAULT_SCOPE[r.kind]}
                  {r.language ? ` · ${r.language}` : ""}
                </p>
                <p className="truncate text-[13px]">
                  <span className="font-semibold text-neutral-100">{r.provider}</span>
                  <span className="text-neutral-400"> / {r.model}</span>
                </p>
              </div>
              {r.latencyMs != null ? (
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-neutral-500">{r.latencyMs}ms</span>
              ) : null}
            </li>
          ))}
      </ul>
    </section>
  );
}
