import { authRoom, badRequest, json, notFound, prepare, readBody, unauthorized } from "@/lib/server/http";
import { removeStudent, setAllMics, setChatLock, setEntryLock, setStudentMic, turmaState } from "@/lib/server/turma";

export const runtime = "nodejs";

/**
 * Só o professor: `travar` / `liberar` os microfones (de um aluno, com `alvo`, ou de
 * todos), `trancar` / `destrancar` a entrada, `travar-chat` / `liberar-chat` e `remover` um
 * aluno. Nenhuma regra depende da tela do aluno.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  await prepare();
  const { id } = await ctx.params;
  const body = await readBody(req);
  if ((await authRoom(id, body["token"]))?.role !== "host") return unauthorized();
  if (!(await turmaState(id))) return notFound();

  const acao = body["acao"];
  const alvo = typeof body["alvo"] === "string" ? body["alvo"] : null;
  if (body["alvo"] !== undefined && (!alvo || !/^aluno-[0-9a-f]{24}$/.test(alvo))) return badRequest("Convidado inválido.");
  try {
    if (acao === "travar" || acao === "liberar") {
      const locked = acao === "travar";
      await (alvo ? setStudentMic(id, alvo, locked) : setAllMics(id, locked));
    } else if ((acao === "trancar" || acao === "destrancar") && !alvo) {
      await setEntryLock(id, acao === "trancar");
    } else if ((acao === "travar-chat" || acao === "liberar-chat") && !alvo) {
      await setChatLock(id, acao === "travar-chat");
    } else if (acao === "remover" && alvo) {
      await removeStudent(id, alvo);
    } else {
      return badRequest("Ação inválida.");
    }
  } catch {
    return json({ error: "O servidor da reunião não respondeu. Tente de novo." }, 502);
  }
  return json({ ok: true });
}
