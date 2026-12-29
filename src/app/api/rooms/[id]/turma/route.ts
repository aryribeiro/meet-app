import { db } from "@/lib/server/db";
import { verifyPassword } from "@/lib/server/auth";
import { badRequest, json, notFound, prepare, readBody, unauthorized } from "@/lib/server/http";
import { studentIdentity, studentRule, turmaServer, turmaState, turmaToken } from "@/lib/server/turma";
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
      sql: `SELECT password_hash, password_salt, host_token, status, expires_at, scheduled_at, started FROM rooms WHERE id = ?`,
      args: [id],
    }),
    turmaState(id),
  ]);
  const row = res.rows[0];
  if (!row || !turma || String(row["status"]) !== "open" || Number(row["expires_at"]) < Date.now()) return notFound();
  const server = turmaServer();
  if (!server) return json({ error: "O servidor de reuniões não está configurado." }, 503);

  const token = body["token"];
  if (token !== undefined && token !== row["host_token"]) return unauthorized();
  const role = token === undefined ? "aluno" : "professor";
  if (role === "aluno" && Number(row["scheduled_at"]) > 0 && Number(row["started"]) !== 1) {
    return json({ error: "O admin ainda não iniciou a reunião. Aguarde mais um pouco." }, 403);
  }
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
    if (rule.removed) return json({ error: "O admin tirou você desta reunião." }, 403);
    if (rule.lockedOut) {
      return json({ error: "O admin trancou a entrada desta reunião. Peça a ele para abrir." }, 403);
    }
    student = { identity, micLocked: rule.micLocked };
  }

  // Alguém entrou: vale o prazo da aula, não mais o do convite. Marcada, conta da data: o admin
  // pode abrir dias antes, para conferir, sem o link morrer. É a entrada dele que a inicia.
  await db().execute({
    sql: `UPDATE rooms SET expires_at = MAX(created_at, scheduled_at) + ?, started = MAX(started, ?) WHERE id = ?`,
    args: [ROOM_MAX_LIFE_MS, role === "professor" ? 1 : 0, id],
  });
  return json({
    url: server.url,
    token: await turmaToken(id, role, name, student),
    role,
    micsLocked: turma.micsLocked,
    entryLocked: turma.entryLocked,
    chatLocked: turma.chatLocked,
  });
}
