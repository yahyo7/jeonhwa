// Fetch a finished call's detail + report and save to .data/reports/<id>.json.
//   pnpm report <sessionId>
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
import { mkdir, writeFile } from "node:fs/promises";
import { speko } from "../lib/speko/client";

async function main() {
  const id = process.argv[2];
  if (!id) throw new Error("usage: pnpm report <sessionId>");
  const s = speko();
  const settle = <T>(p: Promise<T>) => p.catch((e: Error) => ({ error: e.message }));
  const [detail, report, events] = await Promise.all([
    settle(s.calls.get(id)),
    settle(s.calls.report(id)),
    settle(s.calls.events(id)),
  ]);
  await mkdir(".data/reports", { recursive: true });
  const out = `.data/reports/${id}.json`;
  await writeFile(out, JSON.stringify({ detail, report, events }, null, 2));
  console.log(`saved ${out}`);
}
main().catch((e) => { console.error(`✗ ${e instanceof Error ? e.message : e}`); process.exit(1); });
