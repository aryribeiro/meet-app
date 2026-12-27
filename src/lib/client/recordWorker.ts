// Monta a gravação fora da página: tela, câmeras em círculo e desenhos, 30 vezes por segundo.
// Tudo na memória comum: ler um quadro de volta da placa de vídeo, mesmo pequeno, segura uns
// 30 ms (medido em 26/12/2026), e a captura da tela perdia quadros por isso.
import { circle, fitsWhole, recolor, stick, sticker, type Place, type Planes, type Sticker } from "@/lib/shared/yuv";

export type ToRecordWorker =
  | { kind: "start"; painted: ReadableStream<VideoFrame>; writable: WritableStream<VideoFrame>; width: number; height: number; fps: number }
  /** null = ninguém apresentando. */
  | { kind: "screen"; readable: ReadableStream<VideoFrame> | null }
  /** As câmeras que devem estar no ar. Quem já estava vem sem `readable`. */
  | { kind: "cameras"; list: Array<{ id: string; x: number; y: number; side: number; readable?: ReadableStream<VideoFrame> }> }
  /** Um desenho parado por lugar; sem `data`, o lugar fica vazio. */
  | { kind: "sticker"; slot: "admins" | "captions"; box?: { x: number; y: number; w: number; h: number }; data?: ArrayBuffer }
  /** Um pedaço das marcações na tela, pelo número; sem `data`, ficou vazio. */
  | { kind: "tile"; at: number; box?: { x: number; y: number; w: number; h: number }; data?: ArrayBuffer };

/** `direct`: a tela está indo direto; a página só precisa mandar os desenhos. */
export interface FromRecordWorker {
  direct: boolean;
}

/** Cópias ou gravações ao mesmo tempo: quadro que nasce na placa de vídeo demora mais que um intervalo. */
const IN_FLIGHT = 3;

/** O quadro mais novo de uma faixa, já fora da placa de vídeo. A cópia corre à parte: a montagem não espera. */
class Live {
  private copying = 0;
  private stopped = false;
  private read = 0;
  private spare: Array<Uint8Array<ArrayBuffer>> = [];
  planes: Planes | null = null;
  color: VideoColorSpaceInit | undefined;
  /** Número do quadro em `planes`. */
  turn = 0;

  constructor(readable: ReadableStream<VideoFrame>) {
    void this.follow(readable.getReader());
  }

  private async follow(reader: ReadableStreamDefaultReader<VideoFrame>): Promise<void> {
    for (;;) {
      const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true as const }));
      if (done || this.stopped) {
        value?.close();
        return void reader.cancel().catch(() => undefined);
      }
      if (this.copying < IN_FLIGHT) void this.copy(value!, ++this.read);
      else value?.close();
    }
  }

  private async copy(frame: VideoFrame, turn: number): Promise<void> {
    this.copying++;
    const planes = await this.unload(frame).catch(() => null);
    // Terminou depois de um mais novo: não volta no tempo.
    if (turn > this.turn) {
      if (this.planes) this.spare.push(this.planes.data as Uint8Array<ArrayBuffer>);
      this.planes = planes;
      this.color = frame.colorSpace.toJSON();
      this.turn = turn;
    } else if (planes) this.spare.push(planes.data as Uint8Array<ArrayBuffer>);
    frame.close();
    this.copying--;
  }

  /** null = quadro que não sai para a memória neste formato: a página volta a pintar. */
  private async unload(frame: VideoFrame): Promise<Planes | null> {
    if (frame.format !== "I420" && frame.format !== "NV12") return null;
    const seen = frame.visibleRect!;
    // Janela de medida ímpar: a cor vale para 2 pontos, então o último fica de fora.
    const [width, height] = [seen.width & ~1, seen.height & ~1];
    const size = width * height;
    this.spare = this.spare.filter((b) => b.length === size * 1.5);
    const data = this.spare.pop() ?? new Uint8Array(size * 1.5);
    const step = frame.format === "NV12" ? 2 : 1;
    const layout = [{ offset: 0, stride: width }, { offset: size, stride: (width / 2) * step }];
    if (step === 1) layout.push({ offset: size * 1.25, stride: width / 2 });
    await frame.copyTo(data, { rect: { x: seen.x, y: seen.y, width, height }, layout });
    return { data, width, height, cb: size, cr: step === 1 ? size * 1.25 : size + 1, step };
  }

  stop(): void {
    this.stopped = true;
  }
}

const post = (m: FromRecordWorker) => (self as unknown as Worker).postMessage(m);
let [W, H] = [0, 0];
let writer: WritableStreamDefaultWriter<VideoFrame> | null = null;
let base = new Uint8Array(0);
let out = new Uint8Array(0);
let screen: Live | null = null;
let place: Place | null = null;
let size = "";
let lastStamp = 0;
let writing = 0;
let screenTurn = 0;
const cameras = new Map<string, { live: Live; x: number; y: number; side: number; turn: number; round: Sticker | null }>();
/** Guardado como veio: a conta das cores depende da tela, que pode chegar depois. */
interface Drawing {
  made: Sticker;
  bt709: boolean;
  rgba: Uint8ClampedArray;
  box: { x: number; y: number; w: number; h: number };
}
const drawings = new Map<string, Drawing>();
const tiles = new Map<number, Drawing>();

const bt709 = () => screen?.color?.matrix !== "smpte170m" && screen?.color?.matrix !== "bt470bg";
const stamp = () => (lastStamp = Math.max(lastStamp + 1, Math.round(performance.now() * 1000)));

async function write(frame: VideoFrame): Promise<void> {
  // Gravador atrasado: melhor perder um quadro do que acumular vídeo na memória.
  if (!writer || writing >= IN_FLIGHT) return frame.close();
  writing++;
  await writer.write(frame).catch(() => frame.close());
  writing--;
}

function takeScreen(): void {
  if (!screen || screen.turn === screenTurn) return;
  screenTurn = screen.turn;
  const p = screen.planes;
  const now = p ? `${p.width}x${p.height}` : "";
  if (now !== size) {
    size = now;
    place = p && fitsWhole(p.width, p.height, W, H);
    base.fill(16, 0, W * H).fill(128, W * H);
  }
  if (!p || !place) return void (place = null);
  for (let row = 0; row < p.height; row++) base.set(p.data.subarray(row * p.width, (row + 1) * p.width), (place.y + row) * W + place.x);
  const half = p.width / 2;
  for (let row = 0; row < p.height / 2; row++) {
    const to = W * H + (place.y / 2 + row) * (W / 2) + place.x / 2;
    if (p.step === 1) {
      base.set(p.data.subarray(p.cb + row * half, p.cb + (row + 1) * half), to);
      base.set(p.data.subarray(p.cr + row * half, p.cr + (row + 1) * half), to + (W * H) / 4);
    } else {
      for (let col = 0, i = p.cb + row * p.width; col < half; col++) {
        base[to + col] = p.data[i++]!;
        base[to + (W * H) / 4 + col] = p.data[i++]!;
      }
    }
  }
}

const drawing = ({ x, y, w, h }: Drawing["box"], data: ArrayBuffer): Drawing => {
  const rgba = new Uint8ClampedArray(data);
  return { made: sticker(rgba, x, y, w, h, bt709()), bt709: bt709(), rgba, box: { x, y, w, h } };
};

function paste(d: Drawing | undefined): void {
  if (!d) return;
  if (d.bt709 !== bt709()) Object.assign(d, { bt709: bt709(), made: sticker(d.rgba, d.box.x, d.box.y, d.box.w, d.box.h, bt709()) });
  stick(out, W, H, d.made);
}

function tick(): void {
  takeScreen();
  if (place) {
    out.set(base);
    paste(drawings.get("admins"));
    for (const c of cameras.values()) {
      if (c.live.turn !== c.turn) {
        c.turn = c.live.turn;
        c.round = c.live.planes && circle(c.live.planes, c.x, c.y, c.side);
        if (c.round && (c.live.color?.matrix === "bt709") !== bt709()) recolor(c.round, bt709());
      }
      if (c.round) stick(out, W, H, c.round);
    }
    for (const t of tiles.values()) paste(t);
    paste(drawings.get("captions"));
    const color = screen?.color;
    void write(new VideoFrame(out, { format: "I420", codedWidth: W, codedHeight: H, timestamp: stamp(), ...(color ? { colorSpace: color } : {}) }));
  }
  post({ direct: Boolean(place) });
}

/** O que a página pinta, quando a tela não está indo direto. */
async function relay(painted: ReadableStream<VideoFrame>): Promise<void> {
  const reader = painted.getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    const mine = place ? null : new VideoFrame(value, { timestamp: stamp() });
    value.close();
    if (mine) void write(mine);
  }
}

self.onmessage = ({ data }: MessageEvent<ToRecordWorker>) => {
  switch (data.kind) {
    case "start":
      [W, H] = [data.width, data.height];
      writer = data.writable.getWriter();
      base = new Uint8Array(W * H * 1.5);
      out = new Uint8Array(W * H * 1.5);
      setInterval(tick, 1000 / data.fps);
      void relay(data.painted);
      return;
    case "screen":
      screen?.stop();
      screen = data.readable && new Live(data.readable);
      place = null;
      size = "";
      screenTurn = 0;
      return;
    case "cameras":
      for (const [id, c] of cameras) {
        if (data.list.some((d) => d.id === id)) continue;
        c.live.stop();
        cameras.delete(id);
      }
      for (const { id, x, y, side, readable } of data.list) {
        const known = cameras.get(id);
        if (known) Object.assign(known, { x, y, side, turn: 0 });
        else if (readable) cameras.set(id, { live: new Live(readable), x, y, side, turn: 0, round: null });
      }
      return;
    case "sticker":
      if (data.box && data.data) drawings.set(data.slot, drawing(data.box, data.data));
      else drawings.delete(data.slot);
      return;
    case "tile":
      if (data.box && data.data) tiles.set(data.at, drawing(data.box, data.data));
      else tiles.delete(data.at);
  }
};
