// Arquivos nas mensagens do grupo: vão cifrados pelo canal de dados, o servidor só repassa
// e nada fica guardado nele.
import type { Room } from "livekit-client";
import { guestsOf } from "@/lib/client/turmaMedia";
import { checkFile } from "@/lib/shared/chat";
import { TURMA_FILE_BITRATE, TURMA_FILE_MAX_BITRATE, facePhoto } from "@/lib/shared/turma";

const FILE_TOPIC = "arquivo";
const PIECE = 64 * 1024;
/** Progresso na tela a cada tanto, não a cada pacote. */
const REPORT = 256 * 1024;
/** Um remetente manda um por vez; a folga cobre o fim de um com o começo do outro. */
const MAX_AT_ONCE = 2;

/**
 * Manda no ritmo que sobra do servidor: ele repete o arquivo para cada pessoa, e sem freio
 * a imagem de todos travaria durante o envio.
 */
export async function sendTurmaFile(room: Room, seal: string, file: File, name: string, reach: { toAdmin: boolean; guestsOnly: boolean; photo: string | null }, onProgress: (sent: number) => void): Promise<void> {
  const to = reach.guestsOnly ? guestsOf(room) : undefined;
  // Lista vazia, para a biblioteca, é "todos".
  if (to?.length === 0) return;
  const writer = await room.localParticipant.streamBytes({ topic: FILE_TOPIC, name, totalSize: file.size, destinationIdentities: to, attributes: { selo: seal, ...(reach.toAdmin ? { admin: "1" } : {}), ...(reach.photo ? { foto: reach.photo } : {}) } });
  try {
    const start = performance.now();
    for (let at = 0; at < file.size; at += PIECE) {
      const piece = new Uint8Array(await file.slice(at, at + PIECE).arrayBuffer());
      await writer.write(piece);
      const sent = at + piece.byteLength;
      onProgress(sent);
      const rate = Math.min(TURMA_FILE_MAX_BITRATE, TURMA_FILE_BITRATE / Math.max(1, room.remoteParticipants.size));
      const wait = start + (sent * 8000) / rate - performance.now();
      if (wait > 0 && sent < file.size) await new Promise((r) => setTimeout(r, wait));
    }
  } finally {
    // Fechado antes da hora, quem recebe vê que faltou parte e marca como falho.
    await writer.close();
  }
}

export interface IncomingFile {
  id: string;
  from: string;
  name: string;
  size: number;
  photo?: string;
}

/** O nome e o tamanho vêm de fora: passam pela mesma conferência de quem envia. */
export function receiveTurmaFiles(
  room: Room,
  seal: () => string,
  /** Esta pessoa pode mandar agora, e para mim? */
  allowed: (identity: string, toAdmin: boolean) => boolean,
  on: { start(f: IncomingFile): void; progress(id: string, bytes: number): void; end(id: string, blob: Blob | null): void },
): void {
  const active = new Map<string, number>();
  let count = 0;
  room.registerByteStreamHandler(FILE_TOPIC, (reader, { identity }) => {
    void (async () => {
      const size = reader.info.size ?? 0;
      const ok = checkFile(reader.info.name, size);
      const busy = active.get(identity) ?? 0;
      if (!ok.ok || !allowed(identity, reader.info.attributes?.["admin"] === "1") || busy >= MAX_AT_ONCE || reader.info.attributes?.["selo"] !== seal()) {
        // Lido e jogado fora: parado, ele se acumularia na memória.
        for await (const part of reader) void part;
        return;
      }
      active.set(identity, busy + 1);
      // Número nosso: o identificador do envio é escolhido por quem manda, e pode repetir.
      const id = `arquivo:${++count}`;
      on.start({ id, from: identity, name: ok.name, size, photo: facePhoto(reader.info.attributes?.["foto"]) ?? undefined });
      try {
        const parts: Uint8Array[] = [];
        let got = 0;
        let told = 0;
        for await (const part of reader) {
          got += part.byteLength;
          if (got > size) throw new Error("maior que o anunciado");
          parts.push(part);
          if (got - told >= REPORT) {
            told = got;
            on.progress(id, got);
          }
        }
        // Tipo neutro: o navegador só sabe baixar, nunca abrir.
        on.end(id, got === size ? new Blob(parts as BlobPart[], { type: "application/octet-stream" }) : null);
      } catch {
        on.end(id, null);
      } finally {
        active.set(identity, (active.get(identity) ?? 1) - 1);
      }
    })().catch(() => undefined);
  });
}
