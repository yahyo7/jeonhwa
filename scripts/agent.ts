// Create or patch the Korean phone agent from prompts/agent-system-prompt-ko.md.
//   pnpm agent
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
import { loadAgentPrompt, upsertAgent } from "../lib/speko/agent";

async function main() {
  const { systemPrompt, firstMessage } = await loadAgentPrompt();
  const { agent, created } = await upsertAgent();
  console.log(`${created ? "created" : "patched"} ${agent.id} (${agent.intent.language}, ${agent.intent.optimizeFor})`);
  console.log(`prompt ${systemPrompt.length} chars · firstMessage: ${firstMessage}`);
  if (created) console.log(`→ put SPEKO_AGENT_ID=${agent.id} in .env.local`);
}

main().catch((e) => {
  console.error(`✗ ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
