// Korean phone agent: load prompt from prompts/, create-or-patch on Speko, dial safely.
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { AgentRow, VoiceDialResult } from "@spekoai/sdk";
import { optionalEnv } from "../env";
import { assertDialAllowed } from "../phone";
import { speko } from "./client";

export const AGENT_NAME = "Jeonhwa · Korean phone assistant";
export const AGENT_INTENT = { language: "ko-KR", optimizeFor: "latency" } as const;

/** Every {{var}} the prompt + firstMessage use. Dial fails (400) if one is missing. */
export const PROMPT_VARIABLES = [
  { name: "customer_name", description: "Customer name, romanized + 한글" },
  { name: "business_name", description: "Business being called" },
  { name: "goal_ko", description: "One Korean sentence: the call goal" },
  { name: "goal_short_ko", description: "Short goal phrase for the greeting" },
  { name: "details_ko", description: "Preferred times, party size, notes (Korean)" },
  { name: "fallback_goal_ko", description: "What to ask for if the goal is impossible" },
] as const;

export type PromptVariables = Record<(typeof PROMPT_VARIABLES)[number]["name"], string>;

export interface AgentPrompt {
  systemPrompt: string;
  firstMessage: string;
}

/** prompts/agent-system-prompt-ko.md = system prompt, then a `---` fenced firstMessage block. */
export async function loadAgentPrompt(file = "prompts/agent-system-prompt-ko.md"): Promise<AgentPrompt> {
  const raw = await readFile(path.resolve(process.cwd(), file), "utf8");
  const [systemPrompt, firstBlock = ""] = raw.split(/^---\s*$/m);
  const firstMessage = firstBlock.match(/"([^"]+)"/)?.[1];
  if (!systemPrompt?.trim() || !firstMessage) {
    throw new Error(`${file}: expected system prompt, then '---', firstMessage in "quotes", '---'`);
  }
  if (!systemPrompt.includes("AI 비서")) throw new Error("AI disclosure missing from system prompt — keep it");
  return { systemPrompt: systemPrompt.trim(), firstMessage };
}

/** Reuse SPEKO_AGENT_ID, else an agent with our name, else create. Always patches to the prompt file. */
export async function upsertAgent(): Promise<{ agent: AgentRow; created: boolean }> {
  const { systemPrompt } = await loadAgentPrompt();
  const params = {
    name: AGENT_NAME,
    systemPrompt,
    intent: { ...AGENT_INTENT },
    promptVariables: PROMPT_VARIABLES.map((v) => ({ ...v })),
  };
  const client = speko();
  const existingId =
    optionalEnv("SPEKO_AGENT_ID") ?? (await client.agents.list()).find((a) => a.name === AGENT_NAME)?.id;

  if (existingId) return { agent: await client.agents.update(existingId, params), created: false };
  return { agent: await client.agents.create(params), created: true };
}

/** The only code path that dials. Allowlist-guarded; never call from tests. */
export async function dialAgent(opts: {
  to: string;
  agentId: string;
  variables: PromptVariables;
  metadata?: Record<string, string>;
}): Promise<VoiceDialResult> {
  assertDialAllowed(opts.to);
  const { firstMessage } = await loadAgentPrompt();
  return speko().voice.dial({
    to: opts.to,
    agentId: opts.agentId,
    firstMessage,
    variables: opts.variables,
    maxDurationSeconds: 300,
    ringTimeoutSeconds: 30,
    ...(opts.metadata ? { metadata: opts.metadata } : {}),
  });
}
