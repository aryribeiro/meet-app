"use client";

// Tela de chamada, composta por painéis independentes (contrato: palco de mídia,
// faixa de avisos e barra de controles — chat/arquivos futuros entram como novos
// painéis, não como reescrita).
//
// PALCO 50/50 (estilo estúdio): dois tiles 16:9 do MESMO tamanho, lado a lado,
// centralizados sob o cabeçalho, com largura máxima de 1280 px — nunca tela
// cheia. Motivo: vídeo esticado para a tela toda vira serrilhado/borrão em rede
// ruim e arruína gravações; em metade da largura cada stream é exibido perto do
// tamanho em que foi capturado. Em telas estreitas (celular em pé) os tiles
// empilham em coluna, um sobre o outro, mantendo o 16:9.
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { UseWebRTCCallResult } from "@/lib/client/useWebRTCCall";
import {
  TIER_PROFILES,
  listDevices,
  type MediaDeviceOption,
  type SendReport,
} from "@/lib/client/media";
import { TIER_AUDIO_HD, TIER_HD, TIER_SD, type QualityTier } from "@/lib/shared/constants";
import { frameLines, isPortrait } from "@/lib/shared/video";
import { MirrorToggle, useMirrorPreference } from "@/lib/client/mirror";
import { Avatar } from "./Avatar";
import { ChatPanel } from "./ChatPanel";
import { DevicePicker } from "./DevicePicker";

/** Desligado é o MESMO microfone, riscado. O alto-falante riscado (🔇) fica só para o
 *  som que se recebe: usar um pelo outro confundia quem estava mudo. */
function MicIcon({ off }: { off: boolean }) {
  return (
    <span aria-hidden className="relative inline-block leading-none">
      🎙️
      {off && (
        <span className="absolute left-1/2 top-1/2 h-[0.09em] w-[1.4em] -translate-x-1/2 -translate-y-1/2 -rotate-45 rounded-full bg-white shadow-[0_0_0_0.045em_rgba(0,0,0,0.8)]" />
      )}
    </span>
  );
}

function MediaTile({
  stream,
  showVideo,
  name,
  photoUrl,
  mirrored,
  muted,
  micOff,
  label,
  tile,
  dimmed = false,
  refreshKey = 0,
  tier,
  tierPrefix = "",
  report = null,
}: {
  stream: MediaStream | null;
  showVideo: boolean;
  name: string;
  photoUrl: string | null;
  mirrored: boolean;
  muted: boolean;
  micOff: boolean;
  label: string;
  /** Marcador estável p/ testes: qual tela é esta. */
  tile: "local" | "remote";
  /** Conexão instável: escurece o quadro (o último frame pode estar congelado). */
  dimmed?: boolean;
  /** Troca de dispositivo muda os tracks do MESMO MediaStream — o srcObject
   *  precisa ser reatribuído para o elemento enxergar o track novo. */
  refreshKey?: number;
  /** Degrau de qualidade que este lado está ENVIANDO (badge discreto; some se undefined). */
  tier?: QualityTier;
  tierPrefix?: string;
  /** Tile local: o que o encoder manda DE FATO (resolução, razão de limitação). */
  report?: SendReport | null;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (videoRef.current && stream) videoRef.current.srcObject = stream;
  }, [stream, refreshKey]);

  // Geometria do quadro que está no <video> (lida a cada 1 s):
  // - remoto: a resolução que está CHEGANDO, pelo MENOR lado (720×1280 de um
  //   celular em pé é 720p, não "1280p");
  // - qualquer tile: quadro em pé é mostrado inteiro (contain), não cortado.
  const [rxHeight, setRxHeight] = useState<number | null>(null);
  const [portrait, setPortrait] = useState(false);
  useEffect(() => {
    if (!showVideo) {
      setRxHeight(null);
      setPortrait(false);
      return;
    }
    const read = () => {
      const w = videoRef.current?.videoWidth ?? 0;
      const h = videoRef.current?.videoHeight ?? 0;
      const lines = frameLines(w, h);
      setRxHeight(tile === "remote" && lines > 0 ? lines : null);
      setPortrait(isPortrait(w, h));
    };
    read();
    const id = setInterval(read, 1000);
    return () => clearInterval(id);
  }, [tile, showVideo, refreshKey]);

  // Texto do badge: o que está acontecendo, não o que a escada pretende.
  let badge: string | null = null;
  let badgeTitle = "Qualidade que este lado está enviando agora";
  if (tier !== undefined) {
    const profile = TIER_PROFILES[tier];
    if (!profile.video) {
      badge = profile.label;
    } else if (tile === "local") {
      const lines = frameLines(report?.sentWidth ?? 0, report?.sentHeight ?? 0);
      badge = lines > 0 ? `${lines}p` : profile.label;
      if (report?.limitedBy === "bandwidth") {
        badge += " · rede";
        badgeTitle = "Sua internet está limitando o vídeo que você envia";
      } else if (report?.limitedBy === "cpu") {
        badge += " · aparelho";
        badgeTitle = "Seu aparelho está no limite para codificar o vídeo";
      }
    } else {
      badge = rxHeight ? `${rxHeight}p` : profile.label;
      badgeTitle = "Resolução do vídeo que está chegando agora";
    }
  }
  const badgeTone =
    tier === undefined
      ? ""
      : tier === TIER_HD && report?.limitedBy !== "bandwidth" && report?.limitedBy !== "cpu"
        ? "text-[color:var(--color-ok)]"
        : tier === TIER_SD || tier === TIER_HD
          ? "text-[color:var(--color-ink)]"
          : "text-[color:var(--color-warn)]";

  return (
    <div
      data-tile={tile}
      className="relative isolate aspect-video w-full overflow-hidden rounded-xl bg-black ring-1 ring-[color:var(--color-line)]"
    >
      {/* O elemento de vídeo fica sempre montado: é ele que TOCA O ÁUDIO.
          Quando o vídeo cai/desliga, escondemos a imagem e mostramos a foto.
          rounded-xl também no <video>: o espelho (transform) do tile local
          escapa do recorte arredondado do pai no Chrome. */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={muted}
        data-portrait={portrait ? "1" : undefined}
        className={`${mirrored ? "mirror " : ""}h-full w-full rounded-xl transition-opacity ${
          portrait ? "object-contain" : "object-cover"
        } ${showVideo ? "" : "invisible"} ${dimmed ? "opacity-40" : ""}`}
      />
      {!showVideo && (
        <div className="absolute inset-0 flex items-center justify-center bg-[color:var(--color-panel-2)]">
          <Avatar name={name} photoUrl={photoUrl} size={128} />
        </div>
      )}
      <div className="absolute bottom-2 left-2 flex items-center gap-2 rounded-lg bg-black/60 px-3 py-1 text-sm">
        <span>{label}</span>
        {micOff && (
          <span title="Microfone desligado" className="flex items-center gap-1.5 text-[color:var(--color-warn)]">
            <MicIcon off /> mudo
          </span>
        )}
      </div>
      {tier !== undefined && badge && (
        <span
          data-tier={tier}
          data-rx-height={tile === "remote" && rxHeight ? rxHeight : undefined}
          title={badgeTitle}
          className={`absolute right-2 top-2 rounded-md bg-black/60 px-2 py-0.5 text-xs font-semibold ${badgeTone}`}
        >
          {tierPrefix}
          {badge}
        </span>
      )}
    </div>
  );
}

/** Tela compartilhada (local ou remota): grande, sem espelho, sem corte (texto!). */
function ScreenTile({
  stream,
  label,
  tile,
  muted,
}: {
  stream: MediaStream;
  label: string;
  tile: "screen-local" | "screen-remote";
  muted: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream;
  }, [stream]);
  return (
    <div
      data-tile={tile}
      className="relative isolate aspect-video w-full overflow-hidden rounded-xl bg-black ring-1 ring-[color:var(--color-brand)]"
    >
      <video ref={videoRef} autoPlay playsInline muted={muted} className="h-full w-full rounded-xl object-contain" />
      <div className="absolute bottom-2 left-2 rounded-lg bg-black/60 px-3 py-1 text-sm">🖥️ {label}</div>
    </div>
  );
}

/** Texto honesto da faixa de qualidade, pelo pior degrau entre os dois lados. */
function qualityNotice(localTier: QualityTier, remoteTier: QualityTier): string | null {
  const worst = Math.max(localTier, remoteTier) as QualityTier;
  if (worst === TIER_HD) return null;
  if (worst === TIER_SD) {
    return "A internet oscilou: o vídeo está em definição menor para a conversa continuar fluida. Volta ao normal sozinho quando melhorar.";
  }
  if (worst === TIER_AUDIO_HD) {
    return "A internet oscilou: o vídeo virou foto por um instante para a voz continuar limpa. Ele volta sozinho quando a conexão melhorar.";
  }
  return "A internet está bem fraca: só a voz segue, em modo econômico, para a conversa não cair. Tudo volta sozinho quando melhorar.";
}

/** Célula do palco enquanto o outro participante ainda não chegou / não conectou. */
function WaitingTile({
  state,
  guestLink,
}: {
  state: "waiting" | "connecting";
  guestLink: string | null;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex aspect-video w-full flex-col items-center justify-center gap-4 rounded-xl border border-dashed border-[color:var(--color-line)] bg-[color:var(--color-panel)] p-6 text-center">
      <div className="h-10 w-10 animate-spin rounded-full border-4 border-[color:var(--color-line)] border-t-[color:var(--color-brand)]" />
      <p className="text-lg">
        {state === "waiting" ? "Aguardando o outro participante…" : "Conectando vocês dois…"}
      </p>
      {guestLink && state === "waiting" && (
        <div className="flex w-full max-w-md items-center gap-2">
          <input
            readOnly
            value={guestLink}
            className="min-w-0 flex-1 rounded-lg border border-[color:var(--color-line)] bg-[color:var(--color-panel-2)] px-3 py-2 text-sm text-[color:var(--color-ink-dim)]"
          />
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(guestLink).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              });
            }}
            className="rounded-lg bg-[color:var(--color-brand)] px-4 py-2 text-sm font-semibold text-white"
          >
            {copied ? "Copiado!" : "Copiar convite"}
          </button>
        </div>
      )}
    </div>
  );
}

function ControlButton({
  active,
  danger,
  onClick,
  title,
  children,
}: {
  active: boolean;
  danger?: boolean;
  onClick: () => void;
  title: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className={`flex h-14 w-14 items-center justify-center rounded-full text-2xl transition ${
        danger
          ? "bg-[color:var(--color-danger)] text-white hover:brightness-110"
          : active
            ? "bg-[color:var(--color-panel-2)] hover:bg-[color:var(--color-line)]"
            : "bg-[color:var(--color-danger)]/80 text-white hover:brightness-110"
      }`}
    >
      {children}
    </button>
  );
}

const STATE_LABEL: Record<string, { text: string; tone: string }> = {
  waiting: { text: "Aguardando", tone: "text-[color:var(--color-ink-dim)]" },
  connecting: { text: "Conectando", tone: "text-[color:var(--color-warn)]" },
  connected: { text: "Ao vivo", tone: "text-[color:var(--color-ok)]" },
  reconnecting: { text: "Instável", tone: "text-[color:var(--color-warn)]" },
};

export function CallScreen({
  call,
  localStream,
  localName,
  localPhotoUrl,
  guestLink,
}: {
  call: UseWebRTCCallResult;
  localStream: MediaStream;
  localName: string;
  localPhotoUrl: string | null;
  guestLink: string | null;
}) {
  const [sasDismissed, setSasDismissed] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  // Espelho só na PRÓPRIA prévia, desligado por padrão (o enviado nunca é espelhado).
  const [mirror, setMirror] = useMirrorPreference();
  // Chat: aberto por padrão (o espaço abaixo do palco é dele); quando escondido,
  // conta o que chegou do outro lado desde então.
  const [showChat, setShowChat] = useState(true);
  const [seenCount, setSeenCount] = useState(0);
  const peerCount = call.chat.filter((m) => m.from === "peer").length;
  const unread = showChat ? 0 : Math.max(0, peerCount - seenCount);
  useEffect(() => {
    if (showChat) setSeenCount(peerCount);
  }, [showChat, peerCount]);
  const [devices, setDevices] = useState<{ cams: MediaDeviceOption[]; mics: MediaDeviceOption[] }>(
    { cams: [], mics: [] },
  );
  const waiting = call.state === "waiting" || call.state === "connecting";

  // Painel de dispositivos: enumera ao abrir e acompanha plugar/desplugar.
  useEffect(() => {
    if (!showSettings) return;
    let live = true;
    const refresh = () => {
      void listDevices().then((d) => {
        if (live) setDevices(d);
      });
    };
    refresh();
    navigator.mediaDevices.addEventListener("devicechange", refresh);
    return () => {
      live = false;
      navigator.mediaDevices.removeEventListener("devicechange", refresh);
    };
  }, [showSettings]);

  const currentMicId = localStream.getAudioTracks()[0]?.getSettings().deviceId ?? "";
  const currentCamId = localStream.getVideoTracks()[0]?.getSettings().deviceId ?? "";

  const remoteShowsVideo =
    (call.state === "connected" || call.state === "reconnecting") &&
    call.remoteStream !== null &&
    call.remoteMedia.camOn &&
    !call.remoteMedia.fallback;

  // O preview local mostra SEMPRE a captura cheia (720p): a adaptação de
  // qualidade muda só o que é ENVIADO, nunca como a pessoa se vê.
  const localShowsVideo = call.camOn && !call.localFallback;

  const stateLabel = STATE_LABEL[call.state] ?? null;
  const presenting = !waiting && (call.localScreenStream !== null || call.remoteScreenStream !== null);
  const sharing = call.localScreenStream !== null;

  // MODO TELA CHEIA ("cinema"): só o palco, cobrindo a janela inteira, em fundo
  // preto — chat, arquivos, cabeçalho e barra somem. É um modo do PRÓPRIO app
  // (funciona em PC, Android e iPhone, que não permite tela cheia nativa numa
  // área com dois vídeos); por cima dele o app pede a tela cheia do navegador
  // onde ela existe, para esconder a barra de endereço. Sai por ESC, pelo X ou
  // pelo próprio navegador. Controles mínimos sobrepostos somem sozinhos.
  const [cinema, setCinema] = useState(false);
  const [cinemaControls, setCinemaControls] = useState(true);
  // Celular (tela estreita): em tela cheia os controles começam ESCONDIDOS e só
  // aparecem ao tocar no palco, como num player; o X fica sempre à vista porque
  // não há ESC. No PC eles aparecem ao entrar e somem após 3 s parados.
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const apply = () => setNarrow(mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);
  const cinemaRef = useRef<HTMLDivElement | null>(null);
  const cinemaHideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pokeCinemaControls = () => {
    setCinemaControls(true);
    if (cinemaHideTimer.current) clearTimeout(cinemaHideTimer.current);
    cinemaHideTimer.current = setTimeout(() => setCinemaControls(false), 3000);
  };
  const exitCinema = () => {
    setCinema(false);
    if (typeof document !== "undefined" && document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    }
  };
  useEffect(() => {
    if (!cinema) return;
    const el = cinemaRef.current;
    // Tela cheia nativa onde existir (PC/Android); se o navegador negar, o modo
    // do app já cobre a janela.
    if (el && typeof el.requestFullscreen === "function") {
      void el
        .requestFullscreen()
        .then(() => {
          // O navegador só entra em tela cheia um instante depois do pedido. Se
          // nesse meio tempo o modo já foi fechado, desfaz — senão o vídeo fica
          // cobrindo os botões.
          if (!el.hasAttribute("data-cinema") && document.fullscreenElement) {
            return document.exitFullscreen();
          }
        })
        .catch(() => undefined);
    }
    if (narrow) setCinemaControls(false);
    else pokeCinemaControls();
    // Só fecha se a tela cheia DESTA abertura chegou a entrar: o aviso atrasado
    // de saída da abertura anterior não pode fechar a nova.
    let entered = false;
    const onFsChange = () => {
      if (document.fullscreenElement) entered = true;
      else if (entered) setCinema(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") exitCinema();
    };
    document.addEventListener("fullscreenchange", onFsChange);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      window.removeEventListener("keydown", onKey);
      if (cinemaHideTimer.current) clearTimeout(cinemaHideTimer.current);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cinema]);

  return (
    <div className="flex min-h-dvh flex-col gap-3 p-3">
      {/* Cabeçalho: logo + slogan centralizados, no MESMO tamanho da home;
          o estado da conversa fica discreto no canto, sem disputar com a marca. */}
      <header className="relative mx-auto w-full max-w-[1280px] px-1 pt-4" hidden={cinema}>
        <div className="space-y-4 text-center">
          <h1 className="text-5xl font-bold tracking-tight">🎥 Meet App!</h1>
          <p className="text-sm font-semibold uppercase tracking-widest text-[color:var(--color-brand)]">
            Conversa Privada a Dois
          </p>
        </div>
        {stateLabel && (
          <span
            data-call-state={call.state}
            className={`mx-auto mt-3 block w-fit rounded-full border border-[color:var(--color-line)] bg-[color:var(--color-panel)] px-3 py-1 text-xs font-semibold sm:absolute sm:right-1 sm:top-4 sm:mt-0 ${stateLabel.tone}`}
          >
            ● {stateLabel.text}
          </span>
        )}
      </header>

      {/* Faixa de avisos: SAS + qualidade + reconexão */}
      <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-2" hidden={cinema}>
        {call.state === "connected" && call.sas && !sasDismissed && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[color:var(--color-brand)] bg-[color:var(--color-brand-soft)]/40 px-4 py-3 text-sm">
            <p>
              🔒 Código de segurança: <strong className="text-lg tracking-widest">{call.sas}</strong>
              {" — "}leiam este código em voz alta um para o outro. Se for igual nos dois lados,
              a conversa está protegida.
            </p>
            <button
              type="button"
              onClick={() => setSasDismissed(true)}
              className="rounded-lg border border-[color:var(--color-line)] px-3 py-1 transition hover:bg-[color:var(--color-panel-2)]"
            >
              Conferimos ✓
            </button>
          </div>
        )}
        {call.state === "reconnecting" && (
          <div className="rounded-xl border border-[color:var(--color-warn)] bg-yellow-950/40 px-4 py-3 text-sm text-[color:var(--color-warn)]">
            Conexão instável — tentando reconectar…
          </div>
        )}
        {call.state === "connected" && qualityNotice(call.localTier, call.remoteTier) && (
          <div
            data-quality-notice
            className="rounded-xl border border-[color:var(--color-line)] bg-[color:var(--color-panel)] px-4 py-2 text-sm text-[color:var(--color-ink-dim)]"
          >
            {qualityNotice(call.localTier, call.remoteTier)}
          </div>
        )}
      </div>

      {/* Palco (e, em apresentação, as telas) — em modo cinema este invólucro vira
          uma camada fixa cobrindo a janela; fora dele é transparente (contents). */}
      <div
        ref={cinemaRef}
        data-cinema={cinema ? "1" : undefined}
        onPointerMove={cinema ? pokeCinemaControls : undefined}
        onPointerDown={cinema ? pokeCinemaControls : undefined}
        className={
          cinema
            ? "fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black p-3 pb-20"
            : "contents"
        }
      >
      {/* Modo apresentação (estilo Meet): tela(s) grande(s) em cima, câmeras numa
          fileira menor embaixo. Parar devolve o palco 50/50 aprovado. */}
      {presenting && (
        <div
          className={`mx-auto flex w-full flex-col gap-3 ${
            cinema ? "max-w-[calc((80vh-8rem)*16/9)]" : "max-w-[1280px]"
          }`}
          data-screens
        >
          {call.remoteScreenStream && (
            <ScreenTile
              stream={call.remoteScreenStream}
              label={`Tela de ${call.remoteProfile.name}`}
              tile="screen-remote"
              muted={!call.speakerOn}
            />
          )}
          {call.localScreenStream && (
            <ScreenTile
              stream={call.localScreenStream}
              label={
                call.localScreenStream.getAudioTracks().length > 0
                  ? "Sua tela, com som"
                  : "Sua tela, sem som (para enviar o som, compartilhe de novo e marque a opção de áudio)"
              }
              tile="screen-local"
              muted
            />
          )}
        </div>
      )}

      {/* Palco 50/50: local à esquerda, remoto à direita; empilha em telas estreitas.
          Em apresentação, vira a fileira pequena de câmeras. */}
      <section
        data-stage
        data-stage-mode={presenting ? "present" : "split"}
        className={`mx-auto grid w-full grid-cols-1 gap-3 sm:grid-cols-2 ${
          presenting
            ? cinema
              ? "max-w-[min(640px,calc(20vh*32/9))]"
              : "max-w-[640px]"
            : cinema
              ? "max-w-[calc((100vh-7rem)*32/9)]"
              : "max-w-[1280px]"
        }`}
      >
        {/* Local (sempre muted: nunca ouvir a si mesmo) */}
        <MediaTile
          stream={localStream}
          showVideo={localShowsVideo}
          name={localName}
          photoUrl={localPhotoUrl}
          mirrored={mirror}
          muted
          micOff={!call.micOn}
          label={`${localName} (você)`}
          tile="local"
          refreshKey={call.streamEpoch}
          tier={call.state === "connected" ? call.localTier : undefined}
          tierPrefix="Enviando: "
          report={call.localReport}
        />

        {waiting ? (
          <WaitingTile
            state={call.state === "waiting" ? "waiting" : "connecting"}
            guestLink={guestLink}
          />
        ) : (
          <MediaTile
            stream={call.remoteStream}
            showVideo={remoteShowsVideo}
            name={call.remoteProfile.name}
            photoUrl={call.remoteProfile.photoUrl}
            mirrored={false}
            muted={!call.speakerOn}
            micOff={!call.remoteMedia.micOn}
            label={call.remoteProfile.name}
            tile="remote"
            dimmed={call.state === "reconnecting"}
            tier={call.state === "connected" ? call.remoteTier : undefined}
          />
        )}
      </section>

      {/* Sobreposições do modo cinema: X no canto + controles mínimos que somem */}
      {cinema && (
        <>
          <button
            type="button"
            onClick={exitCinema}
            aria-label="Sair da tela cheia"
            title="Sair da tela cheia (ESC)"
            className={`absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-full bg-black/60 text-xl text-white ring-1 ring-white/40 transition hover:bg-black/80 ${
              cinemaControls || narrow ? "opacity-100" : "opacity-0"
            }`}
          >
            ✕
          </button>
          <div
            data-cinema-controls
            className={`absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-full bg-black/60 px-3 py-2 ring-1 ring-white/20 transition ${
              cinemaControls ? "opacity-100" : "pointer-events-none opacity-0"
            }`}
          >
            <ControlButton
              active={call.micOn}
              onClick={call.toggleMic}
              title={call.micOn ? "Desligar meu microfone" : "Ligar meu microfone"}
            >
              <MicIcon off={!call.micOn} />
            </ControlButton>
            <ControlButton
              active={call.camOn}
              onClick={() => void call.toggleCam()}
              title={call.camOn ? "Desligar minha câmera" : "Ligar minha câmera"}
            >
              {call.camOn ? "📹" : "🚫"}
            </ControlButton>
            <ControlButton
              active
              danger
              onClick={() => void call.hangUp()}
              title="Encerrar a conversa (o link deixa de funcionar)"
            >
              📞
            </ControlButton>
          </div>
        </>
      )}
      </div>

      {/* Painel de dispositivos (⚙️) — troca a quente, sem derrubar a chamada */}
      {showSettings && !cinema && (
        <div className="mx-auto w-full max-w-sm space-y-3 rounded-xl border border-[color:var(--color-line)] bg-[color:var(--color-panel)] p-4">
          <div className="flex items-center justify-between">
            <p className="font-semibold">Dispositivos</p>
            <button
              type="button"
              onClick={() => setShowSettings(false)}
              aria-label="Fechar dispositivos"
              className="rounded-lg border border-[color:var(--color-line)] px-2 py-1 text-sm transition hover:bg-[color:var(--color-panel-2)]"
            >
              ✕
            </button>
          </div>
          <DevicePicker
            cams={devices.cams}
            mics={devices.mics}
            camId={currentCamId}
            micId={currentMicId}
            showCamera
            onCam={(id) => void call.switchCam(id)}
            onMic={(id) => void call.switchMic(id)}
          />
          <p className="text-xs text-[color:var(--color-ink-dim)]">
            A troca acontece na hora, sem interromper a conversa.
          </p>
          <MirrorToggle checked={mirror} onChange={setMirror} />
        </div>
      )}

      {/* Barra de controles (em modo cinema, só os controles sobrepostos existem) */}
      <div className="flex items-center justify-center gap-3 pb-1 pt-1" hidden={cinema}>
        {!waiting && (
          <ControlButton active onClick={() => setCinema(true)} title="Tela cheia">
            ⛶
          </ControlButton>
        )}
        <ControlButton
          active={call.micOn}
          onClick={call.toggleMic}
          title={call.micOn ? "Desligar meu microfone" : "Ligar meu microfone"}
        >
          <MicIcon off={!call.micOn} />
        </ControlButton>
        <ControlButton
          active={call.camOn}
          onClick={() => void call.toggleCam()}
          title={call.camOn ? "Desligar minha câmera" : "Ligar minha câmera"}
        >
          {call.camOn ? "📹" : "🚫"}
        </ControlButton>
        <ControlButton
          active={call.speakerOn}
          onClick={call.toggleSpeaker}
          title={call.speakerOn ? "Silenciar o som que recebo" : "Voltar a ouvir"}
        >
          {call.speakerOn ? "🔊" : "🔇"}
        </ControlButton>
        <ControlButton
          active
          onClick={() => setShowSettings((s) => !s)}
          title="Escolher câmera e microfone"
        >
          ⚙️
        </ControlButton>
        {call.screenShareSupported && (
          <ControlButton
            active={!sharing}
            onClick={() => {
              if (sharing) call.stopScreenShare();
              else void call.startScreenShare();
            }}
            title={sharing ? "Parar de apresentar" : "Apresentar minha tela"}
          >
            🖥️
          </ControlButton>
        )}
        <div className="relative">
          <ControlButton
            active
            onClick={() => setShowChat((s) => !s)}
            title={showChat ? "Esconder mensagens" : "Mostrar mensagens"}
          >
            💬
          </ControlButton>
          {unread > 0 && (
            <span
              data-chat-unread={unread}
              className="absolute -right-1 -top-1 min-w-5 rounded-full bg-[color:var(--color-danger)] px-1.5 text-center text-xs font-bold text-white"
            >
              {unread}
            </span>
          )}
        </div>
        <ControlButton
          active
          danger
          onClick={() => void call.hangUp()}
          title="Encerrar a conversa (o link deixa de funcionar)"
        >
          📞
        </ControlButton>
      </div>

      {/* Webchat — o espaço reservado abaixo do palco e dos controles (o botão de
          encerrar fica sempre à vista); altura fixa, o palco não muda de tamanho */}
      {showChat && !waiting && !cinema && (
        <ChatPanel
          messages={call.chat}
          peerName={call.remoteProfile.name}
          canSend={call.state === "connected"}
          viaRelay={call.localReport?.viaRelay ?? false}
          onSend={call.sendChat}
          onSendFile={call.sendFile}
          onClose={() => setShowChat(false)}
        />
      )}
    </div>
  );
}
