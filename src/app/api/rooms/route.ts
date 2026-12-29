import { db, operatorStillInitial } from "@/lib/server/db";
import { hashPassword, randomToken, roomId } from "@/lib/server/auth";
import {
  badRequest,
  checkOperatorSession,
  json,
  prepare,
  readBody,
  unauthorized,
} from "@/lib/server/http";
import { turmaServer } from "@/lib/server/turma";
import { ROOM_MAX_LIFE_MS, ROOM_WAIT_MS } from "@/lib/shared/constants";
import { canSchedule } from "@/lib/shared/schedule";

export const runtime = "nodejs";

/**
 * Criação de sala — somente o operador (PROMPT.md, emenda 1): é o que impede o
 * free tier de virar serviço público de sinalização e mantém o custo em zero.
 * Senha de sala opcional vira hash PBKDF2 + salt próprio (nunca em claro).
 */
export async function POST(req: Request): Promise<Response> {
  await prepare();
  const body = await readBody(req);
  if (!(await checkOperatorSession(body["token"]))) return unauthorized();
  // A tela só avisa; quem obriga a troca é o servidor.
  if (await operatorStillInitial()) {
    return json({ error: "Troque a senha inicial antes de criar reuniões." }, 403);
  }

  const roomPassword = body["roomPassword"];
  if (roomPassword !== undefined && typeof roomPassword !== "string") {
    return badRequest("Senha da sala inválida.");
  }
  if (typeof roomPassword === "string" && roomPassword.length > 0 && roomPassword.length < 4) {
    return badRequest("A senha da sala precisa ter pelo menos 4 caracteres.");
  }

  const turma = body["turma"] === true;
  if (turma && !turmaServer()) return json({ error: "O servidor de reuniões não está configurado." }, 503);

  const asked = body["scheduledAt"];
  if (asked !== undefined && !(turma && canSchedule(asked, Date.now()))) {
    return badRequest("Escolha um dia e uma hora que ainda não passaram, até um ano à frente.");
  }
  const scheduledAt = asked === undefined ? 0 : Number(asked);

  let passwordHash: string | null = null;
  let passwordSalt: string | null = null;
  if (typeof roomPassword === "string" && roomPassword.length >= 4) {
    const hp = await hashPassword(roomPassword);
    passwordHash = hp.hash;
    passwordSalt = hp.salt;
  }

  const id = roomId();
  const hostToken = randomToken();
  const now = Date.now();
  const room = {
    sql: `INSERT INTO rooms
            (id, password_hash, password_salt, host_token, guest_token, status,
             created_at, last_activity, expires_at, scheduled_at)
          VALUES (?, ?, ?, ?, NULL, 'open', ?, ?, ?, ?)`,
    args: [id, passwordHash, passwordSalt, hostToken, now, now, scheduledAt ? scheduledAt + ROOM_MAX_LIFE_MS : now + ROOM_WAIT_MS, scheduledAt],
  };
  await db().batch(
    turma ? [room, { sql: "INSERT INTO classes (room_id) VALUES (?)", args: [id] }] : [room],
    "write",
  );

  return json({ roomId: id, hostToken, requiresPassword: passwordHash !== null, turma });
}
