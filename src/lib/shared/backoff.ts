/**
 * Espera antes da próxima tentativa (0 = primeira): dobra até o teto e metade dela é sorteada,
 * para que uma reunião inteira que caiu junta não volte a bater no servidor no mesmo instante.
 */
export function backoff(attempt: number, base = 1000, cap = 15_000, random: () => number = Math.random): number {
  const full = Math.min(cap, base * 2 ** attempt);
  return Math.round(full / 2 + (random() * full) / 2);
}
