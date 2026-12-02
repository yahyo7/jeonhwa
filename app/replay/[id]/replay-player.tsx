"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ResultCard } from "@/app/_components/call-view";
import { RouteCards } from "@/app/_components/route-cards";
import type { ReplayData } from "@/lib/replay";

const LEAD_S = 0.25; // show a subtitle slightly before the audio — early reads better than late
const GAP_S = 2.5; // silences longer than this are skipped when skipSilence is on
const CANVAS = { w: 432, h: 768 }; // logical 9:16 canvas; scaled to the window (×2.5 = 1080×1920)

export function ReplayPlayer({
  data,
  vertical,
  clean,
  skipSilence,
  at = null,
}: {
  data: ReplayData;
  vertical: boolean;
  clean: boolean;
  skipSilence: boolean;
  /** ?at=<seconds>: render one frozen moment (no audio) — used to capture frames for video. */
  at?: number | null;
}) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [t, setT] = useState(at ?? 0);
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(at != null);
  const [ended, setEnded] = useState(false);
  const [scale, setScale] = useState(1);
  const canvasHost = useRef<HTMLDivElement | null>(null);

  const lines = data.lines;
  const firstStart = lines[0]?.start ?? 0;
  const lastEnd = lines.at(-1)?.end ?? data.durationS;
  const answeredAt = Math.max(0, firstStart - 2.2);

  // Playback clock + silence skipping.
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      const a = audio.current;
      if (a) {
        const now = a.currentTime;
        if (skipSilence) {
          const next = lines.find((l) => l.start > now);
          const prev = [...lines].reverse().find((l) => l.start <= now);
          const gapFrom = prev ? prev.end : 0;
          if (next && now > gapFrom + 0.4 && next.start - gapFrom > GAP_S && next.start - now > 0.9) {
            a.currentTime = next.start - 0.7;
          }
        }
        setT(a.currentTime);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, skipSilence, lines]);

  // 9:16 canvas: scale the logical canvas to fit the window.
  useEffect(() => {
    if (!vertical || !canvasHost.current) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setScale(Math.min(width / CANVAS.w, height / CANVAS.h));
    });
    ro.observe(canvasHost.current);
    return () => ro.disconnect();
  }, [vertical]);

  const toggle = useCallback(() => {
    const a = audio.current;
    if (!a) return;
    if (!started) {
      a.currentTime = Math.max(0, firstStart - 1.5);
      setStarted(true);
      setEnded(false);
    }
    if (a.paused) void a.play().then(() => setPlaying(true)).catch(() => {});
    else {
      a.pause();
      setPlaying(false);
    }
  }, [started, firstStart]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

  const shown = useMemo(() => lines.filter((l) => l.start - LEAD_S <= t), [lines, t]);
  const routes = useMemo(() => data.routes.filter((r) => r.at <= t).map((r) => r.route), [data.routes, t]);
  const showResult = ended || t >= lastEnd + 0.6;
  const inCall = t >= answeredAt && !showResult;
  const elapsed = Math.max(0, Math.floor(t - answeredAt));
  const status = showResult ? "Call ended" : inCall ? "On the call" : started ? "Ringing…" : "Recorded call";

  const body = (
    <div className={`flex h-full flex-col gap-4 ${vertical ? "px-5 pb-6 pt-7" : ""}`}>
      <header className="flex flex-col gap-1">
        <div className="flex items-baseline justify-between">
          <h1 className="text-lg font-semibold tracking-tight">
            Jeonhwa <span className="font-normal text-neutral-400">전화</span>
          </h1>
          <span className="text-[11px] text-neutral-500">powered by Speko</span>
        </div>
        {data.request ? <p className="text-sm text-neutral-400">“{data.request}”</p> : null}
      </header>

      <div className="flex items-center justify-between rounded-xl border border-white/10 bg-neutral-900 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden
            className={`size-2.5 rounded-full ${inCall ? "animate-pulse bg-emerald-400" : "bg-neutral-500"}`}
          />
          <div>
            <p className="text-sm font-medium">{status}</p>
            <p lang="ko" className="text-xs text-neutral-500">
              {data.businessName}
            </p>
          </div>
        </div>
        {inCall ? (
          <span className="font-mono text-sm tabular-nums text-neutral-400">
            {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}
          </span>
        ) : null}
      </div>

      {vertical && showResult ? null : <Subtitles lines={shown} vertical={vertical} />}

      {showResult && data.result ? <ResultCard result={data.result} /> : null}

      <div className={vertical ? "mt-auto" : ""}>
        <RouteCards routes={routes} max={vertical ? 4 : 6} />
      </div>
    </div>
  );

  // No overlay on the final frame: the result card is the shot the video ends on.
  const controls =
    clean || ended || (playing && started) ? null : (
      <button
        type="button"
        onClick={toggle}
        className="absolute inset-0 flex items-center justify-center bg-neutral-950/60 text-lg font-semibold"
      >
        <span className="rounded-full bg-white px-6 py-3 text-neutral-950">{started ? "Resume" : "▶ Play call"}</span>
      </button>
    );

  const audioEl = (
    <audio
      ref={audio}
      src={data.audioUrl}
      preload="auto"
      onEnded={() => {
        setPlaying(false);
        setEnded(true);
      }}
    />
  );

  if (vertical) {
    return (
      <div ref={canvasHost} className="fixed inset-0 flex items-start justify-center overflow-hidden bg-black" onClick={clean ? toggle : undefined}>
        <div
          className="relative overflow-hidden bg-neutral-950"
          style={{ width: CANVAS.w, height: CANVAS.h, transform: `scale(${scale})`, transformOrigin: "top center" }}
        >
          {body}
          {controls}
        </div>
        {audioEl}
      </div>
    );
  }

  return (
    <main className="relative mx-auto flex w-full max-w-md flex-1 flex-col px-5 pb-10 pt-8" onClick={clean ? toggle : undefined}>
      {body}
      {controls}
      {audioEl}
    </main>
  );
}

function Subtitles({ lines, vertical }: { lines: ReplayData["lines"]; vertical: boolean }) {
  const end = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [lines.length]);

  // Vertical: only the last few lines, newest biggest. Normal: the whole conversation so far.
  const visible = vertical ? lines.slice(-3) : lines;
  return (
    <ol
      className={`flex flex-col gap-3 ${vertical ? "min-h-0 flex-1 justify-end overflow-hidden" : ""}`}
      // Older lines fade out at the top instead of being cut by the edge.
      style={vertical ? { maskImage: "linear-gradient(to bottom, transparent, black 22%)" } : undefined}
    >
      {visible.map((l, i) => {
        const current = i === visible.length - 1;
        return (
          <li
            key={l.index}
            className={`animate-[fadeIn_250ms_ease-out] rounded-xl px-4 py-3 transition-opacity ${
              l.speaker === "agent" ? "bg-white/5" : "border border-white/10"
            } ${current ? "opacity-100" : "opacity-50"}`}
          >
            <p className="mb-1 text-[11px] uppercase tracking-wide text-neutral-500">
              {l.speaker === "agent" ? "AI agent" : "Business"}
            </p>
            <p lang="ko" className={`leading-snug text-neutral-100 ${vertical && current ? "text-[20px] font-medium" : "text-[17px]"}`}>
              {l.ko}
            </p>
            <p className={`mt-1 leading-snug text-neutral-400 ${vertical && current ? "text-[16px]" : "text-sm"}`}>{l.en}</p>
          </li>
        );
      })}
      <div ref={end} />
    </ol>
  );
}
