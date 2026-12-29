// A última reunião criada no painel, guardada só neste navegador: depois de uma queda de
// energia, é daqui que o admin volta. A chave dela não existe em nenhum servidor.
import { fetchRetry } from "@/lib/client/retry";
import { ROOM_MAX_LIFE_MS } from "@/lib/shared/constants";

const KEY = "meet-reuniao";

export interface CreatedRoom {
  roomId: string;
  hostToken: string;
  requiresPassword: boolean;
  turma: boolean;
  /** Chave da aula: nasce neste navegador e só existe nos links. */
  key: string;
}

export function keepMeeting(room: CreatedRoom): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), room }));
  } catch {
    // sem armazenamento: a volta depende do link copiado
  }
}

export function forgetMeeting(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // sem armazenamento, não há o que esquecer
  }
}

const KEYS = "meet-chaves";

function keys(): Record<string, string> {
  try {
    return (JSON.parse(localStorage.getItem(KEYS) ?? "null") as Record<string, string> | null) ?? {};
  } catch {
    return {};
  }
}

/** Reunião marcada: a chave dela fica neste navegador até o dia chegar. */
export function keepKey(roomId: string, key: string): void {
  try {
    localStorage.setItem(KEYS, JSON.stringify({ ...keys(), [roomId]: key }));
  } catch {
    // sem armazenamento: valem os links copiados
  }
}

export const keyOf = (roomId: string): string | null => keys()[roomId] ?? null;

/** Esquece as chaves das reuniões que já acabaram. */
export function pruneKeys(open: readonly string[]): void {
  const kept = Object.entries(keys()).filter(([id]) => open.includes(id));
  try {
    localStorage.setItem(KEYS, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // sem armazenamento, não há o que esquecer
  }
}

/** A reunião guardada, se o servidor confirmar que ela continua aberta. */
export async function openMeeting(): Promise<CreatedRoom | null> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as { at?: unknown; room?: CreatedRoom } | null;
    if (!saved?.room) return null;
    const { roomId } = saved.room;
    const age = Date.now() - Number(saved.at);
    if (!(age >= 0 && age < ROOM_MAX_LIFE_MS) || typeof roomId !== "string") {
      forgetMeeting();
      return null;
    }
    const res = await fetchRetry(`/api/rooms/${encodeURIComponent(roomId)}`, { cache: "no-store" });
    if (res.status === 404) forgetMeeting();
    return res.ok ? saved.room : null;
  } catch {
    return null;
  }
}
