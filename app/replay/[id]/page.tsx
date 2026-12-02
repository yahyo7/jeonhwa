import { Suspense } from "react";
import { getReplay } from "@/lib/replay";
import { ReplayPlayer } from "./replay-player";

// /replay/<sessionId>            phone-width layout
// /replay/<sessionId>?vertical=1 9:16 canvas scaled to the window (screen-record at 1080×1920)
// &clean=1 hides controls · &skip=0 keeps long silences · &rebuild=1 re-fetches from Speko
// &at=<seconds> freezes one moment (frame capture for video)
export default function ReplayPage(props: PageProps<"/replay/[id]">) {
  return (
    <Suspense fallback={<p className="p-8 text-neutral-500">Loading the call…</p>}>
      <ReplayContent {...props} />
    </Suspense>
  );
}

async function ReplayContent({ params, searchParams }: PageProps<"/replay/[id]">) {
  const { id } = await params;
  const q = await searchParams;
  const flag = (k: string) => q[k] === "1";
  const loaded = await getReplay(id, { rebuild: flag("rebuild") }).then(
    (data) => ({ data, error: null }),
    (err: unknown) => ({ data: null, error: err instanceof Error ? err.message : "Couldn't load this call." }),
  );
  if (!loaded.data) {
    return (
      <main className="mx-auto max-w-md p-8">
        <p className="text-rose-300">{loaded.error}</p>
      </main>
    );
  }
  const atRaw = typeof q.at === "string" ? Number(q.at) : NaN;
  const at = Number.isFinite(atRaw) && atRaw >= 0 ? atRaw : null;
  return (
    <ReplayPlayer
      data={loaded.data}
      vertical={flag("vertical")}
      clean={flag("clean") || at != null}
      skipSilence={q.skip !== "0"}
      at={at}
    />
  );
}
