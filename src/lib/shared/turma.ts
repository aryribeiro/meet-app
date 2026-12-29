// Modo turma: o que servidor, navegador e testes precisam saber em comum.
export type TurmaRole = "professor" | "aluno";

/** Começo da identidade de quem dá aula. Só o servidor emite identidades. */
export const TURMA_PROFESSOR = "professor-";

/** Cada câmera sai em camadas; o servidor manda a do tamanho em que a imagem aparece. */
export const TURMA_THUMB = { width: 320, height: 180, bitrate: 120_000, fps: 15 } as const;
export const TURMA_STUDENT = { width: 640, height: 360, bitrate: 400_000, fps: 20 } as const;
export const TURMA_TEACHER = { width: 1280, height: 720, bitrate: 1_200_000, fps: 30 } as const;
/**
 * Num monitor de 1440p, capturar em 1080p encolhia a tela e o palco a ampliava de novo: as letras
 * saíam borradas para quem apresenta. Aos convidados vai até 1080p: em 1440p, medido em 26/12/2026
 * com a gravação ligada, eles caíam de 29 para 22 quadros por segundo. Reduz-se na saída: uma
 * cópia reduzida da captura (`clone`) disputa com a gravação e derruba os convidados a menos de 13.
 */
export const TURMA_SCREEN_SEND = { width: 1920, height: 1080 } as const;
/** Quando a internet não leva 1080p em movimento: melhor 720p fluido do que 1080p aos saltos. */
export const TURMA_SCREEN_SMALL = { width: 1280, height: 720 } as const;
const TURMA_SCREEN_LARGE = { width: 2560, height: 1440 } as const;

/**
 * Teto da captura pelo monitor de quem apresenta. Num de 1080p, pedir mais faria o Chrome ampliar
 * a guia (medido: 1920 vira 2404) só para a página encolher de volta. O zoom da página muda
 * `ratio`, e a janela por dentro e por fora mostra quanto: reduzir o zoom não pode parecer monitor menor.
 */
export function screenCapture(m: { screen: number; ratio: number; inner: number; outer: number }): { width: number; height: number } {
  const pixels = m.screen * m.ratio * Math.max(1, m.outer > 0 ? m.inner / m.outer : 1);
  return pixels > TURMA_SCREEN_SEND.width * 1.05 ? TURMA_SCREEN_LARGE : TURMA_SCREEN_SEND;
}

/**
 * Tela apresentada: cada bit se multiplica por quem assiste. Texto rolando em 1080p precisa de 6 a
 * 8 Mbps para 30 quadros; com 4 a qualidade chega ao mínimo e o navegador descarta quadros (22 a 24,
 * medido em 27/12/2026). Com até 4 pessoas saem do servidor até 24 Mbps de tela. Daí em diante o total
 * cai: as câmeras crescem com a sala, e com 9 a tela volta a 1,5 Mbps para cada um.
 */
export function screenSend(viewers: number): { bitrate: number; fps: number } {
  const n = Math.max(1, viewers);
  const total = 24_000_000 - 2_100_000 * Math.max(0, n - 4);
  const bitrate = Math.round(Math.min(8_000_000, Math.max(1_500_000, total / n)));
  return { bitrate, fps: bitrate >= 2_500_000 ? 30 : 15 };
}

/**
 * Tamanho da tela enviada, decidido uma vez por segundo. Sem folga para 1080p o navegador envia menos
 * do que a internet aguenta, e por isso nunca descobre que ela aguenta mais: ficava preso em 10 quadros
 * (medido em 27/12/2026). Em 720p os quadros passam e a estimativa volta a crescer.
 */
export interface ScreenPace {
  small: boolean;
  /** Segundos seguidos perdendo quadros, com folga e com a tela parada. */
  bad: number;
  good: number;
  calm: number;
  /** Segundos desde a última troca, e quantos esperar em 720p antes de tentar 1080p em movimento. */
  since: number;
  wait: number;
  /** Voltou a 1080p por ter folga: se não segurar, a próxima espera dobra. */
  rose: boolean;
}
export const SCREEN_PACE: ScreenPace = { small: false, bad: 0, good: 0, calm: 0, since: 0, wait: 5, rose: false };

/** `shown` e `sent`: quadros capturados e enviados no segundo; `qp`: 0 (nítido) a 255; `fps`: o teto. */
export function screenPace(p: ScreenPace, m: { shown: number; sent: number; qp: number; fps: number }): ScreenPace {
  const wanted = Math.min(m.shown, m.fps);
  const moving = wanted >= 8;
  const since = p.since + 1;
  const change = (small: boolean, wait: number, rose: boolean): ScreenPace => ({ small, bad: 0, good: 0, calm: 0, since: 0, wait, rose });
  if (!p.small) {
    const bad = moving && m.sent < wanted * 0.6 ? p.bad + 1 : 0;
    if (bad >= 2) return change(true, p.rose ? Math.min(p.wait * 2, 160) : p.wait, false);
    const held = p.rose && since > 10;
    return { ...p, bad, since, rose: p.rose && !held, wait: held ? SCREEN_PACE.wait : p.wait };
  }
  // Parada, a tela volta a 1080p para se ler bem. Em movimento, só com folga de qualidade.
  const calm = m.shown < 5 ? p.calm + 1 : 0;
  if (calm >= 2) return change(false, p.wait, false);
  const good = moving && m.sent >= wanted * 0.85 && m.qp < 130 ? p.good + 1 : 0;
  if (good >= 3 && since >= p.wait) return change(false, p.wait, true);
  return { ...p, good, calm, since };
}

/** Arquivos no grupo: o que sobra dos 50 Mbps do servidor com a sala cheia (36 medidos). */
export const TURMA_FILE_BITRATE = 12_000_000;
export const TURMA_FILE_MAX_BITRATE = 8_000_000;
/** Arquivos recebidos que seguem disponíveis; além disso, os mais antigos são soltos. */
export const TURMA_FILES_KEEP_BYTES = 200 * 1024 * 1024;

/**
 * Prova de que quem mandou tem a chave do link. A biblioteca de mídia (2.26.3) entrega também o
 * que chega sem cifra, e não distingue os dois. O selo viaja dentro da cifra: o servidor não o
 * vê, e quem entrou sem a chave não tem como calculá-lo.
 */
export async function turmaSeal(key: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`meet-app:selo:${key}`));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Guarda o que chegou até um teto; passou dele, solta do mais antigo ao mais novo. */
export function shelf<T>(maxBytes: number, drop: (id: string, item: T) => void) {
  const items = new Map<string, { size: number; item: T }>();
  let total = 0;
  const remove = (id: string) => {
    const old = items.get(id);
    if (!old) return;
    items.delete(id);
    total -= old.size;
    drop(id, old.item);
  };
  return {
    put(id: string, size: number, item: T): void {
      remove(id);
      items.set(id, { size, item });
      total += size;
      for (const oldest of items.keys()) {
        if (total <= maxBytes || oldest === id) break;
        remove(oldest);
      }
    },
    clear: () => [...items.keys()].forEach(remove),
  };
}

export const TURMA_NAME_MAX = 40;

const COLONS = /[:\u02d0\u02f8\u0589\u05c3\u0703\u0704\u16ec\u1361\u1365\u1804\u205a\u2236\u2982\ua4fd\ua789\ufe13\ufe30\ufe55\uff1a]/g;

/**
 * Nome que vai para a tela. "Admin:" é escrito pelo app, pela identidade que o servidor deu;
 * convidado que digita "Admin: Fulano" aparece só como "Fulano". Letras de outro alfabeto
 * imitam qualquer palavra; por isso nome de convidado também não leva dois-pontos, nem parecidos.
 */
export function shownName(raw: string, admin: boolean): string {
  const name = raw.trim();
  if (admin) return name || "Sem nome";
  const plain = name.normalize("NFKC").replace(/\p{Default_Ignorable_Code_Point}|\p{Cf}/gu, "").replace(COLONS, ":");
  if (!plain.includes(":")) return plain.trim() ? name : "Sem nome";
  return plain.replace(/^(?:\W*admin\w*\s*:)+/i, "").replace(/\s*:\s*/g, " ").trim() || "Sem nome";
}

/** O convidado marcou o admin? Só assim a mensagem chega a ele. Aceita "@Admin" e "@ admin" do teclado do celular. */
export const callsAdmin = (text: string): boolean => /(?:^|[^\p{L}\p{N}_.@])@ ?admin(?![\p{L}\p{N}_])/iu.test(text);

/** A mensagem sem a marca do começo; vazio = a pessoa só marcou e não escreveu. */
export const withoutCall = (text: string): string => text.replace(/^\s*@ ?admin(?![\p{L}\p{N}_])[\s:;,.!-]*/iu, "").trim();

/** Tamanho escrito no começo de um JPEG, sem abrir a imagem; null = não é JPEG. */
export function jpegSize(b: Uint8Array): { width: number; height: number } | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let i = 2; i + 8 < b.length; ) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1]!;
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: (b[i + 5]! << 8) | b[i + 6]!, width: (b[i + 7]! << 8) | b[i + 8]! };
    }
    // Antes do quadro só valem segmentos com tamanho (tabelas, APPn, comentário). Os sem tamanho
    // enganariam a conta: este leitor pularia o quadro que o navegador vai abrir.
    const size = (b[i + 2]! << 8) | b[i + 3]!;
    const known = marker === 0xc4 || marker === 0xdb || marker === 0xdd || (marker >= 0xe0 && marker <= 0xef) || marker === 0xfe;
    if (!known || size < 2) return null;
    i += 2 + size;
  }
  return null;
}

/** O mesmo, para JPEG, PNG e WebP; null = outro formato ou começo estragado. */
export function imageSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 30) return null;
  const text = (at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (text(1, 3) === "PNG" && text(12, 4) === "IHDR") return { width: v.getUint32(16), height: v.getUint32(20) };
  if (text(0, 4) !== "RIFF" || text(8, 4) !== "WEBP") return jpegSize(b);
  const kind = text(12, 4);
  if (kind === "VP8X") return { width: 1 + (v.getUint32(24, true) & 0xffffff), height: 1 + (v.getUint32(26, true) >>> 8) };
  if (kind === "VP8 ") return { width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff };
  if (kind === "VP8L") {
    const bits = v.getUint32(21, true);
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
  }
  return null;
}

/** Foto escolhida antes de entrar: ocupa o lugar do vídeo que parou, também no palco. */
export const TURMA_PHOTO_SIDE = 512;

/** Foto de quem escreve ao admin, dentro da mensagem: quadrada e leve, porque vai num pacote só. */
export const FACE_SIDE = 192;
export const FACE_MAX_CHARS = 12_000;
const FACE_PREFIX = "data:image/jpeg;base64,";

/** Confere a foto que veio de fora; null = a legenda fica com a inicial do nome. */
export function facePhoto(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > FACE_MAX_CHARS || !raw.startsWith(FACE_PREFIX)) return null;
  const body = raw.slice(FACE_PREFIX.length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(body) || body.length % 4 !== 0) return null;
  // Poucos bytes podem abrir numa imagem gigante: vale o tamanho escrito no arquivo.
  const size = jpegSize(Uint8Array.from(atob(body), (c) => c.charCodeAt(0)));
  return size && size.width > 0 && size.height > 0 && Math.max(size.width, size.height) <= FACE_SIDE ? raw : null;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const RECORD_WIDTH = 1920;
export const RECORD_HEIGHT = 1080;
/** Diâmetro do círculo da câmera: um quinto da altura do vídeo. */
export const RECORD_FACE = 216;
export const RECORD_GAP = 24;

/**
 * Gravação: só o admin. Apresentando, a tela ocupa tudo e as câmeras dos admins ficam em
 * círculos no canto inferior direito; sem apresentação, a câmera ocupa tudo (dois admins, lado a lado).
 */
export function recordLayout(screen: boolean, cameras: number): Box[] {
  if (screen) {
    const [width, height, gap] = [RECORD_FACE, RECORD_FACE, RECORD_GAP];
    return Array.from({ length: cameras }, (_, i) => ({
      x: RECORD_WIDTH - (width + gap) * (i + 1),
      y: RECORD_HEIGHT - height - gap,
      width,
      height,
    }));
  }
  if (cameras === 1) return [{ x: 0, y: 0, width: RECORD_WIDTH, height: RECORD_HEIGHT }];
  const width = RECORD_WIDTH / 2;
  const height = (width * 9) / 16;
  return Array.from({ length: Math.min(cameras, 2) }, (_, i) => ({ x: i * width, y: (RECORD_HEIGHT - height) / 2, width, height }));
}

/** Mãos levantadas, na ordem de falar. O desempate é igual em todas as telas. */
export const handQueue = <T extends { id: string; handAt: number }>(people: readonly T[]): T[] =>
  people.filter((p) => p.handAt > 0).sort((a, b) => a.handAt - b.handAt || (a.id < b.id ? -1 : 1));

/** Mão levantada, como chega do aparelho de cada um: fora de um número de hora, vale como abaixada. */
export const handAt = (raw: string | undefined): number => {
  const at = Number(raw);
  return Number.isSafeInteger(at) && at > 0 ? at : 0;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Hora da mão levantada agora: sempre depois das que já estão na fila, mesmo com o relógio do aparelho
 * atrasado. Hora absurda, de quem mexeu na própria página, é ignorada: ela fica no fim e não arrasta ninguém.
 */
export const handTime = (raised: readonly number[], now: number): number =>
  Math.max(now, ...raised.filter((at) => at < now + DAY_MS).map((at) => at + 1));

const CAPTIONS_MAX = 3;
/** Com fila, uma legenda dá lugar à próxima depois deste tempo. */
const CAPTION_MIN_MS = 6000;
const captionMs = (text: string) => Math.min(25_000, 10_000 + 80 * text.length);

/**
 * Mensagens que estão passando como legenda em `now`, da mais antiga à mais nova. Depende só da
 * lista, da hora e de quantas cabem (na tela, com letra maior, menos que na gravação). Nenhuma é pulada; em enxurrada, esperam.
 */
export function captionsAt<T extends { at: number; text: string }>(list: readonly T[], now: number, max = CAPTIONS_MAX): Array<{ item: T; start: number; end: number }> {
  const out: Array<{ item: T; start: number; end: number }> = [];
  for (const item of list) {
    let start = Math.max(item.at, out.at(-1)?.start ?? 0);
    const oldest = out[out.length - max];
    if (oldest && oldest.end > start) {
      start = Math.max(start, oldest.start + CAPTION_MIN_MS);
      oldest.end = Math.min(oldest.end, start);
    }
    out.push({ item, start, end: start + captionMs(item.text) });
  }
  return out.filter((c) => c.start <= now && now < c.end);
}

/** Quebra o texto em até `max` linhas; o que passar disso vira reticências. */
export function wrapLines(text: string, fits: (line: string) => boolean, max: number): string[] {
  const lines: string[] = [];
  let rest = text.replace(/\s+/g, " ").trim();
  while (rest) {
    if (lines.length === max) {
      const last = [...lines[max - 1]!];
      while (last.length && !fits(`${last.join("")}…`)) last.pop();
      lines[max - 1] = `${last.join("").trimEnd()}…`;
      break;
    }
    if (fits(rest)) {
      lines.push(rest);
      break;
    }
    const chars = [...rest];
    let [lo, hi] = [1, chars.length - 1];
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (fits(chars.slice(0, mid).join(""))) lo = mid;
      else hi = mid - 1;
    }
    let head = chars.slice(0, lo).join("");
    const space = chars[lo] === " " ? head.length : head.lastIndexOf(" ");
    if (space > 0) head = head.slice(0, space);
    lines.push(head);
    rest = rest.slice(head.length).trimStart();
  }
  return lines;
}

/** Chave da aula no link (#s=...): nunca é enviada a servidor nenhum. */
export function turmaKeyFrom(hash: string): string | null {
  return hash.match(/[#&]s=([0-9a-f]{64})(?:&|$)/)?.[1] ?? null;
}
