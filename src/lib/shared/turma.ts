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

/** Chave da aula no link (#s=...): nunca é enviada a servidor nenhum. */
export function turmaKeyFrom(hash: string): string | null {
  return hash.match(/[#&]s=([0-9a-f]{64})(?:&|$)/)?.[1] ?? null;
}
