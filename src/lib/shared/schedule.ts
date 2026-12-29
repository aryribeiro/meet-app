// Reunião marcada para outro dia: datas e ritmo da página de espera.

const HOUR = 60 * 60 * 1000;

/** Até quando dá para marcar. */
export const SCHEDULE_MAX_MS = 365 * 24 * HOUR;

/** Hora pedida ao servidor: precisa estar no futuro, até um ano. */
export const canSchedule = (at: unknown, now: number): at is number =>
  typeof at === "number" && Number.isInteger(at) && at > now && at <= now + SCHEDULE_MAX_MS;

/** "Terça-feira, 12 de janeiro de 2027", no fuso de quem lê. */
export function longDay(at: number): string {
  const day = new Date(at).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return day[0]!.toUpperCase() + day.slice(1);
}

export const clock = (at: number): string => new Date(at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

/** Valor de um campo de data e hora, no fuso do aparelho. */
export function fieldValue(at: number): string {
  return new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** Espera entre as consultas: curta perto da hora, longa com dias pela frente ou a aba escondida. */
export function pollDelay(scheduledAt: number, now: number, hidden: boolean): number {
  const delay = scheduledAt - now > HOUR ? 60_000 : 10_000;
  return hidden ? delay * 3 : delay;
}
