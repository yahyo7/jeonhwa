// Dev-only: the most recent call id, to reattach the UI (/?call=<id>) after a reload.
// ?save=1 also writes its log to .data/calls (for calls placed before logs were saved).
import { getContact } from "@/lib/contacts";
import { saveCallLog } from "@/lib/replay";
import { getTask, latestCall } from "@/lib/store";

export async function GET(request: Request) {
  if (process.env.NODE_ENV === "production") return new Response("not found", { status: 404 });
  const call = latestCall();
  if (!call) return Response.json(null);

  let saved = false;
  if (new URL(request.url).searchParams.get("save") === "1" && call.sessionId && call.done) {
    const task = getTask(call.taskId);
    const contact = task ? getContact(task.task.businessId) : undefined;
    await saveCallLog({
      sessionId: call.sessionId,
      businessName: contact ? `${contact.nameKo} · ${contact.nameEn}` : "",
      request: task?.transcript ?? "",
      intakeRoutes: task?.routes ?? [],
      events: call.events.map((e) => (e.type === "result" ? { ...e, result: { ...e.result, audioWavBase64: null } } : e)),
    });
    saved = true;
  }
  return Response.json({ callId: call.id, sessionId: call.sessionId, done: call.done, events: call.events.length, saved });
}
