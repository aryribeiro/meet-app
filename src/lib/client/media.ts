// Camada MEDIA: captura, perfis de envio (escada de qualidade) e monitor com
// histerese. Limiares definidos ANTES do código (constants.ts; PROMPT.md emenda 3
// estendida para 4 degraus no conselho de 2026-09-04).
import { QualityLadder, type LimitReason, type QualitySample } from "@/lib/shared/ladder";
import { frameLines } from "@/lib/shared/video";
export type { LimitReason, QualitySample } from "@/lib/shared/ladder";
import {
  AUDIO_BITRATE_DEGRADED,
  AUDIO_BITRATE_NORMAL,
  CAMERA_WHILE_SCREEN_BITRATE,
  FHD_MIN_FPS_RATIO,
  MIN_DELTA_PACKETS,
  SCREEN_AUDIO_MAX_BITRATE,
  SCREEN_CODECS,
  SCREEN_FRAME_RATE,
  SCREEN_MAX_BITRATE,
  SCREEN_MAX_HEIGHT,
  SCREEN_MAX_WIDTH,
  STATS_INTERVAL_MS,
  TIER_FHD,
  TIER_HD,
  VIDEO_FHD_MAX_BITRATE,
  VIDEO_MAX_BITRATE,
  VIDEO_SD_MAX_BITRATE,
  type QualityTier,
} from "@/lib/shared/constants";

/** Preferência de dispositivos escolhida pelo usuário (vazio = padrão do sistema). */
export interface DevicePreference {
  micId?: string;
  camId?: string;
}

/** Celular e tablet ficam em 720p: 1080p esquenta o aparelho, gasta bateria e o plano de
 *  dados. O iPad se apresenta como Mac, mas só ele tem tela de toque. */
function isPhoneOrTablet(): boolean {
  const { userAgent, maxTouchPoints } = navigator;
  return /Android|iPhone|iPad|Mobile/i.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

/** Pedido de câmera: 1080p no computador, 720p no celular. São preferências: uma câmera
 *  mais simples entrega o que tem. Os 30 quadros por segundo evitam a webcam que só faz
 *  1080p a 5 quadros. */
export function cameraConstraints(camId?: string): MediaTrackConstraints {
  const [width, height] = isPhoneOrTablet() ? [1280, 720] : [1920, 1080];
  return {
    width: { ideal: width },
    height: { ideal: height },
    frameRate: { ideal: 30 },
    ...(camId ? { deviceId: { exact: camId } } : { facingMode: "user" }),
  };
}

const capturedLines = (track: MediaStreamTrack): number => {
  const { width = 0, height = 0 } = track.getSettings();
  return frameLines(width, height);
};

/** Este lado pode mandar 1080p agora? */
export function canSendFullHd(camera: MediaStreamTrack | undefined): boolean {
  return camera !== undefined && camera.enabled && !isPhoneOrTablet() && capturedLines(camera) >= 1080;
}

/** Captura com vídeo e processamento de voz ligado. */
export async function getLocalMedia(
  withVideo: boolean,
  pref: DevicePreference = {},
): Promise<MediaStream> {
  const video = withVideo && cameraConstraints(pref.camId);
  const audio: MediaTrackConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  };
  if (pref.micId) audio.deviceId = { exact: pref.micId };
  return navigator.mediaDevices.getUserMedia({ audio, video });
}

export interface MediaDeviceOption {
  id: string;
  label: string;
}

/**
 * Lista câmeras, microfones e saídas de som (só onde o navegador deixa escolher). Os rótulos só existem depois de uma permissão de
 * mídia concedida — por isso chamar após o primeiro getUserMedia.
 */
export async function listDevices(): Promise<{
  cams: MediaDeviceOption[];
  mics: MediaDeviceOption[];
  speakers: MediaDeviceOption[];
}> {
  const cams: MediaDeviceOption[] = [];
  const mics: MediaDeviceOption[] = [];
  const speakers: MediaDeviceOption[] = [];
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    for (const d of devices) {
      if (!d.deviceId) continue;
      if (d.kind === "videoinput") {
        cams.push({ id: d.deviceId, label: d.label || `Câmera ${cams.length + 1}` });
      } else if (d.kind === "audioinput") {
        mics.push({ id: d.deviceId, label: d.label || `Microfone ${mics.length + 1}` });
      } else if (d.kind === "audiooutput" && "setSinkId" in HTMLMediaElement.prototype) {
        speakers.push({ id: d.deviceId, label: d.label || `Saída de som ${speakers.length + 1}` });
      }
    }
  } catch {
    // enumeração bloqueada — seletor simplesmente não aparece
  }
  return { cams, mics, speakers };
}

// ——— Perfis de envio ———

export interface TierProfile {
  /** Vídeo é enviado neste degrau? (false = foto/inicial do outro lado) */
  video: boolean;
  /** Linhas enviadas (menor lado do quadro). Câmera menor que isso vai como é. */
  videoLines: number;
  videoMaxBitrate: number;
  audioMaxBitrate: number;
  /** Rótulo curto para o badge do tile. */
  label: string;
}

export const TIER_PROFILES: Record<QualityTier, TierProfile> = {
  [-1]: {
    video: true,
    videoLines: 1080,
    videoMaxBitrate: VIDEO_FHD_MAX_BITRATE,
    audioMaxBitrate: AUDIO_BITRATE_NORMAL,
    label: "Full HD",
  },
  0: {
    video: true,
    videoLines: 720,
    videoMaxBitrate: VIDEO_MAX_BITRATE,
    audioMaxBitrate: AUDIO_BITRATE_NORMAL,
    label: "HD",
  },
  1: {
    video: true,
    videoLines: 360,
    videoMaxBitrate: VIDEO_SD_MAX_BITRATE,
    audioMaxBitrate: AUDIO_BITRATE_NORMAL,
    label: "SD",
  },
  2: {
    video: false,
    videoLines: 720,
    videoMaxBitrate: VIDEO_MAX_BITRATE,
    audioMaxBitrate: AUDIO_BITRATE_NORMAL,
    label: "Só voz",
  },
  3: {
    video: false,
    videoLines: 720,
    videoMaxBitrate: VIDEO_MAX_BITRATE,
    audioMaxBitrate: AUDIO_BITRATE_DEGRADED,
    label: "Voz básica",
  },
};

export function isQualityTier(n: unknown): n is QualityTier {
  return n === -1 || n === 0 || n === 1 || n === 2 || n === 3;
}

/** Ajusta a codificação de um sender (setParameters: sem renegociar, sem tocar
 *  no preview local — só o que SAI muda). */
async function setEncoding(
  sender: RTCRtpSender,
  patch: { maxBitrate: number; scaleResolutionDownBy?: number },
): Promise<void> {
  const params = sender.getParameters();
  if (patch.scaleResolutionDownBy !== undefined) {
    // A ESCADA decide a resolução (1080p, 720p ou 360p). Sob aperto de rede o navegador
    // sacrifica quadros por segundo, não nitidez — para conversa gravada, um
    // 720p a 15 fps vale mais que um 360p borrado a 30 fps. (Firefox ignora.)
    params.degradationPreference = "maintain-resolution";
  }
  if (!params.encodings || params.encodings.length === 0) {
    params.encodings = [{}];
  }
  for (const enc of params.encodings) {
    enc.maxBitrate = patch.maxBitrate;
    if (patch.scaleResolutionDownBy !== undefined) {
      enc.scaleResolutionDownBy = patch.scaleResolutionDownBy;
    }
  }
  try {
    await sender.setParameters(params);
  } catch {
    // Alguns browsers rejeitam setParameters em estados transitórios; o próximo
    // tique do monitor tenta de novo.
  }
}

/**
 * Aplica o perfil de um degrau nos senders. `wantCam` = intenção do usuário
 * (câmera ligada); o degrau só pode DESLIGAR o vídeo, nunca ligar contra a vontade.
 * `screenTrack` (apresentação de tela) tem perfil próprio: só o teto de bitrate
 * cai com o degrau — a resolução nunca (texto a 360p é ilegível). Enquanto ela
 * existe, a câmera vai em miniatura.
 */
export async function applyTierProfile(
  pc: RTCPeerConnection,
  localStream: MediaStream,
  tier: QualityTier,
  wantCam: boolean,
  screenTrack: MediaStreamTrack | null = null,
): Promise<void> {
  const profile = TIER_PROFILES[tier];
  const camTrack = localStream.getVideoTracks()[0];
  if (camTrack) camTrack.enabled = wantCam && profile.video;
  for (const sender of pc.getSenders()) {
    const kind = sender.track?.kind;
    if (kind === "video" && screenTrack && sender.track === screenTrack) {
      await setEncoding(sender, { maxBitrate: SCREEN_MAX_BITRATE[tier], scaleResolutionDownBy: 1 });
    } else if (kind === "video") {
      await setEncoding(sender, {
        maxBitrate: screenTrack
          ? Math.min(profile.videoMaxBitrate, CAMERA_WHILE_SCREEN_BITRATE)
          : profile.videoMaxBitrate,
        scaleResolutionDownBy: Math.max(
          1,
          ((sender.track && capturedLines(sender.track)) || 720) / (screenTrack ? 360 : profile.videoLines),
        ),
      });
    } else if (kind === "audio") {
      const voice = localStream.getAudioTracks().some((t) => t === sender.track);
      await setEncoding(sender, {
        maxBitrate: voice ? profile.audioMaxBitrate : SCREEN_AUDIO_MAX_BITRATE[tier],
      });
    }
  }
}

/**
 * Abre o diálogo do navegador e captura a tela com o som dela. O som só vem se a
 * pessoa marcar a opção de compartilhar áudio; sem isso, vem só a imagem.
 *
 * Tela inteira leva o som do computador todo, inclusive a voz de quem está na
 * conversa, que voltaria como eco: só é oferecido onde o navegador sabe tirar o som
 * desta aba (restrictOwnAudio). Aba e janela não têm esse problema.
 */
export function captureScreen(max = { width: SCREEN_MAX_WIDTH, height: SCREEN_MAX_HEIGHT }): Promise<MediaStream> {
  const supported = navigator.mediaDevices.getSupportedConstraints() as Record<string, boolean>;
  const ownAudio = supported["restrictOwnAudio"] === true;
  return navigator.mediaDevices.getDisplayMedia({
    video: {
      frameRate: { ideal: SCREEN_FRAME_RATE, max: SCREEN_FRAME_RATE },
      width: { max: max.width },
      height: { max: max.height },
    },
    // Tratamento de voz estraga música e vídeo.
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      ...(ownAudio ? { restrictOwnAudio: true } : {}),
    },
    systemAudio: ownAudio ? "include" : "exclude",
    windowAudio: "window",
  } as DisplayMediaStreamOptions);
}

/** Põe os codecs melhores para tela na frente; o outro lado escolhe o primeiro que souber. */
export function preferScreenCodecs(pc: RTCPeerConnection, sender: RTCRtpSender): void {
  const transceiver = pc.getTransceivers().find((t) => t.sender === sender);
  const codecs = RTCRtpReceiver.getCapabilities?.("video")?.codecs;
  if (!transceiver?.setCodecPreferences || !codecs) return;
  const rank = (mime: string) => {
    const i = SCREEN_CODECS.indexOf(mime);
    return i < 0 ? SCREEN_CODECS.length : i;
  };
  try {
    transceiver.setCodecPreferences([...codecs].sort((a, b) => rank(a.mimeType) - rank(b.mimeType)));
  } catch {
    // navegador recusou a ordem: segue com o codec padrão dele
  }
}

// ——— Monitor (a escada pura vive em @/lib/shared/ladder) ———

/** Fotografia do envio a cada amostra — o que está acontecendo DE FATO no
 *  encoder, para o badge não mentir (a escada diz o que queremos; isto diz o que é). */
export interface SendReport {
  tier: QualityTier;
  /** Altura do quadro que o encoder está mandando agora (ex.: 720, 360); null sem vídeo. */
  sentHeight: number | null;
  sentWidth: number | null;
  fps: number | null;
  limitedBy: LimitReason;
  bweBps: number | null;
  lossRatio: number;
  rttMs: number;
  /** Amostras boas seguidas exigidas para a próxima subida (anti pisca-pisca). */
  samplesToRecover: number;
  /** A mídia está passando por um relay TURN (conta na cota do relay). */
  viaRelay: boolean;
}

function toLimitReason(v: unknown): LimitReason {
  return v === "bandwidth" || v === "cpu" || v === "none" ? v : v === undefined ? "none" : "other";
}

/**
 * Monitor: amostra getStats() a cada 2 s, alimenta a escada e avisa quando o
 * degrau muda. A métrica é o que o OUTRO lado reporta receber do que EU envio
 * (remote-inbound-rtp) + RTT e largura de banda estimada do par de candidatos +
 * a razão de limitação declarada pelo encoder: cada lado adapta o próprio envio.
 */
export class QualityMonitor {
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly ladder = new QualityLadder();
  private lastPacketsSent = 0;
  private lastPacketsLost = 0;
  /** QA: degrau travado à mão; a automação fica suspensa até soltar. */
  private frozen = false;
  private last: SendReport | null = null;
  /** Track da tela compartilhada: seus outbound-rtp não entram no relatório da câmera. */
  private screenTrackId: string | null = null;

  setScreenTrackId(id: string | null): void {
    this.screenTrackId = id;
  }

  constructor(
    private readonly pc: RTCPeerConnection,
    private readonly onTier: (tier: QualityTier) => void,
    private readonly onReport?: (report: SendReport) => void,
    /** A câmera deste lado permite 1080p agora? Conferido a cada amostra. */
    private readonly fullHd: () => boolean = () => false,
  ) {}

  get tier(): QualityTier {
    return this.ladder.tier;
  }

  get lastReport(): SendReport | null {
    return this.last;
  }

  /** true quando o vídeo foi sacrificado (degraus 2 e 3). */
  get isDegraded(): boolean {
    return !TIER_PROFILES[this.ladder.tier].video;
  }

  /** Força um degrau (QA/e2e). `null` solta a trava e a automação retoma. */
  force(tier: QualityTier | null): void {
    if (tier === null) {
      this.frozen = false;
      return;
    }
    this.frozen = true;
    this.ladder.set(tier);
    this.onTier(tier);
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.sample(), STATS_INTERVAL_MS);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async sample(): Promise<void> {
    let stats: RTCStatsReport;
    try {
      stats = await this.pc.getStats();
    } catch {
      return;
    }
    let rttMs = 0;
    let bwe: number | null = null;
    let packetsSent = 0;
    let packetsLost = 0;
    let sentHeight: number | null = null;
    let sentWidth: number | null = null;
    let fps: number | null = null;
    let cameraFps = 0;
    let limitedBy: LimitReason = "none";

    // media-source id → trackIdentifier, para separar câmera de tela no outbound-rtp;
    // candidatos por id, para saber se o par em uso é relay.
    const sourceTrack = new Map<string, string>();
    const sourceFps = new Map<string, number>();
    const candidateType = new Map<string, string>();
    stats.forEach((report) => {
      const r = report as unknown as Record<string, unknown>;
      if (r["type"] === "media-source" && typeof r["id"] === "string") {
        const t = r["trackIdentifier"];
        if (typeof t === "string") sourceTrack.set(r["id"], t);
        const f = r["framesPerSecond"];
        if (typeof f === "number") sourceFps.set(r["id"], f);
      }
      if ((r["type"] === "local-candidate" || r["type"] === "remote-candidate") && typeof r["id"] === "string") {
        const t = r["candidateType"];
        if (typeof t === "string") candidateType.set(r["id"], t);
      }
    });
    let viaRelay = false;

    stats.forEach((report) => {
      const r = report as unknown as Record<string, unknown>;
      const type = r["type"];
      if (type === "candidate-pair" && r["state"] === "succeeded") {
        const rtt = r["currentRoundTripTime"];
        if (typeof rtt === "number") rttMs = Math.max(rttMs, rtt * 1000);
        const b = r["availableOutgoingBitrate"];
        if (typeof b === "number") bwe = bwe === null ? b : Math.max(bwe, b);
        const lc = typeof r["localCandidateId"] === "string" ? candidateType.get(r["localCandidateId"]) : undefined;
        const rc = typeof r["remoteCandidateId"] === "string" ? candidateType.get(r["remoteCandidateId"]) : undefined;
        if (lc === "relay" || rc === "relay") viaRelay = true;
      }
      if (type === "outbound-rtp") {
        const sent = r["packetsSent"];
        if (typeof sent === "number") packetsSent += sent;
        const src = typeof r["mediaSourceId"] === "string" ? sourceTrack.get(r["mediaSourceId"]) : undefined;
        const isScreen = this.screenTrackId !== null && src === this.screenTrackId;
        if (r["kind"] === "video" && !isScreen) {
          const h = r["frameHeight"];
          const w = r["frameWidth"];
          const f = r["framesPerSecond"];
          if (typeof h === "number" && h > 0) sentHeight = h;
          if (typeof w === "number" && w > 0) sentWidth = w;
          if (typeof f === "number") fps = Math.round(f);
          cameraFps = sourceFps.get(String(r["mediaSourceId"])) ?? 0;
          limitedBy = toLimitReason(r["qualityLimitationReason"]);
        }
      }
      if (type === "remote-inbound-rtp") {
        const lost = r["packetsLost"];
        if (typeof lost === "number") packetsLost += lost;
      }
    });

    const deltaSent = packetsSent - this.lastPacketsSent;
    const deltaLost = packetsLost - this.lastPacketsLost;
    this.lastPacketsSent = packetsSent;
    this.lastPacketsLost = packetsLost;
    if (deltaSent < MIN_DELTA_PACKETS) return; // pouco tráfego novo: amostra é ruído

    const lossRatio = Math.max(0, deltaLost) / (deltaSent + Math.max(0, deltaLost));
    // Sem vídeo saindo (degraus 2/3, câmera desligada) o encoder não é a razão.
    const videoOut = TIER_PROFILES[this.ladder.tier].video && sentHeight !== null;
    // Nem todo navegador declara o limite do processador: quadros sumindo entre a câmera
    // e a rede, sem ela apertar, são o mesmo sinal.
    if (this.ladder.tier === TIER_FHD && fps !== null && fps < cameraFps * FHD_MIN_FPS_RATIO && limitedBy === "none") {
      limitedBy = "cpu";
    }
    const sample: QualitySample = {
      lossRatio,
      rttMs,
      bweBps: bwe ?? undefined,
      limitedBy: videoOut ? limitedBy : "none",
    };

    if (!this.frozen) {
      const next = this.ladder.setTop(this.fullHd() ? TIER_FHD : TIER_HD) ?? this.ladder.feed(sample);
      if (next !== null) this.onTier(next);
    }

    this.last = {
      tier: this.ladder.tier,
      sentHeight: videoOut ? sentHeight : null,
      sentWidth: videoOut ? sentWidth : null,
      fps: videoOut ? fps : null,
      limitedBy: videoOut ? limitedBy : "none",
      bweBps: bwe,
      lossRatio,
      rttMs,
      samplesToRecover: this.ladder.samplesToRecover,
      viaRelay,
    };
    this.onReport?.(this.last);
  }
}

/** Redimensiona a foto de perfil no cliente (nunca sobe ao servidor). */
export async function shrinkImage(file: File, maxSide: number): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D indisponível.");
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Falha ao gerar imagem."))),
      "image/jpeg",
      0.85,
    );
  });
}
