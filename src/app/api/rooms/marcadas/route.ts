import { db } from "@/lib/server/db";
import { checkOperatorSession, json, prepare, readBody, unauthorized } from "@/lib/server/http";

export const runtime = "nodejs";

/** Reuniões marcadas que ainda valem, para o painel. A chave dos links não está aqui: o servidor não a conhece. */
export async function POST(req: Request): Promise<Response> {
  await prepare();
  const body = await readBody(req);
  if (!(await checkOperatorSession(body["token"]))) return unauthorized();
  const res = await db().execute({
    sql: `SELECT id, host_token, password_hash, scheduled_at, started FROM rooms
          WHERE scheduled_at > 0 AND status = 'open' AND expires_at > ? ORDER BY scheduled_at`,
    args: [Date.now()],
  });
  return json({
    marcadas: res.rows.map((row) => ({
      roomId: String(row["id"]),
      hostToken: String(row["host_token"]),
      requiresPassword: row["password_hash"] !== null,
      scheduledAt: Number(row["scheduled_at"]),
      started: Number(row["started"]) === 1,
    })),
  });
}
