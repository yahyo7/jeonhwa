// Dev-only: the most recent call id, to reattach the UI (/?call=<id>) after a reload.
import { latestCall } from "@/lib/store";

export async function GET() {
  if (process.env.NODE_ENV === "production") return new Response("not found", { status: 404 });
  const call = latestCall();
  return Response.json(call ? { callId: call.id, sessionId: call.sessionId, done: call.done, events: call.events.length } : null);
}
