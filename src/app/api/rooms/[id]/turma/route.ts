import { db } from "@/lib/server/db";
import { verifyPassword } from "@/lib/server/auth";
import { badRequest, json, notFound, prepare, readBody, unauthorized } from "@/lib/server/http";
import { admitStudent, studentIdentity, studentRule, turmaServer, turmaState, turmaToken } from "@/lib/server/turma";
import { ROOM_MAX_LIFE_MS } from "@/lib/shared/constants";
import { TURMA_NAME_MAX } from "@/lib/shared/turma";

export const runtime = "nodejs";

/**
 * Entrada na turma. Com o token do anfitrião, entra como professor (o mesmo link serve
 * para dois professores); sem ele, como aluno, com a senha da sala se houver.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  await prepare();
  const { id } = await ctx.params;
  const body = await readBody(req);
  const name = typeof body["name"] === "string" ? body["name"].trim().slice(0, TURMA_NAME_MAX) : "";
  if (!name) return badRequest("Diga seu nome.");

  const [res, turma] = await Promise.all([
    db().execute({
      sql: `SELECT password_hash, password_salt, host_token, status, expires_at FROM rooms WHERE id = ?`,
      args: [id],
    }),
    turmaState(id),
  ]);
  const row = res.rows[0];
  if (!row || !turma || String(row["status"]) !== "open" || Number(row["expires_at"]) < Date.now()) return notFound();
  const server = turmaServer();
  if (!server) return json({ error: "O servidor de turmas não está configurado." }, 503);

  const token = body["token"];
  if (token !== undefined && token !== row["host_token"]) return unauthorized();
  const role = token === undefined ? "aluno" : "professor";
  if (role === "aluno" && row["password_hash"] !== null) {
    const password = body["password"];
    if (typeof password !== "string" || !password) return badRequest("Esta sala pede senha.");
    const ok = await verifyPassword(password, {
      hash: String(row["password_hash"]),
      salt: String(row["password_salt"]),
    });
    if (!ok) return unauthorized("Senha incorreta.");
  }

  let student: { identity: string; micLocked: boolean } | null = null;
  if (role === "aluno") {
    const device = body["aparelho"];
    if (typeof device !== "string" || !/^[0-9a-f]{32}$/.test(device)) return badRequest("Recarregue a página e tente de novo.");
    const identity = studentIdentity(id, device);
    const rule = await studentRule(id, identity);
    if (!rule) return notFound();
    if (rule.removed) return json({ error: "O professor tirou você desta aula." }, 403);
    if (!(await admitStudent(id, identity))) {
      return json({ error: "O professor trancou a entrada desta aula. Peça a ele para abrir." }, 403);
    }
    student = { identity, micLocked: rule.micLocked };
  }

  // Alguém entrou: vale o prazo da aula, não mais o do convite.
  await db().execute({
    sql: `UPDATE rooms SET expires_at = created_at + ? WHERE id = ?`,
    args: [ROOM_MAX_LIFE_MS, id],
  });
  return json({
    url: server.url,
    token: await turmaToken(id, role, name, student),
    role,
    micsLocked: turma.micsLocked,
    entryLocked: turma.entryLocked,
  });
}
