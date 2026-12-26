// Geometria de vídeo — funções PURAS (testáveis em Node).

/** "720p" é o MENOR lado do quadro: 1280×720 e 720×1280 (celular em pé) são
 *  ambos 720p. Rotular pela altura chamava um retrato de 720p de "1280p". */
export function frameLines(width: number, height: number): number {
  if (!(width > 0) || !(height > 0)) return 0;
  return Math.min(width, height);
}

const STANDARD = [360, 480, 720, 1080, 1440, 2160];

/** Rótulo para a pessoa: guia e janela são mais baixas que 16:9 (1920×902), e continuam sendo
 *  1080p de largura cheia. "902p" parecia defeito. */
export function shownLines(width: number, height: number): number {
  const lines = Math.max(frameLines(width, height), Math.round((Math.max(width, height) * 9) / 16) || 0);
  return STANDARD.find((s) => Math.abs(lines - s) <= s * 0.03) ?? lines;
}

/** Quadro em pé (celular na vertical): mostrar inteiro com barras laterais, não cortar. */
export function isPortrait(width: number, height: number): boolean {
  return width > 0 && height > 0 && height > width;
}
