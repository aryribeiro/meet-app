// Modo turma: o que servidor, navegador e testes precisam saber em comum.
export type TurmaRole = "professor" | "aluno";

/** Começo da identidade de quem dá aula. Só o servidor emite identidades. */
export const TURMA_PROFESSOR = "professor-";

/** Cada câmera sai em camadas; o servidor manda a do tamanho em que a imagem aparece. */
export const TURMA_THUMB = { width: 320, height: 180, bitrate: 120_000, fps: 15 } as const;
export const TURMA_STUDENT = { width: 640, height: 360, bitrate: 400_000, fps: 20 } as const;
export const TURMA_TEACHER = { width: 1280, height: 720, bitrate: 1_200_000, fps: 30 } as const;
/** Tela da aula: texto nítido antes de movimento; cada bit aqui se multiplica por aluno. */
export const TURMA_SCREEN = { bitrate: 1_500_000, fps: 15 } as const;

export const TURMA_NAME_MAX = 40;

/**
 * Nome que vai para a tela. "Admin:" é escrito pelo app, pela identidade que o servidor deu;
 * convidado que digita "Admin: Fulano" aparece só como "Fulano".
 */
export function shownName(raw: string, admin: boolean): string {
  const name = raw.trim();
  if (admin) return name || "Sem nome";
  const plain = name.normalize("NFKC").replace(/\p{Cf}/gu, "");
  const honest = plain.replace(/^(?:\W*admin\w*\s*:)+\s*/i, "");
  return (honest === plain ? name : honest) || "Sem nome";
}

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
    const size = (b[i + 2]! << 8) | b[i + 3]!;
    if (marker === 0xda || size < 2) return null;
    i += 2 + size;
  }
  return null;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const RECORD_WIDTH = 1920;
export const RECORD_HEIGHT = 1080;

/**
 * Gravação: só o admin. Apresentando, a tela ocupa tudo e as câmeras dos admins ficam no
 * canto inferior direito; sem apresentação, a câmera ocupa tudo (dois admins, lado a lado).
 */
export function recordLayout(screen: boolean, cameras: number): Box[] {
  if (screen) {
    const [width, height, gap] = [384, 216, 24];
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

/** Chave da aula no link (#s=...): nunca é enviada a servidor nenhum. */
export function turmaKeyFrom(hash: string): string | null {
  return hash.match(/[#&]s=([0-9a-f]{64})(?:&|$)/)?.[1] ?? null;
}
