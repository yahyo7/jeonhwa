// Build (or rebuild) the cached replay for a call: pnpm replay <sessionId>
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
import { getReplay } from "../lib/replay";

async function main() {
  const id = process.argv[2];
  if (!id) throw new Error("usage: pnpm replay <sessionId>");
  const r = await getReplay(id, { rebuild: true });
  console.log(`offset ${r.offsetS}s · ${r.lines.length} lines · ${r.routes.length} route cards · audio ${r.durationS.toFixed(1)}s`);
  for (const l of r.lines) console.log(`${l.start.toFixed(1).padStart(6)}–${l.end.toFixed(1).padStart(5)} ${l.speaker.padEnd(8)} ${l.ko.slice(0, 22)} | ${l.en.slice(0, 40)}`);
  console.log(`result: ${r.result?.outcome} ${r.result?.confirmedDatetime}`);
  console.log(`open: /replay/${id}   (vertical: /replay/${id}?vertical=1)`);
}
main().catch((e) => { console.error(`✗ ${e instanceof Error ? e.message : e}`); process.exit(1); });
