// In-memory store for the demo (no database). Survives Next dev hot reloads via globalThis.
// Tasks live server-side so /api/call dials by taskId — the browser can't swap the number.
import { randomUUID } from "node:crypto";
import type { CallEvent } from "./call-events";
import type { RouteInfo } from "./speko/router";
import type { Task } from "./task";

export interface StoredTask {
  id: string;
  task: Task;
  transcript: string;
  routes: RouteInfo[];
  createdAt: number;
}

export interface StoredCall {
  id: string; // our id (also used in the SSE url)
  taskId: string;
  sessionId: string | null; // Speko session id once dialed
  events: CallEvent[]; // full history → late SSE subscribers replay it
  listeners: Set<(e: CallEvent) => void>;
  done: boolean;
  createdAt: number;
}

interface Store {
  tasks: Map<string, StoredTask>;
  calls: Map<string, StoredCall>;
  testerCalls: Map<string, number>; // E.164 → calls placed in tester mode
}

const g = globalThis as typeof globalThis & { __jeonhwaStore?: Store };
const store: Store = (g.__jeonhwaStore ??= { tasks: new Map(), calls: new Map(), testerCalls: new Map() });
store.calls ??= new Map();
store.testerCalls ??= new Map();

export function saveTask(input: Omit<StoredTask, "id" | "createdAt">): StoredTask {
  const row = { ...input, id: randomUUID(), createdAt: Date.now() };
  store.tasks.set(row.id, row);
  return row;
}

export function getTask(id: string): StoredTask | undefined {
  return store.tasks.get(id);
}

export function createCall(taskId: string): StoredCall {
  const call: StoredCall = {
    id: randomUUID(),
    taskId,
    sessionId: null,
    events: [],
    listeners: new Set(),
    done: false,
    createdAt: Date.now(),
  };
  store.calls.set(call.id, call);
  return call;
}

export function getCall(id: string): StoredCall | undefined {
  return store.calls.get(id);
}

export function emit(call: StoredCall, event: CallEvent): void {
  call.events.push(event);
  for (const fn of call.listeners) fn(event);
}

export function testerCallCount(phone: string): number {
  return store.testerCalls.get(phone) ?? 0;
}

export function countTesterCall(phone: string): void {
  store.testerCalls.set(phone, testerCallCount(phone) + 1);
}

export function latestCall(): StoredCall | undefined {
  let latest: StoredCall | undefined;
  for (const c of store.calls.values()) if (!latest || c.createdAt > latest.createdAt) latest = c;
  return latest;
}
