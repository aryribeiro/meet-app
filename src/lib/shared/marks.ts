// Marcador de tela: o que é uma marcação, o que mudou de uma lista para outra e o que se aceita
// de fora. Coordenadas sempre num palco de 1920x1080, o mesmo da gravação: cada tela só muda a escala.

export const MARK_W = 1920;
export const MARK_H = 1080;
export const MARK_WIDTH_MAX = 50;
const MARKS_MAX = 400;
/** Números por traço (dois por ponto). */
const POINTS_MAX = 8000;
export const MARK_TEXT_MAX = 200;
/** Um pacote de dados da biblioteca leva até ~15 KB, já com a cifra. */
const PACKET_CHARS = 9000;
const CHUNK = 400;

const KINDS = ["pen", "highlighter", "laser", "line", "arrow", "rect", "rectFull", "oval", "ovalFull", "text", "image"] as const;
export type MarkKind = (typeof KINDS)[number];

/** Nunca muda por dentro: alterar é trocar por outra com o mesmo `id`. */
export interface Mark {
  id: string;
  kind: MarkKind;
  color: string;
  /** Espessura; no texto, o tamanho da letra. */
  width: number;
  /** Traço livre: x, y, x, y… Linha e formas: dois cantos. Texto e imagem: x, y, largura, altura. */
  p: number[];
  text?: string;
  /** Qual imagem, das que o autor mandou. */
  image?: string;
}

export type MarkStep =
  | { set: Mark }
  /** Mais pontos no fim de um traço: ele aparece enquanto é feito, sem reenviar o começo. */
  | { more: string; p: number[] }
  | { drop: string }
  | { order: string[] };

export const isStroke = (m: Mark) => m.kind === "pen" || m.kind === "highlighter" || m.kind === "laser";
const isBox = (m: Mark) => m.kind === "text" || m.kind === "image";

/** `next` é `old` com pontos a mais no fim. */
export function grew(old: Mark, next: Mark): boolean {
  const n = old.p.length;
  if (!isStroke(next) || old.kind !== next.kind || old.color !== next.color || old.width !== next.width || next.p.length <= n) return false;
  return old.p.every((v, i) => v === next.p[i]);
}

export function changes(prev: Mark[], next: Mark[]): MarkStep[] {
  if (prev === next) return [];
  const old = new Map(prev.map((m) => [m.id, m]));
  const now = new Set(next.map((m) => m.id));
  const steps: MarkStep[] = prev.filter((m) => !now.has(m.id)).map((m) => ({ drop: m.id }));
  for (const m of next) {
    const before = old.get(m.id);
    if (before === m) continue;
    let from = before?.p.length ?? 0;
    if (!before || !grew(before, m)) {
      steps.push({ set: { ...m, p: m.p.slice(0, CHUNK) } });
      from = CHUNK;
    }
    for (; from < m.p.length; from += CHUNK) steps.push({ more: m.id, p: m.p.slice(from, from + CHUNK) });
  }
  const order = next.map((m) => m.id);
  const natural = [...prev.filter((m) => now.has(m.id)), ...next.filter((m) => !old.has(m.id))];
  if (natural.some((m, i) => m.id !== order[i])) steps.push({ order });
  return steps;
}

export function apply(list: Mark[], steps: MarkStep[]): Mark[] {
  let out = [...list];
  for (const s of steps) {
    if ("set" in s) {
      const at = out.findIndex((m) => m.id === s.set.id);
      if (at >= 0) out[at] = s.set;
      else if (out.length < MARKS_MAX) out.push(s.set);
    } else if ("more" in s) {
      const at = out.findIndex((m) => m.id === s.more);
      const m = out[at];
      if (m && isStroke(m) && m.p.length + s.p.length <= POINTS_MAX) out[at] = { ...m, p: [...m.p, ...s.p] };
    } else if ("drop" in s) out = out.filter((m) => m.id !== s.drop);
    else {
      const place = new Map(s.order.map((id, i) => [id, i]));
      out.sort((a, b) => (place.get(a.id) ?? Infinity) - (place.get(b.id) ?? Infinity) || 0);
    }
  }
  return out;
}

/** Junta passos em pacotes que cabem no canal de dados. */
export function packets(steps: MarkStep[]): MarkStep[][] {
  const out: MarkStep[][] = [];
  let size = Infinity;
  for (const s of steps) {
    const n = JSON.stringify(s).length;
    if (size + n > PACKET_CHARS) {
      out.push([]);
      size = 0;
    }
    out.at(-1)!.push(s);
    size += n;
  }
  return out;
}

const isId = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9]{1,24}$/.test(v);
const isPoints = (v: unknown, max: number): v is number[] =>
  Array.isArray(v) && v.length <= max && v.length % 2 === 0 && v.every((n) => typeof n === "number" && Math.abs(n) <= 10_000);

function parseMark(raw: unknown): Mark | null {
  const m = raw as Partial<Mark> | null;
  if (!m || typeof m !== "object" || !isId(m.id) || !KINDS.includes(m.kind as MarkKind)) return null;
  if (typeof m.color !== "string" || !/^#[0-9a-f]{6}$/i.test(m.color)) return null;
  if (typeof m.width !== "number" || !(m.width > 0 && m.width <= 1000) || !isPoints(m.p, CHUNK)) return null;
  const made: Mark = { id: m.id, kind: m.kind!, color: m.color, width: m.width, p: m.p };
  if (isStroke(made)) return made.p.length >= 2 ? made : null;
  if (made.p.length !== 4) return null;
  if (made.kind === "text") return typeof m.text === "string" && m.text && m.text.length <= MARK_TEXT_MAX ? { ...made, text: m.text } : null;
  if (made.kind === "image") return isId(m.image) ? { ...made, image: m.image } : null;
  return made;
}

/** Um passo fora do formato invalida o pacote inteiro. */
export function parseSteps(raw: unknown): MarkStep[] | null {
  if (!Array.isArray(raw)) return null;
  const out: MarkStep[] = [];
  for (const s of raw as Array<Record<string, unknown> | null>) {
    if (!s || typeof s !== "object") return null;
    if ("set" in s) {
      const set = parseMark(s["set"]);
      if (!set) return null;
      out.push({ set });
    } else if (isId(s["more"]) && isPoints(s["p"], CHUNK)) out.push({ more: s["more"], p: s["p"] });
    else if (isId(s["drop"])) out.push({ drop: s["drop"] });
    else if (Array.isArray(s["order"]) && s["order"].length <= MARKS_MAX && s["order"].every(isId)) out.push({ order: s["order"] });
    else return null;
  }
  return out;
}

export interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** O marca-texto é largo; a ponta da seta passa da linha. */
export const strokeWidth = (m: Mark) => (m.kind === "highlighter" ? m.width * 4 : m.width);
export const arrowHead = (m: Mark) => Math.max(18, m.width * 3.5);

/** Os cantos da marcação, sem a espessura. `from`: só dos pontos daí em diante. */
export function frameOf(m: Mark, from = 0): Area {
  if (isBox(m)) return { x: m.p[0]!, y: m.p[1]!, w: m.p[2]!, h: m.p[3]! };
  let [x1, y1, x2, y2] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = from; i < m.p.length; i += 2) {
    x1 = Math.min(x1, m.p[i]!);
    x2 = Math.max(x2, m.p[i]!);
    y1 = Math.min(y1, m.p[i + 1]!);
    y2 = Math.max(y2, m.p[i + 1]!);
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/** Tudo o que ela pinta, com folga. */
export function inkOf(m: Mark, from = 0): Area {
  const { x, y, w, h } = frameOf(m, from);
  const pad = (isBox(m) ? 0 : strokeWidth(m) / 2) + (m.kind === "arrow" ? arrowHead(m) : 0) + 2;
  return { x: x - pad, y: y - pad, w: w + pad * 2, h: h + pad * 2 };
}

const toSegment = (x: number, y: number, x1: number, y1: number, x2: number, y2: number) => {
  const [dx, dy] = [x2 - x1, y2 - y1];
  const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - x1 - t * dx, y - y1 - t * dy);
};
const inside = (a: Area, x: number, y: number, pad: number) => x >= a.x - pad && x <= a.x + a.w + pad && y >= a.y - pad && y <= a.y + a.h + pad;

/** O ponto toca a tinta? O miolo de uma forma vazada não conta. */
function touches(m: Mark, x: number, y: number, reach: number): boolean {
  if (!inside(inkOf(m), x, y, reach)) return false;
  const far = reach + strokeWidth(m) / 2;
  const { p } = m;
  if (isStroke(m) || m.kind === "line" || m.kind === "arrow") {
    if (p.length === 2) return Math.hypot(x - p[0]!, y - p[1]!) <= far;
    for (let i = 2; i < p.length; i += 2) if (toSegment(x, y, p[i - 2]!, p[i - 1]!, p[i]!, p[i + 1]!) <= far) return true;
    return false;
  }
  const a = frameOf(m);
  if (m.kind === "rect") return !(x > a.x + far && x < a.x + a.w - far && y > a.y + far && y < a.y + a.h - far);
  if (m.kind === "oval") {
    const [rx, ry] = [a.w / 2, a.h / 2];
    const d = Math.hypot((x - a.x - rx) / (rx || 1), (y - a.y - ry) / (ry || 1));
    return Math.abs(d - 1) * Math.min(rx, ry) <= far;
  }
  return true;
}

/** A de cima que o ponto toca; `loose` aceita também o miolo das formas vazadas. */
export function pick(list: Mark[], x: number, y: number, reach: number, loose = false): Mark | undefined {
  const above = [...list].reverse();
  return (
    above.find((m) => touches(m, x, y, reach)) ??
    (loose ? above.find((m) => !isStroke(m) && inside(frameOf(m), x, y, reach)) : undefined)
  );
}

const tidy = (v: number) => Math.round(v * 10) / 10;

export const moved = (m: Mark, dx: number, dy: number): Mark => ({
  ...m,
  p: m.p.map((v, i) => (isBox(m) && i > 1 ? v : tidy(v + (i % 2 ? dy : dx)))),
});

/** Onde ela aparece num vídeo espelhado. Texto e imagem trocam de lado sem virar: continuam legíveis. */
export const mirrored = (m: Mark): Mark => ({
  ...m,
  p: isBox(m) ? [MARK_W - m.p[0]! - m.p[2]!, ...m.p.slice(1)] : m.p.map((v, i) => (i % 2 ? v : MARK_W - v)),
});

/** Aumenta ou encolhe a partir do canto de cima à esquerda, na mesma proporção. */
export function scaled(m: Mark, by: number): Mark {
  const a = frameOf(m);
  const p = isBox(m) ? [m.p[0]!, m.p[1]!, tidy(m.p[2]! * by), tidy(m.p[3]! * by)] : m.p.map((v, i) => tidy(i % 2 ? a.y + (v - a.y) * by : a.x + (v - a.x) * by));
  return { ...m, p, width: m.kind === "text" ? tidy(m.width * by) : m.width };
}

/**
 * Na gravação, uma tela quase do tamanho do vídeo entra ponto por ponto em vez de esticada até 6%
 * (ver `draw` e `fitsWhole`). As marcações encolhem junto, a partir do centro, e caem no mesmo lugar.
 */
export function recordedScale(width: number, height: number, W: number, H: number): number {
  const stretch = Math.min(W / width, H / height);
  return stretch > 1 && stretch < 1.06 ? 1 / stretch : 1;
}
