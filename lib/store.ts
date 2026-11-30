// In-memory store for the demo (no database). Survives Next dev hot reloads via globalThis.
// Tasks live server-side so /api/call dials by taskId — the browser can't swap the number.
import { randomUUID } from "node:crypto";
import type { RouteInfo } from "./speko/router";
import type { Task } from "./task";

export interface StoredTask {
  id: string;
  task: Task;
  transcript: string;
  routes: RouteInfo[];
  createdAt: number;
}

interface Store {
  tasks: Map<string, StoredTask>;
}

const g = globalThis as typeof globalThis & { __jeonhwaStore?: Store };
const store: Store = (g.__jeonhwaStore ??= { tasks: new Map() });

export function saveTask(input: Omit<StoredTask, "id" | "createdAt">): StoredTask {
  const row = { ...input, id: randomUUID(), createdAt: Date.now() };
  store.tasks.set(row.id, row);
  return row;
}

export function getTask(id: string): StoredTask | undefined {
  return store.tasks.get(id);
}
