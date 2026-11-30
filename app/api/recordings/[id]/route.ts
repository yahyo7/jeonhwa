// GET /api/recordings/[sessionId] — a call recording for /replay, with Range support
// (audio elements seek with Range requests).
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { recordingPath } from "@/lib/replay";

export async function GET(request: Request, ctx: RouteContext<"/api/recordings/[id]">) {
  const file = recordingPath((await ctx.params).id);
  const size = file ? await stat(file).then((s) => s.size, () => null) : null;
  if (!file || size == null) return new Response("not found", { status: 404 });

  const headers = { "Content-Type": "audio/ogg", "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=3600" };
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
  if (!range) {
    const body = Readable.toWeb(createReadStream(file)) as ReadableStream;
    return new Response(body, { headers: { ...headers, "Content-Length": String(size) } });
  }
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (start >= size || start > end) {
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  }
  const body = Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream;
  return new Response(body, {
    status: 206,
    headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) },
  });
}
