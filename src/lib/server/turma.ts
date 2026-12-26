// Modo turma: conversa com o LiveKit próprio (entradas e moderação). O servidor de mídia
// só repassa quadros cifrados; a chave da aula fica no link, depois do #, e não passa aqui.
import { createHash, randomBytes } from "node:crypto";
import { AccessToken, RoomServiceClient, ServerError, TrackSource, WebhookReceiver } from "livekit-server-sdk";
import { db } from "@/lib/server/db";
import { TURMA_PROFESSOR, type TurmaRole } from "@/lib/shared/turma";

/** Mesmo nome que infra/oracle/instalar-livekit.sh põe no servidor. */
const API_KEY = "meetapp";

export function turmaServer(): { url: string; secret: string } | null {
  const { LIVEKIT_URL, LIVEKIT_SECRET } = process.env;
  return LIVEKIT_URL && LIVEKIT_SECRET ? { url: LIVEKIT_URL.trim(), secret: LIVEKIT_SECRET.trim() } : null;
}

/** A sala é de turma? Devolve o que o professor travou; null = não é. */
export async function turmaState(roomId: string): Promise<{ micsLocked: boolean; entryLocked: boolean; chatLocked: boolean } | null> {
  const res = await db().execute({ sql: "SELECT mics_locked, entry_locked, chat_locked FROM classes WHERE room_id = ?", args: [roomId] });
  const row = res.rows[0];
  if (!row) return null;
  return {
    micsLocked: Number(row["mics_locked"]) === 1,
    entryLocked: Number(row["entry_locked"]) === 1,
    chatLocked: Number(row["chat_locked"]) === 1,
  };
}

/** Todas as telas ficam sabendo o que está travado. */
async function announce(roomId: string): Promise<void> {
  await rooms().updateRoomMetadata(roomId, JSON.stringify(await turmaState(roomId)));
}

/**
 * Trava ou libera as mensagens dos convidados. Quem faz valer é quem recebe: o servidor de mídia
 * só sabe bloquear todos os dados de uma pessoa, e a foto do grupo vai pelo mesmo caminho.
 */
export async function setChatLock(roomId: string, locked: boolean): Promise<void> {
  await db().execute({ sql: "UPDATE classes SET chat_locked = ? WHERE room_id = ?", args: [locked ? 1 : 0, roomId] });
  await announce(roomId);
}

/**
 * Tranca ou abre a entrada. Quem já entrou de verdade continua podendo voltar; pedir a
 * entrada sem usar não conta. Quem está na sala agora é anotado junto com a trava: o aviso
 * de chegada dele pode ainda estar a caminho.
 */
export async function setEntryLock(roomId: string, locked: boolean): Promise<void> {
  const present = locked ? await rooms().listParticipants(roomId) : [];
  await db().batch(
    [
      ...present.filter((p) => !p.identity.startsWith(TURMA_PROFESSOR)).map((p) => ({
        sql: `INSERT INTO class_people (room_id, person, joined) VALUES (?, ?, 1)
              ON CONFLICT (room_id, person) DO UPDATE SET joined = 1`,
        args: [roomId, p.identity],
      })),
      { sql: "UPDATE classes SET entry_locked = ? WHERE room_id = ?", args: [locked ? 1 : 0, roomId] },
    ],
    "write",
  );
  await announce(roomId);
}

/** Anota quem chegou, se a entrada está aberta. Conferir e anotar é um comando só. */
async function markJoined(roomId: string, identity: string): Promise<void> {
  await db().execute({
    sql: `INSERT INTO class_people (room_id, person, joined)
          SELECT room_id, ?, 1 FROM classes WHERE room_id = ? AND entry_locked = 0
          ON CONFLICT (room_id, person) DO UPDATE SET joined = 1`,
    args: [identity, roomId],
  });
}

/** Vaga do aluno: o mesmo navegador volta sempre com ela, e só ele conhece o código que a gera. */
export const studentIdentity = (roomId: string, device: string) =>
  `aluno-${createHash("sha256").update(`${roomId}:${device}`).digest("hex").slice(0, 24)}`;

/** O que vale agora para este aluno; null = a aula acabou. */
export async function studentRule(roomId: string, identity: string): Promise<{ removed: boolean; lockedOut: boolean; micLocked: boolean } | null> {
  const res = await db().execute({
    sql: `SELECT c.mics_locked, c.entry_locked, p.mic, p.removed, p.joined FROM rooms r
          JOIN classes c ON c.room_id = r.id
          LEFT JOIN class_people p ON p.room_id = r.id AND p.person = ?
          WHERE r.id = ? AND r.status = 'open' AND r.expires_at > ?`,
    args: [identity, roomId, Date.now()],
  });
  const row = res.rows[0];
  if (!row) return null;
  const locked = row["mic"] === null ? Number(row["mics_locked"]) === 1 : Number(row["mic"]) === 0;
  return {
    removed: Number(row["removed"] ?? 0) === 1,
    lockedOut: Number(row["entry_locked"]) === 1 && Number(row["joined"] ?? 0) !== 1,
    micLocked: locked,
  };
}

const STUDENT_SOURCES = [TrackSource.CAMERA, TrackSource.MICROPHONE];
const studentSources = (micsLocked: boolean) => (micsLocked ? [TrackSource.CAMERA] : STUDENT_SOURCES);

/**
 * Entrada para o servidor de mídia. O papel vai na identidade, que só o servidor escreve:
 * ninguém vira professor mudando o próprio nome. O aluno não consegue apresentar a tela,
 * nem abrir o microfone travado: quem recusa é o servidor de mídia, não a tela dele.
 */
export async function turmaToken(
  roomId: string,
  role: TurmaRole,
  name: string,
  student: { identity: string; micLocked: boolean } | null,
): Promise<string> {
  const server = turmaServer();
  if (!server) throw new Error("LIVEKIT_URL / LIVEKIT_SECRET ausentes no ambiente.");
  const professor = role === "professor";
  if (professor === Boolean(student)) throw new Error("Papel e vaga não combinam.");
  const at = new AccessToken(API_KEY, server.secret, {
    identity: student?.identity ?? `${TURMA_PROFESSOR}${randomBytes(6).toString("hex")}`,
    name,
    ttl: "1m",
  });
  at.addGrant({
    roomJoin: true,
    room: roomId,
    canSubscribe: true,
    canPublish: true,
    canPublishData: true,
    canUpdateOwnMetadata: true,
    canPublishSources: professor
      ? [...STUDENT_SOURCES, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO]
      : studentSources(student?.micLocked ?? true),
  });
  return at.toJwt();
}

function rooms(): RoomServiceClient {
  const server = turmaServer();
  if (!server) throw new Error("LIVEKIT_URL / LIVEKIT_SECRET ausentes no ambiente.");
  return new RoomServiceClient(server.url.replace(/^ws/, "http"), API_KEY, server.secret, { requestTimeout: 10 });
}

/** "Não existe" no servidor de mídia = já saiu, ou a aula nem abriu. O resto é falha de verdade. */
const goneIsFine = (err: unknown) => {
  if (!(err instanceof ServerError) || (err.code !== "not_found" && err.status !== 404)) throw err;
};

const setMic = (roomId: string, identity: string, locked: boolean) =>
  rooms().updateParticipant(roomId, identity, {
    permission: {
      canSubscribe: true,
      canPublish: true,
      canPublishData: true,
      canUpdateMetadata: true,
      canPublishSources: studentSources(locked),
    },
  });

/** Trava ou libera o microfone de um aluno. */
export async function setStudentMic(roomId: string, identity: string, locked: boolean): Promise<void> {
  await db().execute({
    sql: `INSERT INTO class_people (room_id, person, mic) VALUES (?, ?, ?)
          ON CONFLICT (room_id, person) DO UPDATE SET mic = excluded.mic`,
    args: [roomId, identity, locked ? 0 : 1],
  });
  await setMic(roomId, identity, locked);
}

/** Trava ou libera todos. Primeiro o banco: quem entrar durante a troca já recebe a regra nova. */
export async function setAllMics(roomId: string, locked: boolean): Promise<void> {
  await db().batch(
    [
      { sql: "UPDATE classes SET mics_locked = ? WHERE room_id = ?", args: [locked ? 1 : 0, roomId] },
      { sql: "UPDATE class_people SET mic = NULL WHERE room_id = ?", args: [roomId] },
    ],
    "write",
  );
  const live = rooms();
  await announce(roomId);
  const people = await live.listParticipants(roomId);
  // Quem saiu entre a lista e o pedido não pode derrubar a trava dos outros.
  const students = people.filter((p) => !p.identity.startsWith(TURMA_PROFESSOR));
  const results = await Promise.allSettled(students.map((p) => setMic(roomId, p.identity, locked)));
  const failed = results.flatMap((r, i) => (r.status === "rejected" ? [students[i]!.identity] : []));
  if (failed.length === 0) return;
  const still = new Set((await live.listParticipants(roomId)).map((p) => p.identity));
  for (const identity of failed) if (still.has(identity)) await setMic(roomId, identity, locked);
}

export async function removeStudent(roomId: string, identity: string): Promise<void> {
  await db().execute({
    sql: `INSERT INTO class_people (room_id, person, removed) VALUES (?, ?, 1)
          ON CONFLICT (room_id, person) DO UPDATE SET removed = 1`,
    args: [roomId, identity],
  });
  await rooms().removeParticipant(roomId, identity).catch(goneIsFine);
}

/**
 * Aviso assinado do servidor de mídia: alguém entrou. A entrada pode ter sido emitida antes
 * de o professor travar, remover ou encerrar; aqui vale o que está decidido agora.
 */
export async function onTurmaEvent(body: string, signature: string): Promise<boolean> {
  const server = turmaServer();
  if (!server) return false;
  const event = await new WebhookReceiver(API_KEY, server.secret).receive(body, signature).catch(() => null);
  if (!event) return false;
  const roomId = event.room?.name ?? "";
  const person = event.participant;
  // Só salas do app: o teste de carga usa outros nomes.
  if (event.event !== "participant_joined" || !person || !/^[a-z2-9]{10}$/.test(roomId)) return true;
  const professor = person.identity.startsWith(TURMA_PROFESSOR);
  let locked = !(person.permission?.canPublishSources ?? []).includes(TrackSource.MICROPHONE);
  if (!professor) await markJoined(roomId, person.identity);
  for (;;) {
    const rule = await studentRule(roomId, person.identity);
    if (!rule) {
      await rooms().deleteRoom(roomId).catch(goneIsFine);
      return true;
    }
    if (professor) return true;
    if (rule.removed || rule.lockedOut) {
      await rooms().removeParticipant(roomId, person.identity).catch(goneIsFine);
      return true;
    }
    // Repete até o servidor de mídia e o banco dizerem o mesmo.
    if (rule.micLocked === locked) return true;
    await setMic(roomId, person.identity, rule.micLocked).catch(goneIsFine);
    locked = rule.micLocked;
  }
}

/** Tira todo mundo e fecha. Sala que ninguém abriu não existe no servidor: não é erro. */
export async function closeTurma(roomId: string): Promise<void> {
  if (!turmaServer()) return;
  await rooms().deleteRoom(roomId).catch(goneIsFine);
}
