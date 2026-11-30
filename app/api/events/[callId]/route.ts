// GET /api/events/[callId] — Server-Sent Events for one call.
// Replays everything so far (late joiners and reconnects see the full call), then streams live.
import type { CallEvent } from "@/lib/call-events";
import { getCall } from "@/lib/store";

export async function GET(request: Request, ctx: RouteContext<"/api/events/[callId]">) {
  const { callId } = await ctx.params;
  const call = getCall(callId);
  if (!call) return new Response("not found", { status: 404 });

  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (e: CallEvent) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
      const close = () => {
        cleanup();
        try {
          controller.close();
        } catch {}
      };

      for (const e of call.events) send(e);
      if (call.done) return close();

      const listener = (e: CallEvent) => {
        send(e);
        if (e.type === "result" || (e.type === "status" && e.status === "failed")) setTimeout(close, 50);
      };
      call.listeners.add(listener);
      const ping = setInterval(() => controller.enqueue(encoder.encode(": ping\n\n")), 15_000);
      cleanup = () => {
        call.listeners.delete(listener);
        clearInterval(ping);
      };
      request.signal.addEventListener("abort", close);
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
