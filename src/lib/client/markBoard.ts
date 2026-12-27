"use client";

// Quadro do marcador: as marcações deste admin (com desfazer), as que chegam dos outros admins e o
// envio do que mudou. O mesmo desenho serve para a tela de todos e para a gravação.
import type { ByteStreamReader, Room } from "livekit-client";
import {
  MARK_H,
  MARK_W,
  apply,
  arrowHead,
  changes,
  grew,
  inkOf,
  isStroke,
  packets,
  parseSteps,
  strokeWidth,
  type Area,
  type Mark,
  type MarkStep,
} from "@/lib/shared/marks";
import { imageSize } from "@/lib/shared/turma";

export const MARK_TOPIC = "marcas";
const IMAGE_TOPIC = "marca-imagem";
const IMAGE_MAX_BYTES = 4_000_000;
const IMAGE_MAX_SIDE = 1920;
const IMAGES_MAX = 30;
/** Pausa entre envios: 25 por segundo parecem contínuos. */
const SEND_MS = 40;
const LASER_MS = 350;
/** Números num traço; daí em diante ele termina e começa outro. */
export const STROKE_MAX = 7600;
const MINE_MAX = 380;

interface Packet {
  selo: string;
  /** Só para esta pessoa: quem acabou de chegar. A biblioteca entrega a todos quando há cifra. */
  para?: string;
  /** Esquece tudo deste autor antes de aplicar. */
  zera?: 1;
  passos: MarkStep[];
}

export class MarkBoard {
  mine: Mark[] = [];
  private past: Mark[][] = [];
  private future: Mark[][] = [];
  private laser: Mark | null = null;
  private trail: Array<{ x: number; y: number; at: number }> = [];
  private others = new Map<string, Mark[]>();
  /** Imagens abertas, por autor e imagem. As minhas ficam em "". */
  private pictures = new Map<string, ImageBitmap>();
  private files = new Map<string, Blob>();
  /** Imagens que alguém ainda não tem ("" = todos). Só saem daqui se estiverem na tela: desfeita, fica comigo. */
  private owed = new Map<string, Set<string>>();
  private room: Room | null = null;
  private seal: () => string = () => "";
  /** O que os outros já têm. null = não se sabe: vai tudo de novo. */
  private sent: Mark[] | null = [];
  private newcomers = new Set<string>();
  private pumping = false;
  private listeners = new Set<() => void>();
  version = 0;

  readonly subscribe = (on: () => void): (() => void) => {
    this.listeners.add(on);
    return () => void this.listeners.delete(on);
  };
  readonly current = (): number => this.version;
  private changed(send = true): void {
    this.version++;
    for (const on of this.listeners) on();
    if (!send) return;
    this.sendOwed();
    void this.pump();
  }

  // ------------------------------------------------------------------ o que eu faço

  /** Muda sem guardar para desfazer: o gesto ainda está no meio. */
  show(list: Mark[]): void {
    if (list === this.mine || list.length > MINE_MAX) return;
    this.mine = list;
    this.changed();
  }
  /** Fim do gesto: `before` é como estava antes dele. */
  commit(before: Mark[]): void {
    if (before === this.mine) return;
    this.past.push(before);
    if (this.past.length > 100) this.past.shift();
    this.future = [];
    this.changed();
  }
  change(list: Mark[]): void {
    const before = this.mine;
    this.show(list);
    this.commit(before);
  }
  undo(): void {
    this.step(this.past, this.future);
  }
  redo(): void {
    this.step(this.future, this.past);
  }
  private step(from: Mark[][], to: Mark[][]): void {
    const list = from.pop();
    if (!list) return;
    to.push(this.mine);
    this.mine = list;
    this.changed();
  }
  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** Fechou o marcador: nada fica, nem para desfazer. */
  close(): void {
    this.mine = [];
    this.past = [];
    this.future = [];
    this.laser = null;
    this.trail = [];
    this.files.clear();
    this.owed.clear();
    this.dropPictures("");
    if (this.sent?.length !== 0) this.sent = null;
    this.changed();
  }

  /** O rastro do laser some sozinho e não entra no desfazer. */
  point(x: number, y: number, width: number): void {
    this.trail.push({ x, y, at: performance.now() });
    this.fade(width);
  }
  private fade(width: number): void {
    const now = performance.now();
    this.trail = this.trail.filter((t) => now - t.at < LASER_MS);
    const last = this.trail.at(-1);
    this.laser = last ? { id: "laser", kind: "laser", color: "#ff0000", width, p: this.trail.slice(-60).flatMap((t) => [t.x, t.y]) } : null;
    this.changed();
    if (last && !this.fading) {
      this.fading = true;
      setTimeout(() => {
        this.fading = false;
        this.fade(width);
      }, 50);
    }
  }
  private fading = false;

  /** Abre a imagem colada e a deixa pronta para enviar; devolve o nome dela e o tamanho. */
  async addPicture(file: Blob): Promise<{ id: string; w: number; h: number }> {
    const full = await createImageBitmap(file);
    const fit = Math.min(1, IMAGE_MAX_SIDE / Math.max(full.width, full.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(full.width * fit));
    canvas.height = Math.max(1, Math.round(full.height * fit));
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(full, 0, 0, canvas.width, canvas.height);
    full.close();
    const save = (type: string, quality: number) => new Promise<Blob | null>((r) => canvas.toBlob(r, type, quality));
    let small = await save("image/webp", 0.92);
    // O Safari devolve PNG quando não sabe gravar WebP, e ele pode passar do teto.
    if (!small || small.size > IMAGE_MAX_BYTES) small = await save("image/jpeg", 0.85);
    if (!small || small.size > IMAGE_MAX_BYTES) throw new Error("imagem grande demais");
    const id = newMarkId();
    this.files.set(id, small);
    this.keepPicture("", id, await createImageBitmap(small));
    this.owed.set(id, new Set([""]));
    return { id, w: canvas.width, h: canvas.height };
  }

  private owe(to: string): void {
    for (const id of this.files.keys()) this.owed.set(id, new Set([...(this.owed.get(id) ?? []), to]));
    this.sendOwed();
  }
  private sendOwed(): void {
    if (this.owed.size === 0 || !this.room) return;
    for (const { image } of this.mine) {
      const to = image && this.owed.get(image);
      if (!to) continue;
      this.owed.delete(image);
      for (const who of to.has("") ? [""] : to) void this.sendPicture(image, who).catch(() => undefined);
    }
  }
  private async sendPicture(id: string, to?: string): Promise<void> {
    const file = this.files.get(id);
    if (!file || !this.room) return;
    const writer = await this.room.localParticipant.streamBytes({
      topic: IMAGE_TOPIC,
      name: id,
      totalSize: file.size,
      attributes: { selo: this.seal() },
      ...(to ? { destinationIdentities: [to] } : {}),
    });
    try {
      await writer.write(new Uint8Array(await file.arrayBuffer()));
    } finally {
      await writer.close();
    }
  }

  // ------------------------------------------------------------------ a reunião

  join(room: Room, seal: () => string): void {
    this.room = room;
    this.seal = seal;
    this.sent = null;
    this.resend();
  }
  leave(room: Room): void {
    if (this.room === room) this.room = null;
    for (const who of [...this.others.keys()]) this.forget(who);
  }
  /** Depois de uma queda, os outros podem ter me tirado da lista: vai tudo de novo. */
  resend(): void {
    this.owe("");
    if (this.mine.length === 0) return;
    this.sent = null;
    void this.pump();
  }
  /** Alguém chegou: recebe o que já está desenhado. */
  greet(identity: string): void {
    this.owe(identity);
    if (this.mine.length === 0) return;
    this.newcomers.add(identity);
    void this.pump();
  }

  private async pump(): Promise<void> {
    if (this.pumping || !this.room) return;
    this.pumping = true;
    try {
      while (this.room) {
        const room = this.room;
        const now = this.laser ? [...this.mine, this.laser] : this.mine;
        const whole = this.sent === null;
        const steps = changes(this.sent ?? [], now);
        const news = [...this.newcomers];
        this.newcomers.clear();
        if (!whole && steps.length === 0 && news.length === 0) return;
        this.sent = now;
        if (whole || steps.length > 0) await this.post(room, steps, whole);
        for (const para of news) await this.post(room, changes([], now), true, para);
        await new Promise((r) => setTimeout(r, SEND_MS));
      }
    } catch {
      // Sem ligação: na volta (ou na próxima mudança) vai tudo de novo.
      this.sent = null;
    } finally {
      this.pumping = false;
    }
  }
  private async post(room: Room, steps: MarkStep[], zero: boolean, para?: string): Promise<void> {
    const parts = packets(steps);
    if (zero && parts.length === 0) parts.push([]);
    for (const [i, passos] of parts.entries()) {
      const pk: Packet = { selo: this.seal(), passos, ...(para ? { para } : {}), ...(zero && i === 0 ? { zera: 1 } : {}) };
      await room.localParticipant.publishData(new TextEncoder().encode(JSON.stringify(pk)), { reliable: true, topic: MARK_TOPIC });
    }
  }

  /** Quem chama já conferiu o selo e que `who` é admin. */
  receive(who: string, me: string, raw: { para?: unknown; zera?: unknown; passos?: unknown }): void {
    if (raw.para !== undefined && raw.para !== me) return;
    const steps = parseSteps(raw.passos);
    if (!steps) return;
    const before = raw.zera === 1 ? [] : (this.others.get(who) ?? []);
    // Fechou o marcador: as imagens também se vão. Para quem chega, elas podem ter vindo antes.
    if (raw.zera === 1 && steps.length === 0) this.dropPictures(who);
    const list = apply(before, steps);
    if (list.length > 0) this.others.set(who, list);
    else this.others.delete(who);
    this.changed(false);
  }

  receivePictures(room: Room, seal: () => string, isAdmin: (identity: string) => boolean): void {
    // Uma aberta por vez: várias juntas pesariam na memória.
    let queue: Promise<unknown> = Promise.resolve();
    room.registerByteStreamHandler(IMAGE_TOPIC, (reader, { identity }) => {
      const { name, size, attributes } = reader.info;
      const wanted = isAdmin(identity) && attributes?.["selo"] === seal() && /^[a-z0-9]{1,24}$/.test(name) && (size ?? Infinity) <= IMAGE_MAX_BYTES;
      const file = readAll(reader, wanted).catch(() => null);
      queue = queue
        .then(async () => {
          const got = await file;
          // Poucos bytes podem abrir numa imagem gigante: vale o tamanho escrito no arquivo.
          const dims = got && imageSize(new Uint8Array(await got.arrayBuffer()));
          if (!dims || !dims.width || !dims.height || Math.max(dims.width, dims.height) > IMAGE_MAX_SIDE) return;
          this.keepPicture(identity, name, await createImageBitmap(got));
          this.changed(false);
        })
        .catch(() => undefined);
    });
  }

  /** Saiu da reunião: as marcações dele saem junto. */
  forget(who: string): void {
    this.dropPictures(who);
    if (this.others.delete(who)) this.changed(false);
  }

  private keepPicture(who: string, id: string, pic: ImageBitmap): void {
    const key = `${who}/${id}`;
    this.pictures.get(key)?.close();
    this.pictures.set(key, pic);
    const his = [...this.pictures.keys()].filter((k) => k.startsWith(`${who}/`));
    if (his.length <= IMAGES_MAX) return;
    this.pictures.get(his[0]!)?.close();
    this.pictures.delete(his[0]!);
  }
  private dropPictures(who: string): void {
    for (const [key, pic] of this.pictures) {
      if (!key.startsWith(`${who}/`)) continue;
      pic.close();
      this.pictures.delete(key);
    }
  }

  // ------------------------------------------------------------------ desenho

  /** Todas as marcações, na ordem de pintar: as dos outros e, por cima, as minhas. `who`: só as desta pessoa. */
  layers(me: string, who?: string): Drawn[] {
    const mine = this.laser ? [...this.mine, this.laser] : this.mine;
    const all: Array<[string, string, Mark[]]> = [...[...this.others].map(([id, list]) => [id, id, list] as [string, string, Mark[]]), [me, "", mine]];
    return all
      .filter(([id]) => who === undefined || id === who)
      .flatMap(([, key, list]) => list.map((mark) => ({ mark, key: `${key}/${mark.id}`, picture: mark.image ? this.pictures.get(`${key}/${mark.image}`) : undefined })));
  }
}

export interface Drawn {
  mark: Mark;
  key: string;
  picture?: ImageBitmap;
}

export const newMarkId = () => (crypto.randomUUID?.() ?? `${Math.random()}${Math.random()}`).replace(/[^a-z0-9]/g, "").slice(0, 12);

async function readAll(reader: ByteStreamReader, wanted: boolean): Promise<Blob | null> {
  const parts: Uint8Array[] = [];
  let size = 0;
  // O que não serve é lido e jogado fora: parado, ele se acumularia na memória.
  for await (const part of reader) {
    size += part.byteLength;
    if (wanted && size <= IMAGE_MAX_BYTES) parts.push(part);
  }
  return wanted && size <= IMAGE_MAX_BYTES ? new Blob(parts as BlobPart[]) : null;
}

export const markFont = (size: number) => `600 ${size}px system-ui, "Segoe UI", sans-serif`;

export function paintMark(ctx: CanvasRenderingContext2D, { mark: m, picture }: Drawn): void {
  const [x1, y1, x2, y2] = m.p as [number, number, number, number];
  ctx.save();
  ctx.strokeStyle = ctx.fillStyle = m.color;
  ctx.lineWidth = strokeWidth(m);
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.beginPath();
  if (isStroke(m)) {
    if (m.kind === "highlighter") {
      ctx.globalAlpha = 0.35;
      ctx.lineCap = "butt";
    }
    if (m.kind === "laser") {
      ctx.shadowColor = m.color;
      ctx.shadowBlur = 12;
    }
    const n = m.p.length;
    ctx.moveTo(x1, y1);
    if (n === 2) {
      ctx.lineCap = "round";
      ctx.lineTo(x1 + 0.01, y1);
    }
    // Curva pelo meio de cada par de pontos: o traço sai liso, sem quinas.
    for (let i = 2; i < n - 2; i += 2) ctx.quadraticCurveTo(m.p[i]!, m.p[i + 1]!, (m.p[i]! + m.p[i + 2]!) / 2, (m.p[i + 1]! + m.p[i + 3]!) / 2);
    if (n > 2) ctx.lineTo(m.p[n - 2]!, m.p[n - 1]!);
    ctx.stroke();
  } else if (m.kind === "line") {
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  } else if (m.kind === "arrow") {
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const head = Math.min(arrowHead(m), Math.hypot(x2 - x1, y2 - y1));
    // A linha para dentro da ponta: a espessura dela não passa do bico.
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2 - Math.cos(angle) * head * 0.8, y2 - Math.sin(angle) * head * 0.8);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    for (const side of [-0.45, 0.45]) ctx.lineTo(x2 - Math.cos(angle + side) * head, y2 - Math.sin(angle + side) * head);
    ctx.fill();
  } else if (m.kind === "rect" || m.kind === "rectFull") {
    ctx.rect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    if (m.kind === "rect") ctx.stroke();
    else ctx.fill();
  } else if (m.kind === "oval" || m.kind === "ovalFull") {
    ctx.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2, 0, 0, Math.PI * 2);
    if (m.kind === "oval") ctx.stroke();
    else ctx.fill();
  } else if (m.kind === "text") {
    // `x2` e `y2` aqui são largura e altura: a letra de cada aparelho difere, o espaço não.
    ctx.font = markFont(m.width);
    ctx.textBaseline = "middle";
    ctx.fillText(m.text ?? "", x1, y1 + y2 / 2, x2);
  } else if (picture) {
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(picture, x1, y1, x2, y2);
  }
  ctx.restore();
}

/** Pedaços do quadro da gravação: só o que mudou é redesenhado e mandado para a montagem. */
const TILE_W = 256;
const TILE_H = 144;

export interface Tile {
  at: number;
  box?: { x: number; y: number; w: number; h: number };
  data?: ArrayBuffer;
}

export class MarkTiles {
  private ctx: CanvasRenderingContext2D;
  private shown: Drawn[] = [];
  private shrink = 1;
  private filled = new Set<number>();

  private readonly W: number;
  private readonly H: number;

  constructor(W: number, H: number) {
    this.W = W;
    this.H = H;
    const canvas = Object.assign(document.createElement("canvas"), { width: W, height: H });
    this.ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  }

  /** `shrink`: ver `recordedScale`. */
  update(next: Drawn[], shrink: number): Tile[] {
    const { ctx, W, H } = this;
    const k = (W / MARK_W) * shrink;
    const [left, top] = [(W - MARK_W * k) / 2, (H - MARK_H * k) / 2];
    const dirty = new Set<number>();
    const [cols, rows] = [Math.ceil(W / TILE_W), Math.ceil(H / TILE_H)];
    const soil = (a: Area) => {
      const at = (v: number, size: number, max: number) => Math.max(0, Math.min(max - 1, Math.floor(v / size)));
      const [x1, x2] = [left + a.x * k - 2, left + (a.x + a.w) * k + 2];
      const [y1, y2] = [top + a.y * k - 2, top + (a.y + a.h) * k + 2];
      if (x2 < 0 || y2 < 0 || x1 > W || y1 > H) return;
      for (let r = at(y1, TILE_H, rows); r <= at(y2, TILE_H, rows); r++) for (let c = at(x1, TILE_W, cols); c <= at(x2, TILE_W, cols); c++) dirty.add(r * cols + c);
    };
    if (shrink !== this.shrink) for (let i = 0; i < cols * rows; i++) dirty.add(i);
    const ink = (m: Mark, from = 0): Area => {
      const a = inkOf(m, from);
      // O brilho do laser passa da linha.
      return m.kind === "laser" ? { x: a.x - 24, y: a.y - 24, w: a.w + 48, h: a.h + 48 } : a;
    };
    const old = new Map(this.shown.map((d, i) => [d.key, { d, i }]));
    let last = -1;
    for (const d of next) {
      const was = old.get(d.key);
      old.delete(d.key);
      if (was && was.d.mark === d.mark && was.d.picture === d.picture && was.i > last) {
        last = was.i;
        continue;
      }
      if (was) last = Math.max(last, was.i);
      // Um traço que cresce só muda perto da ponta.
      if (was && was.d.mark !== d.mark && grew(was.d.mark, d.mark)) soil(ink(d.mark, Math.max(0, was.d.mark.p.length - 6)));
      else {
        soil(ink(d.mark));
        if (was) soil(ink(was.d.mark));
      }
    }
    for (const { d } of old.values()) soil(ink(d.mark));
    this.shown = next;
    this.shrink = shrink;
    if (dirty.size === 0) return [];

    const boxOf = (at: number) => {
      const [x, y] = [(at % cols) * TILE_W, Math.floor(at / cols) * TILE_H];
      return { x, y, w: Math.min(TILE_W, W - x), h: Math.min(TILE_H, H - y) };
    };
    ctx.save();
    ctx.beginPath();
    for (const at of dirty) {
      const b = boxOf(at);
      ctx.rect(b.x, b.y, b.w, b.h);
    }
    ctx.clip();
    ctx.clearRect(0, 0, W, H);
    ctx.setTransform(k, 0, 0, k, left, top);
    for (const d of next) paintMark(ctx, d);
    ctx.restore();

    const out: Tile[] = [];
    for (const at of dirty) {
      const box = boxOf(at);
      const { data } = ctx.getImageData(box.x, box.y, box.w, box.h);
      if (new Uint32Array(data.buffer).some((v) => v !== 0)) {
        this.filled.add(at);
        out.push({ at, box, data: data.buffer as ArrayBuffer });
      } else if (this.filled.delete(at)) out.push({ at });
    }
    return out;
  }
}
