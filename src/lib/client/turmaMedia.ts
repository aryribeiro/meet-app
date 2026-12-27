// Gravação e foto da aula. Tudo é montado no computador do professor e salvo nele:
// nada disto passa por servidor nosso.
import { RemoteVideoTrack, Track, type ByteStreamReader, type LocalTrack, type Participant, type RemoteTrack, type Room } from "livekit-client";
import { MarkTiles, paintMark, type Drawn, type MarkBoard } from "@/lib/client/markBoard";
import type { FromRecordWorker, ToRecordWorker } from "@/lib/client/recordWorker";
import { recordedScale } from "@/lib/shared/marks";
import { Mp4Index } from "@/lib/shared/mp4";
import { frameLines, isPortrait } from "@/lib/shared/video";
import { FACE_MAX_CHARS, FACE_SIDE, RECORD_FACE, RECORD_GAP, RECORD_HEIGHT, RECORD_WIDTH, TURMA_PHOTO_SIDE, TURMA_PROFESSOR, jpegSize, recordLayout, shownName, wrapLines } from "@/lib/shared/turma";

/** Só os outros convidados: o que não foi marcado com @admin nem chega ao navegador do admin. */
export const guestsOf = (room: Room): string[] => [...room.remoteParticipants.values()].filter((p) => !isProfessor(p)).map((p) => p.identity);

export const isProfessor = (p: Participant) => p.identity.startsWith(TURMA_PROFESSOR);

/** O que pode ser ouvido: microfone de qualquer um; som de tela, só de professor. */
export const audible = (source: Track.Source, from: Participant) =>
  source === Track.Source.Microphone || (source === Track.Source.ScreenShareAudio && isProfessor(from));

const everyone = (room: Room): Participant[] =>
  [room.localParticipant, ...room.remoteParticipants.values()].sort((a, b) => Number(isProfessor(b)) - Number(isProfessor(a)));

const videoTrack = (p: Participant, source: Track.Source) => {
  const pub = p.getTrackPublication(source);
  return pub && !pub.isMuted ? ((pub.track as RemoteTrack | LocalTrack | undefined) ?? null) : null;
};

interface Watched {
  video: HTMLVideoElement;
  release: () => void;
}

/**
 * Imagens abertas fora da página, no tamanho pedido. Ficam vivas com a aba escondida (o
 * professor apresenta de outra janela) e com as miniaturas escondidas.
 */
class Watcher {
  private readonly open = new Map<MediaStreamTrack, Watched>();

  /** Diz quais imagens interessam agora; as outras são soltas. */
  keep(tracks: Array<{ track: RemoteTrack | LocalTrack; width: number; height: number }>): void {
    const wanted = new Set(tracks.map((t) => t.track.mediaStreamTrack));
    for (const [media, w] of this.open) {
      if (wanted.has(media)) continue;
      w.release();
      this.open.delete(media);
    }
    for (const { track, width, height } of tracks) {
      if (this.open.has(track.mediaStreamTrack)) continue;
      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.srcObject = new MediaStream([track.mediaStreamTrack]);
      void video.play().catch(() => undefined);
      const info = {
        element: video,
        width: () => width,
        height: () => height,
        visible: true,
        // Como janela flutuante: a biblioteca não pausa quando a aba some da frente.
        pictureInPicture: true,
        visibilityChangedAt: undefined,
        observe: () => undefined,
        stopObserving: () => undefined,
      };
      const remote = track instanceof RemoteVideoTrack && track.isAdaptiveStream ? track : null;
      remote?.observeElementInfo(info);
      this.open.set(track.mediaStreamTrack, {
        video,
        release: () => {
          remote?.stopObservingElementInfo(info);
          video.srcObject = null;
        },
      });
    }
  }

  get(track: RemoteTrack | LocalTrack | null): HTMLVideoElement | null {
    const video = track && this.open.get(track.mediaStreamTrack)?.video;
    return video && video.videoWidth > 0 ? video : null;
  }

  close(): void {
    this.keep([]);
  }
}

type Picture = HTMLVideoElement | HTMLImageElement | ImageBitmap;
const sizeOf = (p: Picture): [number, number] => (p instanceof HTMLVideoElement ? [p.videoWidth, p.videoHeight] : [p.width, p.height]);

/** Preenche o quadro; celular em pé (e tela) entra inteiro, sem cortar cabeça nem texto. */
function draw(ctx: CanvasRenderingContext2D, pic: Picture, x: number, y: number, w: number, h: number, fit: "auto" | "whole" | "cover" = "auto"): void {
  const [pw, ph] = sizeOf(pic);
  if (!pw || !ph) return;
  const whole = fit === "whole" || (fit === "auto" && isPortrait(pw, ph));
  let scale = whole ? Math.min(w / pw, h / ph) : Math.max(w / pw, h / ph);
  // Esticar uma tela 2% só borraria as letras: quase do tamanho, vai ponto por ponto.
  const zoom = ctx.getTransform().a;
  if (fit === "whole" && scale * zoom > 1 && scale * zoom < 1.06) scale = 1 / zoom;
  const snap = (v: number) => Math.round(v * zoom) / zoom;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.drawImage(pic, snap(x + (w - pw * scale) / 2), snap(y + (h - ph * scale) / 2), pw * scale, ph * scale);
  ctx.restore();
}

const stamp = () => {
  const d = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}h${two(d.getMinutes())}`;
};

function download(blob: Blob, name: string): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

// ---------------------------------------------------------------- gravação

const FPS = 30;
/** Folga para vídeo dentro da tela apresentada; imagem parada gasta bem menos. */
const VIDEO_BITRATE = 16_000_000;
const LARGE_BITRATE = 24_000_000;
/** Sem "salvar como" (Firefox, Safari) tudo espera na memória até o fim: arquivo menor. */
const MEMORY_BITRATE = 3_000_000;
/** De quanto em quanto tempo o que foi gravado passa a existir de verdade no disco. */
const COMMIT_MS = 5 * 60_000;
// MP4 abre em qualquer aparelho; WebM é o que o Firefox sabe gravar.
/** Acima de 1080p o H.264 pede um nível maior. */
const LARGE_FORMAT = "video/mp4;codecs=avc1.640033,mp4a.40.2";
const FORMATS = [
  "video/mp4;codecs=avc1.640028,mp4a.40.2",
  "video/mp4;codecs=avc1.4D0028,mp4a.40.2",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

interface FileHandle {
  createWritable(o?: { keepExistingData?: boolean }): Promise<{
    write(data: Blob | Uint8Array<ArrayBuffer>): Promise<void>;
    seek(at: number): Promise<void>;
    truncate(size: number): Promise<void>;
    close(): Promise<void>;
  }>;
}
type SavePicker = (o: { suggestedName: string; types: Array<{ description: string; accept: Record<string, string[]> }> }) => Promise<FileHandle>;

interface Sink {
  add(blob: Blob): void;
  finish(): Promise<void>;
}

/** Vai gravando direto no arquivo escolhido: aula longa não enche a memória. */
async function diskSink(handle: FileHandle, index: Mp4Index | null, onError: () => void): Promise<Sink> {
  let writer = await handle.createWritable();
  let size = 0;
  let committed = Date.now();
  let broken = false;
  let queue: Promise<void> = Promise.resolve();
  const step = (fn: () => Promise<void>) => {
    queue = queue.then(fn).catch(() => {
      if (!broken) onError();
      broken = true;
    });
    return queue;
  };
  const put = async (at: number, data: Uint8Array) => {
    await writer.seek(at);
    await writer.write(data as Uint8Array<ArrayBuffer>);
  };
  /** Com o índice no fim, o arquivo tem duração e dá para avançar. */
  const close = async () => {
    const ending = index?.finish() ?? null;
    if (ending) {
      await put(size, ending.index);
      await put(ending.at, ending.header);
    }
    await writer.close();
    return ending;
  };
  return {
    add: (blob) =>
      void step(async () => {
        if (broken) return;
        await writer.write(blob);
        size += blob.size;
        index?.feed(new Uint8Array(await blob.arrayBuffer()));
        if (Date.now() - committed < COMMIT_MS) return;
        // Fecha e reabre: se o computador desligar, só se perde o que veio depois daqui.
        const ending = await close();
        writer = await handle.createWritable({ keepExistingData: true });
        // Volta ao que era antes do índice, para continuar gravando no mesmo lugar.
        if (ending) await put(ending.at, ending.original);
        await writer.truncate(size);
        await writer.seek(size);
        committed = Date.now();
      }),
    finish: () => step(async () => void (await close())),
  };
}

function memorySink(type: string, name: string, index: Mp4Index | null): Sink {
  const parts: Blob[] = [];
  return {
    add: (blob) => void parts.push(blob),
    finish: async () => {
      for (const part of parts) index?.feed(new Uint8Array(await part.arrayBuffer()));
      const ending = index?.finish();
      const whole = new Blob(parts, { type });
      if (!ending) return download(whole, name);
      const { at, header, index: end } = ending;
      download(new Blob([whole.slice(0, at), header, whole.slice(at + header.length), end] as BlobPart[], { type }), name);
    },
  };
}

export interface Recording {
  since: number;
  stop(): Promise<void>;
}

/** Só o Chrome e o Edge têm: montar o vídeo na memória, sem ida e volta pela placa de vídeo. */
interface Breakout {
  MediaStreamTrackGenerator?: new (o: { kind: "video" }) => MediaStreamTrack & { writable: WritableStream<VideoFrame> };
  MediaStreamTrackProcessor?: new (o: { track: MediaStreamTrack }) => { readable: ReadableStream<VideoFrame> };
}

export const canRecord = () => typeof MediaRecorder === "function" && typeof AudioContext === "function";

/**
 * O Firefox só grava em VP8, no processador que já envia câmera e tela: medido em 25/12/2026,
 * de 9 a 26 quadros por segundo em 1080p. Pelo VideoEncoder ficou pior (12), sem placa de vídeo.
 */
export const recordsSmoothly = () => FORMATS.some((f) => f.startsWith("video/mp4") && MediaRecorder.isTypeSupported(f));

/** Mensagem do grupo passando no rodapé do vídeo. */
export interface RecordedCaption {
  id: string;
  /** Identidade de quem escreveu: a câmera do admin vai na bolinha. */
  who: string;
  name: string;
  admin: boolean;
  text: string;
  /** Foto do convidado na hora do envio (endereço `data:`). */
  photo?: string;
}

/** Aprovado pelo dono assistindo ao vídeo; ao vivo a letra é maior (Captions, em TurmaScreen). */
const CAPTION = { text: 34, line: 44, name: 28, pad: 18, face: 76, gap: 12, margin: 24, maxWidth: 1300 } as const;
const FONT = "system-ui, sans-serif";

/**
 * Pergunta onde salvar e começa. `announce` avisa a turma antes do primeiro quadro: se o
 * aviso não sair, não grava. Devolve null se o professor desistiu de escolher o arquivo.
 */
export async function startRecording(
  room: Room,
  announce: () => Promise<void>,
  onError: () => void,
  captions: () => RecordedCaption[],
  /** Foto escolhida ao entrar: fica no lugar da câmera desligada. */
  photoUrl: (identity: string) => string | undefined,
  /** Marcações na tela, de todos os admins. */
  board: MarkBoard,
  /** Linhas do vídeo: 1440 num monitor maior que 1080p, para o arquivo ficar nítido como a tela. */
  lines: number,
): Promise<Recording | null> {
  const pick = (window as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  const { MediaStreamTrackGenerator: Generator, MediaStreamTrackProcessor: Processor } = window as unknown as Breakout;
  const large = Boolean(pick && Generator && Processor) && lines > RECORD_HEIGHT && MediaRecorder.isTypeSupported(LARGE_FORMAT);
  const mime = large ? LARGE_FORMAT : FORMATS.find((f) => MediaRecorder.isTypeSupported(f));
  if (!mime) throw new Error("Este navegador não grava vídeo.");
  const type = mime.split(";")[0]!;
  const ext = type === "video/mp4" ? ".mp4" : ".webm";
  const name = `reuniao-${stamp()}${ext}`;
  const index = type === "video/mp4" ? new Mp4Index() : null;
  let sink: Sink;
  if (pick) {
    let handle: FileHandle;
    try {
      handle = await pick.call(window, { suggestedName: name, types: [{ description: "Vídeo da reunião", accept: { [type]: [ext] } }] });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return null;
      throw err;
    }
    sink = await diskSink(handle, index, onError);
  } else {
    sink = memorySink(type, name, index);
  }
  await announce();

  const canvas = document.createElement("canvas");
  // Tudo é desenhado em medidas de 1080p; no vídeo maior, só a escala muda.
  const zoom = large ? lines / RECORD_HEIGHT : 1;
  canvas.width = RECORD_WIDTH * zoom;
  canvas.height = RECORD_HEIGHT * zoom;
  const whole = canvas.getContext("2d", { alpha: false })!;
  whole.scale(zoom, zoom);
  whole.imageSmoothingQuality = "high";
  /** Onde se desenha agora: o quadro inteiro ou, com a tela indo direto, só o que vai por cima dela. */
  let ctx = whole;
  // A câmera deste computador entra em 1080p; a que vai para os convidados continua em 720p.
  let mine: MediaStreamTrack | null = null;
  let mineOf: MediaStreamTrack | null = null;
  const self = document.createElement("video");
  self.muted = true;
  self.playsInline = true;
  /** Desligou, religou ou trocou de câmera: a cópia vai junto, senão a luz ficaria acesa. */
  const followCamera = async () => {
    const source = videoTrack(room.localParticipant, Track.Source.Camera)?.mediaStreamTrack ?? null;
    if (source === mineOf) return;
    mineOf = source;
    mine?.stop();
    mine = source?.clone() ?? null;
    self.srcObject = mine && new MediaStream([mine]);
    if (!mine) return;
    await mine
      .applyConstraints({ width: { ideal: RECORD_WIDTH }, height: { ideal: RECORD_HEIGHT }, frameRate: { ideal: FPS } })
      .catch(() => undefined);
    await self.play().catch(() => undefined);
  };
  await followCamera();
  const watcher = new Watcher();
  let direct = false;
  const audio = new AudioContext({ sampleRate: 48_000 });
  await audio.resume();
  const mix = audio.createMediaStreamDestination();
  // Várias vozes somadas passariam do máximo e chiariam: aqui o pico é segurado.
  const limiter = new DynamicsCompressorNode(audio, { threshold: -3, knee: 0, ratio: 20, attack: 0.003, release: 0.1 });
  limiter.connect(mix);
  const voices = new Map<MediaStreamTrack, MediaStreamAudioSourceNode>();

  // Entra e sai gente, liga e desliga tela: a gravação acompanha.
  const sync = () => {
    void followCamera();
    const people = everyone(room);
    const admins = people.filter(isProfessor);
    const screen = admins.map((p) => videoTrack(p, Track.Source.ScreenShare)).find(Boolean);
    const cameras = admins.flatMap((p) => (p === room.localParticipant ? [] : (videoTrack(p, Track.Source.Camera) ?? [])));
    watcher.keep([
      ...cameras.map((track) => ({ track, width: 1280, height: 720 })),
      // Indo direto, a tela não precisa ser desenhada de novo aqui.
      ...(screen && !direct ? [{ track: screen, width: RECORD_WIDTH, height: RECORD_HEIGHT }] : []),
    ]);
    const heard = new Set<MediaStreamTrack>();
    for (const p of people) {
      for (const pub of p.trackPublications.values()) {
        if (pub.kind === Track.Kind.Audio && pub.track && audible(pub.source, p)) heard.add(pub.track.mediaStreamTrack);
      }
    }
    for (const [media, node] of voices) {
      if (heard.has(media)) continue;
      node.disconnect();
      voices.delete(media);
    }
    for (const media of heard) {
      if (voices.has(media)) continue;
      const node = audio.createMediaStreamSource(new MediaStream([media]));
      node.connect(limiter);
      voices.set(media, node);
    }
  };

  const wrapped = new Map<string, { lines: string[]; width: number }>();
  const photos = new Map<string, HTMLImageElement>();
  const load = (cache: Map<string, HTMLImageElement>, key: string, url: string | undefined): HTMLImageElement | null => {
    if (!url) return null;
    let img = cache.get(key);
    if (!img) {
      img = new Image();
      img.src = url;
      cache.set(key, img);
    }
    return img.complete && img.naturalWidth > 0 ? img : null;
  };
  const photoOf = (c: RecordedCaption) => load(photos, c.id, c.photo);
  const faces = new Map<string, HTMLImageElement>();
  /** Câmera desligada: a foto escolhida ao entrar ou a inicial do nome, como na tela. */
  const faceOf = (p: Participant) => {
    const url = photoUrl(p.identity);
    return load(faces, `${p.identity} ${url}`, url);
  };
  const paintFace = (p: Participant, x: number, y: number, w: number, h: number, round: boolean) => {
    const photo = faceOf(p);
    ctx.save();
    ctx.fillStyle = "#1c2430";
    ctx.fillRect(x, y, w, h);
    if (photo) {
      const d = round ? h : h * 0.64;
      const [left, top] = [x + (w - d) / 2, y + (h - d) / 2];
      ctx.beginPath();
      ctx.arc(left + d / 2, top + d / 2, d / 2, 0, Math.PI * 2);
      ctx.clip();
      draw(ctx, photo, left, top, d, d, "cover");
    } else {
      ctx.fillStyle = "#e8ecf1";
      ctx.font = `700 ${Math.round(h * 0.4)}px ${FONT}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText([...shownName(p.name ?? "", true)][0]?.toUpperCase() ?? "", x + w / 2, y + h / 2);
    }
    ctx.restore();
  };
  /** As mesmas legendas da tela, da mais nova (embaixo) para a mais antiga. */
  const paintCaptions = (list: RecordedCaption[], maxWidth: number): number => {
    for (const k of wrapped.keys()) if (!list.some((c) => k === `${c.id}@${maxWidth}`)) wrapped.delete(k);
    for (const id of photos.keys()) if (!list.some((c) => id === c.id)) photos.delete(id);
    const { pad, face, line } = CAPTION;
    let bottom = RECORD_HEIGHT - CAPTION.margin;
    ctx.save();
    ctx.textBaseline = "middle";
    for (const c of [...list].reverse()) {
      const nameFont = `600 ${CAPTION.name}px ${FONT}`;
      const textFont = `${CAPTION.text}px ${FONT}`;
      const tag = c.admin ? "Admin: " : "";
      const key = `${c.id}@${maxWidth}`;
      let fit = wrapped.get(key);
      if (!fit) {
        const room4text = maxWidth - pad * 3 - face;
        ctx.font = nameFont;
        const title = ctx.measureText(tag + c.name).width;
        ctx.font = textFont;
        const lines = wrapLines(c.text, (s) => ctx.measureText(s).width <= room4text, 3);
        fit = { lines, width: Math.min(room4text, Math.max(title, ...lines.map((l) => ctx.measureText(l).width))) };
        wrapped.set(key, fit);
      }
      const height = pad * 2 + Math.max(face, line + fit.lines.length * line);
      const [x, y] = [CAPTION.margin, bottom - height];
      ctx.fillStyle = "rgba(0,0,0,0.7)";
      ctx.beginPath();
      ctx.roundRect(x, y, fit.width + pad * 3 + face, height, 18);
      ctx.fill();

      const who = c.who === room.localParticipant.identity ? room.localParticipant : room.remoteParticipants.get(c.who);
      const track = who && c.admin ? videoTrack(who, Track.Source.Camera) : null;
      const live = !c.admin ? null : who === room.localParticipant ? (track && self.videoWidth > 0 ? self : null) : watcher.get(track);
      const pic = live ?? photoOf(c);
      ctx.save();
      ctx.beginPath();
      ctx.arc(x + pad + face / 2, y + pad + face / 2, face / 2, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = "#1c2430";
      ctx.fillRect(x + pad, y + pad, face, face);
      if (pic) {
        draw(ctx, pic, x + pad, y + pad, face, face, "cover");
      } else {
        ctx.fillStyle = "#ffffff";
        ctx.font = `600 36px ${FONT}`;
        ctx.textAlign = "center";
        ctx.fillText([...c.name][0]?.toUpperCase() ?? "", x + pad + face / 2, y + pad + face / 2);
      }
      ctx.restore();

      const left = x + pad * 2 + face;
      ctx.font = nameFont;
      ctx.fillStyle = "#7dd3fc";
      ctx.fillText(tag, left, y + pad + line / 2);
      const after = ctx.measureText(tag).width;
      ctx.fillStyle = "#ffffff";
      // Nome comprido encolhe para caber, em vez de sair da caixa.
      ctx.fillText(c.name, left + after, y + pad + line / 2, Math.max(1, fit.width - after));
      ctx.font = textFont;
      fit.lines.forEach((l, i) => ctx.fillText(l, left, y + pad + line * (i + 1.5)));
      bottom = y - CAPTION.gap;
    }
    ctx.restore();
    return bottom;
  };

  const cast = () => {
    // Quem apresenta primeiro, depois este admin: a ponta do canto é de quem apresenta.
    const presents = (p: Participant) => Number(Boolean(videoTrack(p, Track.Source.ScreenShare)));
    const admins = everyone(room).filter(isProfessor).sort((a, b) => presents(b) - presents(a));
    return { admins, shared: admins.map((p) => videoTrack(p, Track.Source.ScreenShare)).find(Boolean) ?? null };
  };
  /** `still`: só o aro com a foto ou a inicial; a câmera entra por cima, fora daqui. */
  const paintAdmins = ({ admins, shared }: ReturnType<typeof cast>, still = false) => {
    const show = (p: Participant, s: { x: number; y: number; width: number; height: number }, round: boolean) => {
      const track = videoTrack(p, Track.Source.Camera);
      const live = p === room.localParticipant ? (track && self.videoWidth > 0 ? self : null) : watcher.get(track);
      if (live && !still) draw(ctx, live, s.x, s.y, s.width, s.height, round ? "cover" : "auto");
      else paintFace(p, s.x, s.y, s.width, s.height, round);
    };
    recordLayout(Boolean(shared), admins.length).forEach((s, i) => {
      if (!shared) return show(admins[i]!, s, false);
      const radius = s.width / 2;
      const circle = (r: number) => {
        ctx.beginPath();
        ctx.arc(s.x + radius, s.y + radius, r, 0, Math.PI * 2);
      };
      ctx.save();
      ctx.fillStyle = "#e8ecf1";
      circle(radius + 3);
      ctx.fill();
      circle(radius);
      ctx.clip();
      show(admins[i]!, s, true);
      ctx.restore();
    });
  };
  const me = room.localParticipant.identity;
  const markScale = (shared: RemoteTrack | LocalTrack | null) => {
    const { width, height } = shared?.mediaStreamTrack.getSettings() ?? {};
    return width && height ? recordedScale(width, height, canvas.width, canvas.height) : 1;
  };
  /** Apresentando, por cima da tela; sem apresentação, por cima da câmera de quem marcou. */
  const paintMarks = ({ admins, shared }: ReturnType<typeof cast>) => {
    const put = (list: Drawn[], x: number, y: number, scale: number) => {
      if (list.length === 0) return;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(scale, scale);
      for (const d of list) paintMark(ctx, d);
      ctx.restore();
    };
    if (shared) {
      const s = markScale(shared);
      return put(board.layers(me), (RECORD_WIDTH * (1 - s)) / 2, (RECORD_HEIGHT * (1 - s)) / 2, s);
    }
    recordLayout(false, admins.length).forEach((b, i) => put(board.layers(me, admins[i]!.identity), b.x, b.y, b.width / RECORD_WIDTH));
  };
  /** À esquerda das câmeras, sem cobri-las. */
  const captionWidth = ({ admins, shared }: ReturnType<typeof cast>) => {
    const free = (shared ? RECORD_WIDTH - admins.length * (RECORD_FACE + RECORD_GAP) : RECORD_WIDTH) - CAPTION.margin * 2;
    return Math.max(480, Math.min(CAPTION.maxWidth, free));
  };
  const paint = (list: RecordedCaption[]) => {
    const who = cast();
    ctx = whole;
    ctx.fillStyle = "#0b0f14";
    ctx.fillRect(0, 0, RECORD_WIDTH, RECORD_HEIGHT);
    const screen = watcher.get(who.shared);
    if (screen) draw(ctx, screen, 0, 0, RECORD_WIDTH, RECORD_HEIGHT, "whole");
    paintAdmins(who);
    paintMarks(who);
    paintCaptions(list, captionWidth(who));
  };

  // Relógio num Worker: o da página quase para quando o professor vai para outra janela.
  let clock: Worker;
  let ticks = 0;
  let picture: MediaStreamTrack;
  let feed: MediaStreamTrack | null = null;
  sync();
  // Sem "salvar como" o vídeo é 1080p e fica na memória: o caminho simples dá conta.
  if (pick && Generator && Processor) {
    const generator = new Generator({ kind: "video" });
    picture = generator;
    clock = new Worker(new URL("./recordWorker.ts", import.meta.url));
    const send = (m: ToRecordWorker, transfer: Transferable[] = []) => clock.postMessage(m, transfer);
    // Só desenhos parados, refeitos quando mudam: vídeo aqui seguraria a página uns 30 ms por quadro.
    const desk = Object.assign(document.createElement("canvas"), { width: canvas.width, height: canvas.height });
    const top = desk.getContext("2d", { willReadFrequently: true })!;
    top.scale(zoom, zoom);
    top.imageSmoothingQuality = "high";
    const place = (slot: "admins" | "captions", x: number, y: number, right: number, bottom: number) => {
      const even = (v: number) => Math.max(0, Math.floor((v * zoom) / 2) * 2);
      const box = { x: even(x), y: even(y), w: 0, h: 0 };
      box.w = Math.min(desk.width, even(right) + 2) - box.x;
      box.h = Math.min(desk.height, even(bottom) + 2) - box.y;
      if (box.w <= 0 || box.h <= 0) return send({ kind: "sticker", slot });
      const { data } = top.getImageData(box.x, box.y, box.w, box.h);
      send({ kind: "sticker", slot, box, data: data.buffer as ArrayBuffer }, [data.buffer]);
    };
    let [adminsKey, captionsKey, camerasKey] = ["", "", ""];
    let seen = new Set<string>();
    const marks = new MarkTiles(canvas.width, canvas.height);
    let marksKey = "";
    const decorate = () => {
      const who = cast();
      const slots = recordLayout(true, who.admins.length);
      const cameras = who.admins.flatMap((p, i) => {
        const track = videoTrack(p, Track.Source.Camera);
        const media = p === room.localParticipant ? track && mine : track?.mediaStreamTrack;
        const s = slots[i]!;
        const side = Math.round((s.width * zoom) / 2) * 2;
        return media?.readyState === "live" ? [{ id: media.id, media, x: Math.round((s.x * zoom) / 2) * 2, y: Math.round((s.y * zoom) / 2) * 2, side }] : [];
      });
      const now = JSON.stringify(cameras);
      if (now !== camerasKey) {
        camerasKey = now;
        const list = cameras.map(({ media, ...c }) => ({ ...c, ...(seen.has(c.id) ? {} : { readable: new Processor({ track: media }).readable }) }));
        seen = new Set(cameras.map((c) => c.id));
        send({ kind: "cameras", list }, list.flatMap((c) => c.readable ?? []));
      }
      ctx = top;
      const people = JSON.stringify(who.admins.map((p) => [p.identity, p.name, photoUrl(p.identity)?.length, Boolean(faceOf(p))]));
      if (people !== adminsKey) {
        adminsKey = people;
        const [left, edge] = [slots.at(-1)!.x - 6, slots[0]!.y - 6];
        ctx.clearRect(0, 0, RECORD_WIDTH, RECORD_HEIGHT);
        paintAdmins(who, true);
        place("admins", left, edge, RECORD_WIDTH, RECORD_HEIGHT);
      }
      const shrink = markScale(who.shared);
      const markKey = `${board.version} ${shrink}`;
      if (markKey !== marksKey) {
        marksKey = markKey;
        for (const t of marks.update(board.layers(me), shrink)) send({ kind: "tile", ...t }, t.data ? [t.data] : []);
      }
      const list = captions();
      const width = captionWidth(who);
      // A foto do convidado pode terminar de abrir um instante depois do texto.
      const text = JSON.stringify([width, list.map((c) => [c.id, Boolean(photoOf(c))])]);
      if (text === captionsKey) return;
      captionsKey = text;
      ctx.clearRect(0, 0, RECORD_WIDTH, RECORD_HEIGHT);
      const highest = paintCaptions(list, width);
      if (list.length) place("captions", CAPTION.margin, highest, CAPTION.margin + width, RECORD_HEIGHT - CAPTION.margin);
      else send({ kind: "sticker", slot: "captions" });
    };
    let fed: MediaStreamTrack | null = null;
    clock.onmessage = ({ data }: MessageEvent<FromRecordWorker>) => {
      const media = cast().shared?.mediaStreamTrack ?? null;
      if (media !== fed) {
        fed = media;
        feed?.stop();
        feed = media?.clone() ?? null;
        const readable = feed && new Processor({ track: feed }).readable;
        send({ kind: "screen", readable }, readable ? [readable] : []);
      }
      const changed = data.direct !== direct;
      direct = data.direct;
      if (ticks++ % FPS === 0 || changed) sync();
      if (direct) return decorate();
      paint(captions());
    };
    clock.onerror = onError;
    const painted = new Processor({ track: canvas.captureStream().getVideoTracks()[0]! }).readable;
    send({ kind: "start", painted, writable: generator.writable, width: canvas.width, height: canvas.height, fps: FPS }, [painted, generator.writable]);
  } else {
    const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${1000 / FPS})`], { type: "text/javascript" }));
    clock = new Worker(url);
    URL.revokeObjectURL(url);
    clock.onmessage = () => {
      if (ticks++ % FPS === 0) sync();
      paint(captions());
    };
    // Sem teto aqui: o relógio já dita 30 por segundo, e dois limites juntos perdem quadros.
    picture = canvas.captureStream().getVideoTracks()[0]!;
  }

  const output = new MediaStream([picture, ...mix.stream.getAudioTracks()]);
  // O MP4 só solta pedaços a cada quadro-chave: sem o intervalo, tudo ficaria na memória até o fim.
  const options: MediaRecorderOptions & { videoKeyFrameIntervalDuration: number } = {
    mimeType: mime,
    videoBitsPerSecond: large ? LARGE_BITRATE : pick ? VIDEO_BITRATE : MEMORY_BITRATE,
    audioBitsPerSecond: 192_000,
    videoKeyFrameIntervalDuration: 2000,
  };
  const recorder = new MediaRecorder(output, options);
  recorder.ondataavailable = (e) => e.data.size > 0 && sink.add(e.data);
  const ended = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });
  recorder.onerror = onError;
  recorder.start(2000);

  let stopping: Promise<void> | null = null;
  return {
    since: Date.now(),
    stop: () =>
      (stopping ??= (async () => {
        if (recorder.state !== "inactive") recorder.stop();
        await ended;
        clock.terminate();
        feed?.stop();
        watcher.close();
        self.srcObject = null;
        mine?.stop();
        for (const t of output.getTracks()) t.stop();
        void audio.close();
        await sink.finish();
      })()),
  };
}

// ---------------------------------------------------------------- foto da turma

export const PHOTO_TOPIC = "foto";
export const PHOTO_COUNTDOWN_MS = 3000;
const PHOTO_WAIT_MS = 8000;
const PHOTO_MAX_BYTES = 2_000_000;
/** Um arquivo pequeno pode abrir numa imagem gigante e travar o computador de quem tira a foto. */
const PHOTO_MAX_SIDE = 1920;

/** Fotografa a própria câmera em 720p, sem passar pela compressão do vídeo da aula. */
export async function selfPortrait(camera: MediaStreamTrack, at: number): Promise<Blob | null> {
  const copy = camera.clone();
  const video = document.createElement("video");
  try {
    await copy.applyConstraints({ width: { ideal: 1280 }, height: { ideal: 720 } }).catch(() => undefined);
    video.muted = true;
    video.playsInline = true;
    video.srcObject = new MediaStream([copy]);
    await video.play();
    // Desligou a câmera durante a contagem: a cópia apaga junto e não há foto.
    do {
      if (camera.readyState !== "live") return null;
      await new Promise((r) => setTimeout(r, Math.min(100, Math.max(0, at - Date.now()))));
    } while (Date.now() < at);
    if (camera.readyState !== "live" || !video.videoWidth) return null;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")!.drawImage(video, 0, 0);
    return await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.92));
  } finally {
    video.srcObject = null;
    copy.stop();
  }
}

/** Um quadro da câmera, agora, para ir com a mensagem ao admin. null = sem câmera: a mensagem vai sem foto. */
export async function stillFace(camera: MediaStreamTrack | undefined): Promise<string | null> {
  if (!camera?.enabled || camera.muted || camera.readyState !== "live") return null;
  const copy = camera.clone();
  const video = document.createElement("video");
  try {
    video.muted = true;
    video.playsInline = true;
    video.srcObject = new MediaStream([copy]);
    // Câmera que não responde não segura a mensagem.
    await Promise.race([video.play(), new Promise((r) => setTimeout(r, 1000))]);
    if (camera.readyState !== "live" || !video.videoWidth) return null;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = FACE_SIDE;
    const ctx = canvas.getContext("2d", { alpha: false })!;
    ctx.imageSmoothingQuality = "high";
    draw(ctx, video, 0, 0, FACE_SIDE, FACE_SIDE, "cover");
    for (const quality of [0.8, 0.6, 0.4]) {
      const photo = canvas.toDataURL("image/jpeg", quality);
      if (photo.length <= FACE_MAX_CHARS) return photo;
    }
    return null;
  } catch {
    return null;
  } finally {
    video.srcObject = null;
    copy.stop();
  }
}

export async function sendPortrait(room: Room, seal: string, photo: Blob, to: string): Promise<void> {
  await room.localParticipant.sendFile(new File([photo], seal, { type: "image/jpeg" }), {
    topic: PHOTO_TOPIC,
    destinationIdentities: [to],
  });
}

/** Lê uma foto que vem de fora; null = grande demais, ou não é JPEG. */
async function readPhoto(reader: ByteStreamReader, wanted: boolean, maxBytes: number, maxSide: number): Promise<Blob | null> {
  if (!wanted || (reader.info.size ?? Infinity) > maxBytes) {
    // Lida e jogada fora: parada, ela se acumularia na memória.
    for await (const part of reader) void part;
    return null;
  }
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of reader) {
    size += part.byteLength;
    if (size > maxBytes) return null;
    parts.push(part);
  }
  const file = new Blob(parts as BlobPart[], { type: "image/jpeg" });
  const dims = jpegSize(new Uint8Array(await file.arrayBuffer()));
  return dims && dims.width && dims.height && Math.max(dims.width, dims.height) <= maxSide ? file : null;
}

const PROFILE_TOPIC = "perfil";
const PROFILE_MAX_BYTES = 400_000;

/** A foto escolhida antes de entrar, para todos ou só para quem acabou de chegar. */
export async function sendProfile(room: Room, seal: string, photo: Blob, to?: string): Promise<void> {
  await room.localParticipant.sendFile(new File([photo], seal, { type: "image/jpeg" }), {
    topic: PROFILE_TOPIC,
    ...(to ? { destinationIdentities: [to] } : {}),
  });
}

export function receiveProfiles(room: Room, seal: () => string, on: (identity: string, photo: Blob) => void): void {
  const reading = new Set<string>();
  room.registerByteStreamHandler(PROFILE_TOPIC, (reader, { identity }) => {
    const wanted = reader.info.name === seal() && !reading.has(identity);
    if (wanted) reading.add(identity);
    void readPhoto(reader, wanted, PROFILE_MAX_BYTES, TURMA_PHOTO_SIDE)
      .then((photo) => photo && on(identity, photo))
      .catch(() => undefined)
      .finally(() => wanted && reading.delete(identity));
  });
}

export interface PhotoDesk {
  take(camera: MediaStreamTrack | undefined): Promise<{ people: number; sharp: number }>;
}

/** Lado do professor: pede, recebe uma foto de cada aluno e monta a imagem da turma. */
export function photoDesk(room: Room, seal: () => string): PhotoDesk {
  let inbox: Map<string, ImageBitmap> | null = null;
  room.registerByteStreamHandler(PHOTO_TOPIC, (reader, from) => {
    void (async () => {
      const box = inbox;
      const wanted = reader.info.name === seal() && box !== null && !box.has(from.identity);
      const file = await readPhoto(reader, wanted, PHOTO_MAX_BYTES, PHOTO_MAX_SIDE);
      if (!file || !box) return;
      const pic = await createImageBitmap(file);
      if (!box.has(from.identity)) box.set(from.identity, pic);
    })().catch(() => undefined);
  });

  return {
    async take(camera) {
      if (inbox) throw new Error("Já há uma foto em andamento.");
      const box = (inbox = new Map());
      const watcher = new Watcher();
      try {
        const people = everyone(room).filter((p) => videoTrack(p, Track.Source.Camera));
        // Quem não conseguir mandar a foto entra com a imagem da aula, na melhor definição.
        watcher.keep(people.map((p) => ({ track: videoTrack(p, Track.Source.Camera)!, width: 1280, height: 720 })));
        const at = Date.now() + PHOTO_COUNTDOWN_MS;
        await room.localParticipant.publishData(new TextEncoder().encode(JSON.stringify({ selo: seal() })), { reliable: true, topic: PHOTO_TOPIC });
        const mine = camera ? await selfPortrait(camera, at) : null;
        if (mine) box.set(room.localParticipant.identity, await createImageBitmap(mine));
        await new Promise((r) => setTimeout(r, Math.max(0, at - Date.now())));
        const missing = () => people.some((p) => !box.has(p.identity) && (p === room.localParticipant ? false : room.remoteParticipants.has(p.identity)));
        const limit = at + PHOTO_WAIT_MS;
        while (missing() && Date.now() < limit) await new Promise((r) => setTimeout(r, 200));

        const pics = people.flatMap((p) => {
          const pic: Picture | null = box.get(p.identity) ?? watcher.get(videoTrack(p, Track.Source.Camera));
          return pic ? [pic] : [];
        });
        if (pics.length === 0) throw new Error("Nenhuma câmera aberta.");
        const cols = Math.ceil(Math.sqrt(pics.length));
        const rows = Math.ceil(pics.length / cols);
        const width = Math.min(1280, Math.floor(5120 / cols / 16) * 16);
        const height = (width * 9) / 16;
        const canvas = document.createElement("canvas");
        canvas.width = cols * width;
        canvas.height = rows * height;
        const ctx = canvas.getContext("2d", { alpha: false })!;
        ctx.imageSmoothingQuality = "high";
        ctx.fillStyle = "#0b0f14";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        pics.forEach((pic, i) => {
          const row = Math.floor(i / cols);
          const inRow = row === rows - 1 ? pics.length - row * cols : cols;
          // A última fileira, se faltar gente, fica centralizada.
          const x = ((cols - inRow) * width) / 2 + (i % cols) * width;
          draw(ctx, pic, x + 4, row * height + 4, width - 8, height - 8);
        });
        const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.93));
        if (!blob) throw new Error("A imagem não pôde ser criada.");
        download(blob, `foto-do-grupo-${stamp()}.jpg`);
        return { people: pics.length, sharp: pics.filter((p) => frameLines(...sizeOf(p)) >= 720).length };
      } finally {
        inbox = null;
        watcher.close();
        for (const pic of box.values()) pic.close();
      }
    },
  };
}
