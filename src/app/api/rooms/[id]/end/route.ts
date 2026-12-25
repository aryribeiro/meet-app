import { db } from "@/lib/server/db";
import { authRoom, json, prepare, readBody, unauthorized } from "@/lib/server/http";
import { closeTurma, turmaState } from "@/lib/server/turma";

export const runtime = "nodejs";

/**
 * Encerra a sala — qualquer um dos dois participantes pode. O link morre aqui:
 * status vira 'ended' e a limpeza lazy apaga sala + sinalização remanescente.
 */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  await prepare();
  const { id } = await ctx.params;
  const body = await readBody(req);
  const auth = await authRoom(id, body["token"]);
  if (!auth) return unauthorized();

  const turma = await turmaState(id);
  // Primeiro a aula: se o servidor de mídia não responder, o professor fica sabendo e
  // ainda pode tentar de novo. 
  if (turma) {
    try {
      await closeTurma(id);
    } catch {
      return json({ error: "O servidor da reunião não respondeu. Tente de novo." }, 502);
    }
  }
  const c = db();
  await c.batch(
    [
      { sql: `UPDATE rooms SET status = 'ended' WHERE id = ?`, args: [id] },
      { sql: `DELETE FROM signals WHERE room_id = ?`, args: [id] },
    ],
    "write",
  );
  // Quem entrou entre o fechamento e a gravação do fim sai agora; daqui em diante ninguém entra.
  if (turma) await closeTurma(id).catch(() => undefined);
  return json({ ok: true });
}
