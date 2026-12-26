// O navegador grava MP4 em pedaços e não escreve o índice do arquivo: sem ele não há duração nem
// como avançar, e o Windows chuta quadros por segundo e som. Aqui o índice é montado enquanto os
// pedaços passam e escrito no fim. Nada é recomprimido nem movido: o cabeçalho antigo vira o
// começo de um bloco de mídia (`mdat`) que abraça todos os pedaços, e o índice novo aponta para
// dentro dele.

interface TrackIndex {
  /** Instante do primeiro quadro, na escala da trilha. */
  first: number;
  last: number;
  lastDuration: number;
  /** Duração de cada quadro, menos a do último. */
  deltas: number[];
  sizes: number[];
  /** Números (a partir de 1) dos quadros por onde dá para começar a tocar. */
  keys: number[];
  /** Onde começa cada sequência de quadros e quantos ela tem. */
  chunkAt: number[];
  chunkCount: number[];
}

export interface Mp4Ending {
  /** Vai depois do último byte gravado. */
  index: Uint8Array;
  /** Substitui os bytes que estão em `at`. */
  at: number;
  header: Uint8Array;
  /** O que estava em `at`, para continuar gravando depois de um salvamento parcial. */
  original: Uint8Array;
}

const HEADER = 16;
/** Cabeçalhos têm poucos KB; mais que isso não é arquivo do navegador. */
const BOX_MAX = 16 * 1024 * 1024;

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const typeAt = (b: Uint8Array, at: number) => String.fromCharCode(b[at + 4]!, b[at + 5]!, b[at + 6]!, b[at + 7]!);

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function box(type: string, ...parts: Uint8Array[]): Uint8Array {
  const body = join(parts);
  const out = new Uint8Array(8 + body.length);
  view(out).setUint32(0, out.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  return out;
}

function u32(...values: number[]): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  const v = view(out);
  values.forEach((n, i) => v.setUint32(i * 4, n));
  return out;
}

/** Caixas dentro de uma caixa: tipo e bytes inteiros (com os 8 do cabeçalho). */
function* inside(b: Uint8Array): Generator<[string, Uint8Array]> {
  for (let at = 8; at + 8 <= b.length; ) {
    const size = view(b).getUint32(at);
    if (size < 8 || at + size > b.length) throw new Error("caixa fora do lugar");
    yield [typeAt(b, at), b.subarray(at, at + size)];
    at += size;
  }
}

/** Troca a duração de `mvhd`, `mdhd` ou `tkhd`; `extra` = bytes entre as datas e a duração. */
function withDuration(b: Uint8Array, extra: number, duration: number): Uint8Array {
  const out = b.slice();
  const wide = out[8] === 1;
  const at = 12 + (wide ? 16 : 8) + extra;
  if (wide) view(out).setBigUint64(at, BigInt(duration));
  else view(out).setUint32(at, duration);
  return out;
}
/** Campo de 4 bytes logo depois das datas: escala em `mvhd`/`mdhd`, número da trilha em `tkhd`. */
const afterDates = (b: Uint8Array) => view(b).getUint32(12 + (b[8] === 1 ? 16 : 8));

/** Valores iguais seguidos viram um par (quantos, valor). */
function runs(values: number[]): number[] {
  const out: number[] = [];
  for (const v of values) {
    if (out.length > 0 && out[out.length - 1] === v) out[out.length - 2]!++;
    else out.push(1, v);
  }
  return out;
}

function tables(t: TrackIndex, stsd: Uint8Array): Uint8Array {
  const times = runs([...t.deltas, t.lastDuration]);
  const perChunk: number[] = [];
  t.chunkCount.forEach((n, i) => {
    if (n !== t.chunkCount[i - 1]) perChunk.push(i + 1, n, 1);
  });
  const offsets = new Uint8Array(t.chunkAt.length * 8);
  t.chunkAt.forEach((at, i) => view(offsets).setBigUint64(i * 8, BigInt(at)));
  const allKeys = t.keys.length === t.sizes.length;
  return box(
    "stbl",
    stsd,
    box("stts", u32(0, times.length / 2), numbers(times)),
    ...(allKeys ? [] : [box("stss", u32(0, t.keys.length), numbers(t.keys))]),
    box("stsc", u32(0, perChunk.length / 3), numbers(perChunk)),
    box("stsz", u32(0, 0, t.sizes.length), numbers(t.sizes)),
    box("co64", u32(0, t.chunkAt.length), offsets),
  );
}

/** Como `u32`, para listas longas: espalhar centenas de milhares de argumentos estoura a pilha. */
function numbers(values: number[]): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  const v = view(out);
  for (let i = 0; i < values.length; i++) v.setUint32(i * 4, values[i]!);
  return out;
}

export class Mp4Index {
  /** Formato que este código não conhece: o arquivo fica como o navegador fez. */
  private broken = false;
  private size = 0;
  private skip = 0;
  private need = 8;
  private held: Uint8Array[] = [];
  private have = 0;
  private moov: Uint8Array | null = null;
  private moovAt = 0;
  private tracks = new Map<number, TrackIndex>();

  /** Os bytes do arquivo, em ordem, partidos de qualquer jeito. */
  feed(bytes: Uint8Array): void {
    if (this.broken) return;
    try {
      this.read(bytes);
    } catch {
      this.broken = true;
    }
  }

  private read(bytes: Uint8Array): void {
    let at = 0;
    while (at < bytes.length) {
      if (this.skip > 0) {
        const n = Math.min(this.skip, bytes.length - at);
        this.skip -= n;
        this.size += n;
        at += n;
        continue;
      }
      const n = Math.min(this.need - this.have, bytes.length - at);
      // Cópia: quem chamou pode reaproveitar a memória.
      this.held.push(bytes.slice(at, at + n));
      this.have += n;
      this.size += n;
      at += n;
      if (this.have === this.need) this.boxReady();
    }
  }

  private boxReady(): void {
    const b = join(this.held);
    this.held = [b];
    const type = typeAt(b, 0);
    let size = view(b).getUint32(0);
    if (size === 1) {
      if (b.length < 16) return void (this.need = 16);
      size = Number(view(b).getBigUint64(8));
    }
    if (size < b.length) throw new Error("tamanho inválido");
    const start = this.size - b.length;
    if (type === "moov" || type === "moof") {
      if (size > BOX_MAX) throw new Error("cabeçalho grande demais");
      if (b.length < size) return void (this.need = size);
      if (type === "moof") this.fragment(b, start);
      else {
        this.moov = b;
        this.moovAt = start;
      }
    } else {
      this.skip = size - b.length;
    }
    this.held = [];
    this.have = 0;
    this.need = 8;
  }

  private fragment(moof: Uint8Array, start: number): void {
    for (const [type, traf] of inside(moof)) {
      if (type !== "traf") continue;
      let track: TrackIndex | undefined;
      let [time, duration, bytes, flags] = [0, -1, -1, -1];
      for (const [kind, b] of inside(traf)) {
        const v = view(b);
        const has = v.getUint32(8) & 0xffffff;
        if (kind === "tfhd") {
          // Endereços contados a partir deste pedaço, e nenhum campo que mude isso.
          if (!(has & 0x20000) || has & 0x3) throw new Error("endereços de outro jeito");
          const id = v.getUint32(12);
          let at = 16;
          if (has & 0x8) [duration, at] = [v.getUint32(at), at + 4];
          if (has & 0x10) [bytes, at] = [v.getUint32(at), at + 4];
          if (has & 0x20) flags = v.getUint32(at);
          track = this.tracks.get(id);
          if (!track) {
            track = { first: -1, last: 0, lastDuration: 0, deltas: [], sizes: [], keys: [], chunkAt: [], chunkCount: [] };
            this.tracks.set(id, track);
          }
        } else if (kind === "tfdt") {
          time = b[8] === 1 ? Number(v.getBigUint64(12)) : v.getUint32(12);
        } else if (kind === "trun") {
          if (!track || !(has & 0x1) || has & 0x800) throw new Error("sequência de outro jeito");
          const count = v.getUint32(12);
          let at = 20;
          const firstFlags = has & 0x4 ? v.getUint32((at += 4) - 4) : null;
          if (count === 0) continue;
          track.chunkAt.push(start + v.getInt32(16));
          track.chunkCount.push(count);
          for (let i = 0; i < count; i++) {
            const d = has & 0x100 ? v.getUint32((at += 4) - 4) : duration;
            const s = has & 0x200 ? v.getUint32((at += 4) - 4) : bytes;
            const own = has & 0x400 ? v.getUint32((at += 4) - 4) : flags;
            const f = i === 0 && firstFlags !== null ? firstFlags : own;
            if (d < 0 || s < 0 || f < 0) throw new Error("falta informação do quadro");
            if (track.first < 0) track.first = time;
            else {
              // Nunca para trás: um arredondamento entre pedaços vira espera zero.
              const delta = Math.max(0, time - track.last);
              track.deltas.push(delta);
              time = track.last + delta;
            }
            track.last = time;
            track.lastDuration = d;
            track.sizes.push(s);
            if (!(f & 0x10000)) track.keys.push(track.sizes.length);
            time += d;
          }
        }
      }
    }
  }

  /** O que falta escrever para o arquivo ficar completo agora; null = não é possível, deixe como está. */
  finish(): Mp4Ending | null {
    const { moov, moovAt, size } = this;
    if (this.broken || !moov || moov.length < HEADER || this.tracks.size === 0) return null;
    try {
      const parts = [...inside(moov)];
      const mvhd = parts.find(([t]) => t === "mvhd")![1];
      const scale = afterDates(mvhd);
      let longest = 0;
      const traks: Uint8Array[] = [];
      for (const [type, trak] of parts) {
        if (type !== "trak") continue;
        const made = this.track(trak, scale);
        if (!made) continue;
        traks.push(made.trak);
        longest = Math.max(longest, made.duration);
      }
      if (traks.length !== this.tracks.size) return null;
      const header = new Uint8Array(HEADER);
      header.set(u32(1));
      header.set([0x6d, 0x64, 0x61, 0x74], 4); // mdat
      view(header).setBigUint64(8, BigInt(size - moovAt));
      const rest = parts.filter(([t]) => !["mvhd", "trak", "mvex"].includes(t)).map(([, b]) => b);
      return {
        index: box("moov", withDuration(mvhd, 4, longest), ...traks, ...rest),
        at: moovAt,
        header,
        original: moov.slice(0, HEADER),
      };
    } catch {
      return null;
    }
  }

  private track(trak: Uint8Array, movieScale: number): { trak: Uint8Array; duration: number } | null {
    const parts = new Map(inside(trak));
    const tkhd = parts.get("tkhd")!;
    const t = this.tracks.get(afterDates(tkhd));
    if (!t) return null;
    const mdia = new Map(inside(parts.get("mdia")!));
    const mdhd = mdia.get("mdhd")!;
    const scale = afterDates(mdhd);
    const length = t.last - t.first + t.lastDuration;
    const toMovie = (n: number) => Math.round((n * movieScale) / scale);
    const [wait, play] = [toMovie(t.first), toMovie(length)];
    const minf = [...inside(mdia.get("minf")!)].map(([type, b]) =>
      type === "stbl" ? tables(t, new Map(inside(b)).get("stsd")!) : b,
    );
    return {
      duration: wait + play,
      trak: box(
        "trak",
        withDuration(tkhd, 8, wait + play),
        // Trilha que começou depois da outra: espera antes de tocar, para voz e imagem baterem.
        ...(wait > 0 ? [box("edts", box("elst", u32(0, 2, wait, 0xffffffff, 0x10000, play, 0, 0x10000)))] : []),
        box("mdia", withDuration(mdhd, 4, length), mdia.get("hdlr")!, box("minf", ...minf)),
      ),
    };
  }
}
