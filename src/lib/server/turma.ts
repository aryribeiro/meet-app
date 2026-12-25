// Modo turma: conversa com o LiveKit próprio (entradas e moderação). O servidor de mídia
// só repassa quadros cifrados; a chave da aula fica no link, depois do #, e não passa aqui.
import { randomBytes } from "node:crypto";
import { AccessToken, RoomServiceClient, TrackSource } from "livekit-server-sdk";
import { db } from "@/lib/server/db";
import { TURMA_PROFESSOR, type TurmaRole } from "@/lib/shared/turma";

/** Mesmo nome que infra/oracle/instalar-livekit.sh põe no servidor. */
const API_KEY = "meetapp";

export function turmaServer(): { url: string; secret: string } | null {
  const { LIVEKIT_URL, LIVEKIT_SECRET } = process.env;
  return LIVEKIT_URL && LIVEKIT_SECRET ? { url: LIVEKIT_URL.trim(), secret: LIVEKIT_SECRET.trim() } : null;
}

/** A sala é de turma? Devolve se os microfones dos alunos estão travados; null = não é. */
export async function turmaState(roomId: string): Promise<{ micsLocked: boolean } | null> {
  const res = await db().execute({ sql: "SELECT mics_locked FROM classes WHERE room_id = ?", args: [roomId] });
  const row = res.rows[0];
  return row ? { micsLocked: Number(row["mics_locked"]) === 1 } : null;
}

const STUDENT_SOURCES = [TrackSource.CAMERA, TrackSource.MICROPHONE];
const studentSources = (micsLocked: boolean) => (micsLocked ? [TrackSource.CAMERA] : STUDENT_SOURCES);

/**
 * Entrada para o servidor de mídia. O papel vai na identidade, que só o servidor escreve:
 * ninguém vira professor mudando o próprio nome. O aluno não consegue apresentar a tela,
 * nem abrir o microfone travado: quem recusa é o servidor de mídia, não a tela dele.
 */
export async function turmaToken(roomId: string, role: TurmaRole, name: string, micsLocked: boolean): Promise<string> {
  const server = turmaServer();
  if (!server) throw new Error("LIVEKIT_URL / LIVEKIT_SECRET ausentes no ambiente.");
  const professor = role === "professor";
  const at = new AccessToken(API_KEY, server.secret, {
    identity: `${professor ? TURMA_PROFESSOR : "aluno-"}${randomBytes(6).toString("hex")}`,
    name,
    ttl: "10m",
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
      : studentSources(micsLocked),
  });
  return at.toJwt();
}

function rooms(): RoomServiceClient {
  const server = turmaServer();
  if (!server) throw new Error("LIVEKIT_URL / LIVEKIT_SECRET ausentes no ambiente.");
  return new RoomServiceClient(server.url.replace(/^ws/, "http"), API_KEY, server.secret);
}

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
  await setMic(roomId, identity, locked);
}

/** Trava ou libera todos. Primeiro o banco: quem entrar durante a troca já recebe a regra nova. */
export async function setAllMics(roomId: string, locked: boolean): Promise<void> {
  await db().execute({ sql: "UPDATE classes SET mics_locked = ? WHERE room_id = ?", args: [locked ? 1 : 0, roomId] });
  const live = rooms();
  await live.updateRoomMetadata(roomId, JSON.stringify({ micsLocked: locked }));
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
  await rooms().removeParticipant(roomId, identity);
}

/** Tira todo mundo e fecha. Sala que ninguém abriu não existe no servidor: não é erro. */
export async function closeTurma(roomId: string): Promise<void> {
  if (!turmaServer()) return;
  await rooms().deleteRoom(roomId).catch(() => undefined);
}
