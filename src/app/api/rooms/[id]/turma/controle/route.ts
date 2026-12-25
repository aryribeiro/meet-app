import { authRoom, badRequest, json, notFound, prepare, readBody, unauthorized } from "@/lib/server/http";
import { removeStudent, setAllMics, setStudentMic, turmaState } from "@/lib/server/turma";
import { TURMA_PROFESSOR } from "@/lib/shared/turma";

export const runtime = "nodejs";

/**
 * Só o professor: `travar` / `liberar` os microfones (de um aluno, com `alvo`, ou de
 * todos) e `remover` um aluno. A regra vale no servidor de mídia, não na tela do aluno.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  await prepare();
  const { id } = await ctx.params;
  const body = await readBody(req);
  if ((await authRoom(id, body["token"]))?.role !== "host") return unauthorized();
  if (!(await turmaState(id))) return notFound();

  const acao = body["acao"];
  const alvo = typeof body["alvo"] === "string" ? body["alvo"] : null;
  if (body["alvo"] !== undefined && (!alvo || alvo.startsWith(TURMA_PROFESSOR))) return badRequest("Aluno inválido.");
  try {
    if (acao === "travar" || acao === "liberar") {
      const locked = acao === "travar";
      await (alvo ? setStudentMic(id, alvo, locked) : setAllMics(id, locked));
    } else if (acao === "remover" && alvo) {
      await removeStudent(id, alvo);
    } else {
      return badRequest("Ação inválida.");
    }
  } catch {
    return json({ error: "O servidor da turma não respondeu. Tente de novo." }, 502);
  }
  return json({ ok: true });
}
