// Ad-hoc: transcribe any WAV. Usage: pnpm exec tsx scripts/stt-check.ts <file.wav> <lang> [objective]
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
import { readFile } from "node:fs/promises";
import { transcribe, type Objective } from "../lib/speko/router";

async function main() {
  const [file, language, objective = "quality"] = process.argv.slice(2);
  const audio = new Uint8Array(await readFile(file));
  const { data, route } = await transcribe(audio, { language: language || undefined, objective: objective as Objective });
  console.log(`${route.provider}/${route.model} ${route.latencyMs}ms → "${data.text}"`);
}
main().catch((e) => { console.error(`✗ ${e instanceof Error ? e.message : e}`); process.exit(1); });
