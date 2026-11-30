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

export const CALL_OUTCOMES = [
  "booked",
  "not_available",
  "needs_customer_action",
  "refused",
  "no_answer",
  "incomplete",
] as const;

/**
 * Post-call extraction, run by Speko after hangup → report.custom_data.
 * Written in English so the result card needs no extra LLM call.
 */
export const EXTRACTION_FIELDS = [
  {
    name: "outcome",
    type: "enum" as const,
    options: [...CALL_OUTCOMES],
    description:
      "Result of the call for the customer. booked = a specific date+time was agreed. not_available = business said no slot/closed. " +
      "needs_customer_action = customer must do something themselves (book online, KakaoTalk, call back, bring info). " +
      "refused = business declined to talk to an AI. no_answer = nobody/voicemail. incomplete = call ended before a result.",
  },
  {
    name: "confirmed_datetime",
    type: "string" as const,
    description: "Agreed appointment as 'YYYY-MM-DD HH:MM' (24h, Korea time). Empty string if nothing was confirmed. Never guess.",
  },
  {
    name: "confirmed_name",
    type: "string" as const,
    description: "Name the booking is under, as said on the call. Empty string if none.",
  },
  {
    name: "things_to_bring_en",
    type: "string" as const,
    description:
      "In English: what the customer must bring or prepare, as the business said (e.g. 'Your ARC (residence card)'). " +
      "Use 'ARC' for 외국인등록증. Empty string if nothing was mentioned.",
  },
  {
    name: "alternative_en",
    type: "string" as const,
    description: "In English: any alternative the business offered (other times, KakaoTalk/online booking). Empty string if none.",
  },
  {
    name: "summary_en",
    type: "string" as const,
    description:
      "One or two short, friendly English sentences telling the customer what happened, written to them ('You're booked for…'). " +
      "Only facts said on the call.",
  },
];

export interface AgentPrompt {
  systemPrompt: string;
  firstMessage: string;
}

/** prompts/agent-system-prompt-ko.md = system prompt, then a `---` fenced firstMessage block. */
export async function loadAgentPrompt(name = "agent-system-prompt-ko.md"): Promise<AgentPrompt> {
  // Scoped to prompts/ so the build's file tracing includes only that folder.
  const file = `prompts/${path.basename(name)}`;
  const raw = await readFile(path.join(process.cwd(), "prompts", path.basename(name)), "utf8");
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
    extractionFields: EXTRACTION_FIELDS,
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
    // M1 finding: the agent's first reply waited for the answering-machine verdict
    // (25s and 48s on two calls) → dead air after the greeting. We call businesses,
    // a person answers, and ringTimeout covers no-answer, so AMD is off.
    telephony: { amd: { mode: "disabled" } },
    ...(opts.metadata ? { metadata: opts.metadata } : {}),
  });
}
