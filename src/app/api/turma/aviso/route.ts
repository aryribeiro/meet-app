import { json, prepare, unauthorized } from "@/lib/server/http";
import { onTurmaEvent } from "@/lib/server/turma";

export const runtime = "nodejs";

/** Avisos do servidor de mídia (assinados). Falhou aqui = ele tenta de novo sozinho. */
export async function POST(req: Request): Promise<Response> {
  await prepare();
  const ok = await onTurmaEvent(await req.text(), req.headers.get("authorization") ?? "");
  return ok ? json({ ok: true }) : unauthorized();
}
