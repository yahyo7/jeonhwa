// GET /api/health — liveness for the host's health check. No Speko call, no secrets.
import { connection } from "next/server";

export async function GET() {
  await connection(); // always answer at request time, never a build-time copy
  return Response.json({ ok: true, uptimeS: Math.round(process.uptime()) });
}
