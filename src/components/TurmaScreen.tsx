"use client";

// Tela da reunião: o admin (ou a tela que ele apresenta) em destaque, os convidados em miniaturas.
// Miniatura nunca é ampliada além do que chega: é a ampliação que quadricula.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { Track } from "livekit-client";
import type { PreCallResult } from "@/components/PreCall";
import type { TurmaSession } from "@/app/sala/[id]/page";
import { MicIcon } from "@/components/MicIcon";
import { useFullScreen } from "@/lib/client/fullScreen";
import { useMirrorPreference } from "@/lib/client/mirror";
import { captionText, useTurma, type TurmaMessage, type TurmaPerson } from "@/lib/client/useTurma";
import { fetchRetry } from "@/lib/client/retry";
import { canRecord } from "@/lib/client/turmaMedia";
import { CamIcon } from "@/components/CamIcon";
import { MarkSheet, MarkerMenu, MenuIcon, useMarker } from "@/components/Marker";
import { DevicePicker } from "@/components/DevicePicker";
import { Swap } from "@/components/Swap";
import { listDevices } from "@/lib/client/media";
import { FileBody, useFileTray } from "@/components/ChatFiles";
import { CHAT_MAX_CHARS, FILE_MAX_BYTES } from "@/lib/shared/constants";
import { callsAdmin, captionsAt, handQueue, withoutCall } from "@/lib/shared/turma";
import { isPortrait, shownLines } from "@/lib/shared/video";

/** Largura do palco: o que couber na altura. Celular deitado: a altura inteira. */
const STAGE =
  "w-full max-w-[calc((100vh-19rem)*16/9)] max-sm:max-w-none deitado:max-w-[calc((100dvh-0.5rem)*16/9)]";

/** O topo acompanha as bordas do palco: `--n` palcos lado a lado mais `--mais` da coluna do chat. */
const TOP =
  "mx-auto w-full max-w-[calc((100vh-19rem)*16/9*var(--n)+var(--mais))] max-sm:max-w-none deitado:max-w-none";

/** Uma oscilação curta não troca a imagem pela foto. */
const FROZEN_MS = 3000;

function Video({
  track,
  contain = false,
  cover = false,
  mirror = false,
  onLines,
  onFrozen,
}: {
  track: Track;
  contain?: boolean;
  /** Preenche sempre, mesmo com o celular em pé (círculo). */
  cover?: boolean;
  mirror?: boolean;
  /** Definição real da imagem, a cada mudança. */
  onLines?: (lines: number) => void;
  /** A imagem parou (true) ou voltou (false). */
  onFrozen?: (frozen: boolean) => void;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  // Celular em pé aparece inteiro; preencher o quadro cortaria e ampliaria o rosto.
  const [upright, setUpright] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    track.attach(el);
    return () => void track.detach(el);
  }, [track]);
  useEffect(() => {
    if (!onFrozen) return;
    let [count, since, frozen] = [0, performance.now(), false];
    const timer = setInterval(() => {
      const now = performance.now();
      const n = ref.current?.getVideoPlaybackQuality().totalVideoFrames ?? 0;
      // Aba escondida não desenha, e zero é imagem que ainda não começou: nenhum dos dois é parada.
      if (n !== count || n === 0 || document.hidden) [count, since] = [n, now];
      if (frozen !== now - since > FROZEN_MS) onFrozen((frozen = !frozen));
    }, 500);
    return () => {
      clearInterval(timer);
      onFrozen(false);
    };
  }, [track, onFrozen]);
  return (
    <video
      ref={ref}
      onResize={(e) => {
        const { videoWidth: w, videoHeight: h } = e.currentTarget;
        setUpright(isPortrait(w, h));
        onLines?.(shownLines(w, h));
      }}
      autoPlay
      playsInline
      muted
      className={`${mirror ? "mirror " : ""}h-full w-full ${!cover && (contain || upright) ? "object-contain" : "object-cover"}`}
    />
  );
}

/** Vem da identidade dada pelo servidor, não do nome que a pessoa digitou. */
const AdminTag = () => (
  <span data-admin-tag className="font-semibold text-[color:var(--color-brand)]">
    Admin:{" "}
  </span>
);

function PersonTile({
  p,
  mirror,
  big = false,
  fill = false,
  round = false,
  turn = 0,
  actions,
  marks,
  onLines,
}: {
  p: TurmaPerson;
  mirror: boolean;
  big?: boolean;
  /** Ocupa o espaço todo, com a imagem inteira (tela cheia). */
  fill?: boolean;
  /** Círculo só com a imagem: o nome já está em outro lugar. */
  round?: boolean;
  /** Lugar na fila das mãos levantadas; 0 = fora dela. */
  turn?: number;
  actions?: ReactNode;
  /** Marcador de tela, por cima da imagem. */
  marks?: ReactNode;
  onLines?: (lines: number) => void;
}) {
  const [frozen, setFrozen] = useState(false);
  return (
    <div
      data-turma-tile={p.id}
      data-professor={p.professor ? "1" : undefined}
      className={`group relative isolate w-full overflow-hidden ring-2 ${fill ? "h-full bg-black" : `${round ? "aspect-square rounded-full" : "aspect-video rounded-lg"} bg-[color:var(--color-panel-2)]`} ${
        p.handAt ? "ring-[color:var(--color-warn)]" : p.speaking ? "ring-[color:var(--color-ok)]" : round ? "ring-white/80" : "ring-transparent"
      }`}
    >
      {p.camera ? (
        <Video track={p.camera} contain={fill} cover={round} mirror={p.me && mirror} onLines={onLines} onFrozen={setFrozen} />
      ) : (
        !p.photo && (
          <div className="flex h-full items-center justify-center text-2xl font-bold text-[color:var(--color-ink-dim)]">
            {p.name.slice(0, 1).toUpperCase()}
          </div>
        )
      )}
      {/* Por cima, sem desmontar o vídeo: fora da página, ele não teria como voltar. */}
      {p.photo && (!p.camera || frozen) && (
        <div data-turma-face className={`absolute inset-0 flex items-center justify-center ${fill ? "bg-black" : "bg-[color:var(--color-panel-2)]"} ${big || round ? "" : "pb-5"}`}>
          <img src={p.photo} alt="" className={round ? "size-full object-cover" : "aspect-square h-[64%] rounded-full object-cover"} />
        </div>
      )}
      {!round && <div
        className={`absolute inset-x-0 bottom-0 flex items-center gap-1 bg-black/60 px-2 ${big ? "py-1 text-sm" : "py-0.5 text-xs"}`}
      >
        <span className="min-w-0 truncate">
          {p.professor && <AdminTag />}
          {p.name}
        </span>
        <span className="ml-auto shrink-0" title={p.micOn ? "Microfone aberto" : "Microfone desligado"}>
          <MicIcon off={!p.micOn} />
        </span>
      </div>}
      {/* Em cima do nome: o canto de cima é dos botões do admin, e no celular não cabem os dois. */}
      {turn > 0 && (
        <span
          data-turma-turn={turn}
          className="absolute bottom-6 left-1 rounded bg-black/70 px-1.5 text-lg font-bold leading-snug text-[color:var(--color-warn)] max-sm:bottom-5 max-sm:text-xs max-sm:leading-4"
          title={`Mão levantada: número ${turn} da fila`}
        >
          ✋ {turn}
        </span>
      )}
      {/* Mesma área da imagem: em tela cheia, a janela pode não ser 16:9. */}
      {marks && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center [container-type:size]">
          <div className="pointer-events-auto relative aspect-video w-[min(100cqw,calc(100cqh*16/9))]">{marks}</div>
        </div>
      )}
      {actions}
    </div>
  );
}

function RoundButton({
  on = true,
  danger = false,
  disabled = false,
  title,
  onClick,
  children,
}: {
  on?: boolean;
  danger?: boolean;
  disabled?: boolean;
  title: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-xl transition disabled:opacity-40 deitado:h-11 deitado:min-h-8 deitado:w-11 deitado:shrink ${
        danger
          ? "bg-[color:var(--color-danger)] text-white hover:brightness-110"
          : on
            ? "bg-[color:var(--color-panel-2)] hover:bg-[color:var(--color-line)]"
            : "bg-[color:var(--color-danger)]/80 text-white hover:brightness-110"
      }`}
    >
      {children}
    </button>
  );
}

/** Botão com texto; no celular deitado, só o desenho, para caber na coluna. */
function TextButton({
  icon,
  label,
  title,
  alert = false,
  disabled = false,
  onClick,
}: {
  icon: ReactNode;
  label: ReactNode;
  title: string;
  alert?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      className={`h-12 shrink-0 rounded-full px-4 text-sm disabled:opacity-50 deitado:h-11 deitado:min-h-8 deitado:w-11 deitado:shrink deitado:px-0 deitado:text-xl ${
        alert ? "bg-[color:var(--color-danger)]/80 text-white" : "bg-[color:var(--color-panel-2)] hover:bg-[color:var(--color-line)]"
      }`}
    >
      <span className="deitado:hidden">{label}</span>
      <span className="hidden deitado:inline">{icon}</span>
    </button>
  );
}

/** Canto do palco: a definição que chega e, logo abaixo, quantos pedem a palavra. */
function StageCorner({ lines, hands }: { lines: number; hands: number }) {
  return (
    <div className="pointer-events-none absolute right-2 top-2 flex flex-col items-end gap-1.5">
      {lines > 0 && (
        <span data-turma-lines={lines} className="rounded-md bg-black/60 px-2 py-0.5 text-xs font-semibold text-[color:var(--color-ok)]">
          {lines}p
        </span>
      )}
      <span role="status">
        {hands > 0 && (
          <span
            data-turma-hands={hands}
            aria-label={hands === 1 ? "1 convidado com a mão levantada" : `${hands} convidados com a mão levantada`}
            className="block rounded-md bg-black/70 px-2 py-0.5 text-lg font-bold text-[color:var(--color-warn)]"
          >
            ✋ {hands}
          </span>
        )}
      </span>
    </div>
  );
}

/** Conta algo que muda com o relógio (contagem da foto, tempo de gravação). */
function useNow(active: boolean, everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [active, everyMs]);
  return now;
}

function PhotoCountdown({ at }: { at: number }) {
  const left = Math.ceil((at - useNow(true, 100)) / 1000);
  return (
    <div data-turma-photo role="status" className="pointer-events-none fixed inset-x-0 top-6 z-50 flex justify-center">
      <p className="rounded-2xl bg-black/80 px-6 py-3 text-2xl font-bold text-white">
        📸 {left > 0 ? `Foto do grupo em ${left}…` : "Pronto! Montando a foto…"}
      </p>
    </div>
  );
}

/** Aparece ao começar e sai sozinho; o "gravando" do topo continua. */
function Brief({ ms, children }: { ms: number; children: ReactNode }) {
  const [on, setOn] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setOn(false), ms);
    return () => clearTimeout(t);
  }, [ms]);
  return on ? children : null;
}

/** Cronômetro do admin: quanto tempo ele já falou. Só no aparelho dele; volta depois de uma queda ou de recarregar. */
function useStopwatch(roomId: string) {
  const key = `meet-cronometro-${roomId}`;
  const [since, setSince] = useState(() => Number(sessionStorage.getItem(key)) || null);
  const toggle = () => {
    const next = since === null ? Date.now() : null;
    if (next) sessionStorage.setItem(key, String(next));
    else sessionStorage.removeItem(key);
    setSince(next);
  };
  return { since, toggle };
}

function Elapsed({ since }: { since: number }) {
  const s = Math.max(0, Math.floor((useNow(true, 1000) - since) / 1000));
  const two = (n: number) => String(n).padStart(2, "0");
  return <>{s >= 3600 ? `${Math.floor(s / 3600)}:` : ""}{two(Math.floor(s / 60) % 60)}:{two(s % 60)}</>;
}

/**
 * Mensagens por cima do palco, no rodapé, sem encolher a imagem. Para quem apresenta, coluna à
 * direita: ele lê e responde falando. No celular em pé sobra altura: ficam logo abaixo do palco.
 */
function Chat({
  place,
  className,
  messages,
  focus,
  admin,
  locked,
  onSend,
  onSendFile,
  onNotice,
}: {
  place: "rodape" | "lateral";
  /** Onde o painel fica; a aparência é daqui. */
  className: string;
  messages: TurmaMessage[];
  /** Abre com o cursor no campo. */
  focus: boolean;
  /** Sou o admin: escrevo para todos. O convidado marca @admin para eu receber. */
  admin: boolean;
  /** O admin travou: dá para ler, não para escrever. */
  locked: boolean;
  onSend: (text: string) => boolean;
  onSendFile: (file: File, toAdmin: boolean) => void;
  onNotice: (text: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const field = useRef<HTMLInputElement | null>(null);
  const picker = useRef<HTMLInputElement | null>(null);
  const { waiting, take, tray } = useFileTray(field, onNotice);
  const list = useRef<HTMLUListElement | null>(null);
  const atEnd = useRef(true);
  const box = useRef<HTMLElement | null>(null);
  // No celular deitado o palco ocupa a altura toda: quem abre as mensagens é levado até elas.
  // Com chaves: o Chrome novo devolve uma promessa aqui, e o React a tomaria por função de limpeza.
  useEffect(() => {
    void box.current?.scrollIntoView({ block: "nearest" });
  }, []);
  useEffect(() => {
    if (focus) field.current?.focus();
  }, [focus]);
  useEffect(() => {
    if (list.current && atEnd.current) list.current.scrollTop = list.current.scrollHeight;
  }, [messages]);
  return (
    <section
      ref={box}
      data-turma-chat={place}
      aria-label="Mensagens da reunião"
      className={`flex flex-col overflow-hidden rounded-xl bg-black/70 text-white ring-1 ring-white/15 backdrop-blur-sm [&_[data-admin-tag]]:text-sky-300 ${className}`}
    >
      <ul
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
        className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-3 py-2 text-sm deitado:gap-1 deitado:py-1"
      >
        {messages.length === 0 && (
          <li className="m-auto text-white/70 deitado:text-xs">
            {locked
              ? "Nenhuma mensagem ainda."
              : admin
                ? "O que você escreve vai para todos. Dos convidados, chega aqui só o que vier com @admin. Nada fica guardado."
                : "Para o admin ler, toque em @admin e escreva. Sem @admin, só os outros convidados leem. Nada fica guardado."}
          </li>
        )}
        {messages.map((m) => (
          <li key={m.id} data-turma-msg className="break-words">
            {m.professor && <AdminTag />}
            <strong className={m.mine ? "text-sky-300" : ""}>{m.from}:</strong>{" "}
            {m.file ? <FileBody name={m.text} file={m.file} mine={m.mine} /> : <span className="whitespace-pre-wrap">{m.text}</span>}
            {m.guestsOnly && (
              <span data-turma-guests-only className="block text-xs text-white/70">
                Só os convidados recebem. Para o admin ler, use @admin.
              </span>
            )}
          </li>
        ))}
      </ul>
      {locked ? (
        <p role="status" data-turma-chat-locked className="border-t border-white/15 px-3 py-2 text-center text-sm text-white/80 deitado:py-1">
          🔒 O admin travou o chat.
        </p>
      ) : (
      <>
      {tray}
      <form
        className="flex gap-2 border-t border-white/15 p-2 deitado:p-1"
        onSubmit={(e) => {
          e.preventDefault();
          atEnd.current = true;
          const files = take();
          for (const file of files) onSendFile(file, callsAdmin(draft));
          // Arquivo só com a marca, sem texto: não há mensagem para mandar.
          if ((files.length > 0 && !withoutCall(draft)) || onSend(draft)) setDraft("");
        }}
      >
        <input
          ref={picker}
          type="file"
          multiple
          data-chat-file
          className="sr-only"
          aria-label="Escolher arquivos"
          onChange={(e) => {
            const chosen = Array.from(e.target.files ?? []);
            e.target.value = "";
            atEnd.current = true;
            for (const file of chosen) onSendFile(file, callsAdmin(draft));
          }}
        />
        <button
          type="button"
          onClick={() => picker.current?.click()}
          title={`Enviar arquivo ${admin ? "a todos" : "(marque @admin para ele receber)"}, até ${Math.round(FILE_MAX_BYTES / 1024 / 1024)} MB`}
          aria-label="Enviar arquivo"
          className="w-10 shrink-0 rounded-lg border border-white/20 text-lg transition hover:bg-white/10"
        >
          📎
        </button>
        {!admin && (
          <button
            type="button"
            aria-pressed={callsAdmin(draft)}
            title="Marcar o admin, para ele receber"
            onClick={() => {
              setDraft(callsAdmin(draft) ? withoutCall(draft) : `@admin ${draft}`);
              field.current?.focus();
            }}
            className={`shrink-0 rounded-lg border px-2 text-sm font-semibold transition ${
              callsAdmin(draft) ? "border-sky-300 bg-sky-300/20 text-sky-300" : "border-white/20 hover:bg-white/10"
            }`}
          >
            @admin
          </button>
        )}
        <input
          ref={field}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={CHAT_MAX_CHARS}
          aria-label="Sua mensagem"
          placeholder={admin ? "Escreva para todos" : "@admin + mensagem"}
          className="min-w-0 flex-1 rounded-lg border border-white/20 bg-black/40 px-3 py-2 text-sm outline-none placeholder:text-white/60 focus:border-[color:var(--color-brand)]"
        />
        <button
          type="submit"
          disabled={!draft.trim() && waiting === 0}
          className="rounded-lg bg-[color:var(--color-brand)] px-4 text-sm font-semibold text-white disabled:opacity-50"
        >
          Enviar
        </button>
      </form>
      </>
      )}
    </section>
  );
}

/**
 * Com as mensagens escondidas, elas passam no rodapé como legenda de filme, com o nome e a foto do
 * convidado na hora do envio (do admin, a câmera), e somem sozinhas. Clicar abre as mensagens, pronto para responder.
 */
function Captions({
  messages,
  people,
  className,
  onOpen,
}: {
  messages: TurmaMessage[];
  people: TurmaPerson[];
  className: string;
  onOpen: () => void;
}) {
  // Parado enquanto não há nada para mostrar.
  const last = messages.at(-1);
  const [quiet, setQuiet] = useState(true);
  const now = useNow(!quiet, 250);
  const list = quiet ? [] : captionsAt(messages, now, 2);
  useEffect(() => setQuiet(false), [last?.id]);
  useEffect(() => {
    if (!quiet && list.length === 0 && (!last || now > last.at + 1000)) setQuiet(true);
  }, [quiet, list.length, last, now]);
  return (
    <div role="log" aria-label="Mensagens recentes" className={`flex flex-col items-start justify-end gap-1.5 ${className}`}>
      {list.map(({ item: m, end }) => {
        const who = people.find((p) => p.id === m.who);
        const camera = m.professor && who?.camera;
        const photo = m.photo ?? (camera ? null : who?.photo);
        return (
          <button
            key={m.id}
            type="button"
            data-turma-caption
            title="Abrir as mensagens"
            onClick={onOpen}
            className="pointer-events-auto flex max-w-full items-start gap-[max(8px,2cqh)] rounded-xl bg-black/70 p-[max(6px,2cqh)] text-left text-white ring-1 ring-white/15 backdrop-blur-sm transition-opacity duration-300 motion-reduce:transition-none [&_[data-admin-tag]]:text-sky-300"
            style={{ opacity: end - now < 400 ? 0 : 1 }}
          >
            <span className="relative flex size-[max(36px,12cqh)] shrink-0 items-center justify-center overflow-hidden rounded-full bg-[color:var(--color-panel-2)] text-[max(16px,6cqh)] font-bold">
              {photo ? (
                <img src={photo} alt="" className="size-full object-cover" />
              ) : camera ? (
                <Video track={camera} />
              ) : (
                [...m.from][0]?.toUpperCase()
              )}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[max(12px,3.5cqh)] font-semibold leading-tight">
                {m.professor && <AdminTag />}
                {m.from}
              </span>
              <span className="line-clamp-3 break-words text-[max(14px,4.6cqh)] leading-tight max-sm:line-clamp-2">{captionText(m)}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Troca de câmera, microfone e saída de som sem sair da reunião. */
function Devices({ turma, stream, onClose }: { turma: ReturnType<typeof useTurma>; stream: MediaStream; onClose: () => void }) {
  const [list, setList] = useState<Awaited<ReturnType<typeof listDevices>>>({ cams: [], mics: [], speakers: [] });
  const [, refresh] = useState(0);
  useEffect(() => {
    let left = false;
    const load = () => void listDevices().then((d) => !left && setList(d));
    load();
    navigator.mediaDevices.addEventListener("devicechange", load);
    return () => {
      left = true;
      navigator.mediaDevices.removeEventListener("devicechange", load);
    };
  }, []);
  const using = (kind: string) => stream.getTracks().find((t) => t.kind === kind)?.getSettings().deviceId ?? "";
  const change = (job: Promise<unknown>) => void job.finally(() => refresh((n) => n + 1));
  const camera = using("video");
  return (
    <section aria-label="Câmera, microfone e som" className="z-40 space-y-3 overflow-y-auto rounded-xl border border-[color:var(--color-line)] bg-[color:var(--color-panel)] p-4 shadow-xl max-sm:fixed max-sm:inset-x-3 max-sm:top-2 sm:absolute sm:bottom-full sm:right-0 sm:mb-2 sm:w-96 deitado:fixed deitado:inset-y-1 deitado:left-auto deitado:right-14 deitado:mb-0 deitado:w-96">
      <div className="flex items-center justify-between">
        <p className="font-semibold">Câmera, microfone e som</p>
        <button type="button" onClick={onClose} aria-label="Fechar" className="rounded-lg border border-[color:var(--color-line)] px-2 py-1 text-sm hover:bg-[color:var(--color-panel-2)]">
          ✕
        </button>
      </div>
      <DevicePicker
        cams={list.cams}
        mics={list.mics}
        speakers={list.speakers}
        camId={camera}
        micId={using("audio")}
        speakerId={turma.speakerId || "default"}
        // Escolher uma câmera a ligaria: com ela desligada, a lista não aparece.
        showCamera={camera !== ""}
        disabled={turma.state !== "connected"}
        onCam={(id) => change(turma.swapDevice("video", id))}
        onMic={(id) => change(turma.swapDevice("audio", id))}
        onSpeaker={(id) => change(turma.chooseSpeaker(id))}
      />
    </section>
  );
}

export function TurmaScreen({
  roomId,
  hostToken,
  session,
  profile,
  encryptionKey,
  visit,
  onDrop,
  onEnd,
}: {
  roomId: string;
  hostToken: string | null;
  session: TurmaSession;
  profile: PreCallResult;
  encryptionKey: string;
  visit: number;
  onDrop: () => void;
  onEnd: (title: string, body: string) => void;
}) {
  const professor = session.role === "professor";
  const turma = useTurma({ ...session, professor, encryptionKey, stream: profile.stream, photo: profile.photo, visit, onDrop, onEnd });
  const { people, micsLocked, entryLocked, chatLocked, notice, setNotice, recordingSince } = turma;
  const [mirror] = useMirrorPreference();
  const [showClass, setShowClass] = useState(true);
  const [showChat, setShowChat] = useState(false);
  const [showDevices, setShowDevices] = useState(false);
  /** O que chegou com as mensagens abertas já foi visto: não volta como legenda. */
  const [closedAt, setClosedAt] = useState(0);
  const [replying, setReplying] = useState(false);
  const toggleChat = (reply = false) => {
    if (showChat) setClosedAt(Date.now());
    setReplying(reply);
    setShowChat(!showChat);
  };
  const [read, setRead] = useState(0);
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState(0);
  const recordingNow = people.some((p) => p.recording);
  const [copied, setCopied] = useState(false);
  const { full, controls, open: openFull, close: closeFull, wake } = useFullScreen();
  const stopwatch = useStopwatch(roomId);
  const marker = useMarker(turma.board, professor, setNotice);

  const me = people.find((p) => p.me);
  const professors = people.filter((p) => p.professor);
  // Quem levantou a mão primeiro vem primeiro; o resto fica na ordem de chegada, parado.
  const { students, hands } = useMemo(() => {
    const guests = people.filter((p) => !p.professor);
    const queue = handQueue(guests);
    return { students: [...queue, ...guests.filter((p) => !p.handAt)], hands: queue.length };
  }, [people]);
  const presenter = people.find((p) => p.screen);
  const canOpenMic = professor || Boolean(me?.micAllowed);
  const canPresent = professor && typeof navigator.mediaDevices.getDisplayMedia === "function";

  useEffect(() => {
    if (showChat) setRead(turma.messages.length);
  }, [showChat, turma.messages.length]);
  const unread = turma.messages.length - read;

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 8000);
    return () => clearTimeout(t);
  }, [notice, setNotice]);

  async function control(acao: "travar" | "liberar" | "trancar" | "destrancar" | "travar-chat" | "liberar-chat" | "remover", alvo?: string) {
    setBusy(true);
    const res = await fetchRetry(`/api/rooms/${roomId}/turma/controle`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: hostToken, acao, ...(alvo ? { alvo } : {}) }),
    }).catch(() => null);
    if (!res?.ok) setNotice("Não funcionou. Tente de novo.");
    else if (acao === "remover" && !entryLocked) setNotice("Pronto. Para a pessoa não voltar por outro navegador, tranque a entrada.");
    setBusy(false);
  }

  async function leave() {
    if (professor) {
      if (!window.confirm("Encerrar a reunião para todos?")) return;
      // Fecha o arquivo antes de a reunião acabar.
      await turma.stopRecording().catch(() => undefined);
      const res = await fetchRetry(`/api/rooms/${roomId}/end`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: hostToken }),
      }).catch(() => null);
      // 401 = a reunião já acabou: a primeira tentativa pode ter encerrado e só a resposta se perdeu.
      if (!res?.ok && res?.status !== 401) {
        setNotice("Não foi possível encerrar. Tente de novo.");
        return;
      }
    }
    for (const t of profile.stream.getTracks()) t.stop();
    onEnd(
      professor ? "Reunião encerrada" : "Você saiu da reunião",
      professor ? "Os links desta reunião deixaram de funcionar." : "Para voltar, abra o link de novo.",
    );
  }

  const studentLink = `${typeof window === "undefined" ? "" : window.location.origin}/sala/${roomId}#s=${encryptionKey}`;

  const moderation = (p: TurmaPerson) =>
    professor && (
      <div className="absolute right-1 top-1 flex flex-row-reverse gap-1">
        {/* Sempre à vista: quem faz ruído precisa ser calado num clique. */}
        <button
          type="button"
          disabled={busy}
          title={p.micAllowed ? `Mutar ${p.name}` : `Liberar o microfone de ${p.name}`}
          aria-label={p.micAllowed ? `Mutar ${p.name}` : `Liberar o microfone de ${p.name}`}
          onClick={() => void control(p.micAllowed ? "travar" : "liberar", p.id)}
          className={`rounded px-2 py-1 text-xs font-semibold text-white disabled:opacity-50 ${
            p.micAllowed ? "bg-black/70 hover:bg-black" : "bg-[color:var(--color-danger)]/80 hover:brightness-110"
          }`}
        >
          <Swap on={p.micAllowed} yes="Mutar" no="Liberar" />
        </button>
        <button
          type="button"
          disabled={busy}
          title={`Tirar ${p.name} da reunião`}
          aria-label={`Tirar ${p.name} da reunião`}
          onClick={() => window.confirm(`Tirar ${p.name} da reunião? Neste navegador, a pessoa não entra mais nesta reunião.`) && void control("remover", p.id)}
          className="rounded bg-black/70 px-2 py-1 text-xs opacity-0 transition hover:bg-black focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
        >
          ✕
        </button>
      </div>
    );

  const markButton = professor && (
    <RoundButton title={marker.open ? "Fechar o marcador e apagar tudo (Alt+M)" : "Marcar a tela (Alt+M)"} disabled={turma.state !== "connected" && !marker.open} onClick={marker.toggle}>
      <MenuIcon />
    </RoundButton>
  );
  const micButton = (
    <RoundButton
      on={Boolean(me?.micOn)}
      disabled={!canOpenMic || turma.state !== "connected"}
      title={!canOpenMic ? (micsLocked ? "O admin desligou os microfones" : "O admin desligou o seu microfone") : me?.micOn ? "Desligar meu microfone" : "Abrir meu microfone"}
      onClick={() => void turma.toggleMic()}
    >
      <MicIcon off={!me?.micOn} />
    </RoundButton>
  );
  const camButton = (
    <RoundButton on={Boolean(me?.camera)} disabled={turma.state !== "connected"} title={me?.camera ? "Desligar minha câmera" : "Ligar minha câmera"} onClick={() => void turma.toggleCam()}>
      <CamIcon off={!me?.camera} />
    </RoundButton>
  );
  // A guia silenciada pelo navegador calaria também o resto; aqui é só o som da reunião.
  const speakerButton = professor && (
    <RoundButton on={turma.speakerOn} title={turma.speakerOn ? "Silenciar o som que recebo" : "Voltar a ouvir"} onClick={turma.toggleSpeaker}>
      {turma.speakerOn ? "🔊" : "🔇"}
    </RoundButton>
  );
  const handButton = !professor && (
    <RoundButton title={me?.handAt ? "Abaixar a mão" : "Levantar a mão"} onClick={() => void turma.toggleHand()}>
      {me?.handAt ? "👇" : "✋"}
    </RoundButton>
  );
  const recordButton = canPresent && canRecord() && (
    <TextButton
      icon={recordingSince === null ? <span className="text-[color:var(--color-danger)]">●</span> : "■"}
      label={
        <Swap
          on={recordingSince !== null}
          yes="Parar"
          no={
            <>
              <span className="text-[color:var(--color-danger)]">●</span> Gravar
            </>
          }
        />
      }
      title={recordingSince === null ? "Gravar a reunião no meu computador" : "Parar de gravar"}
      alert={recordingSince !== null}
      disabled={turma.state !== "connected" || (recordingNow && recordingSince === null)}
      onClick={() => void (recordingSince === null ? turma.record() : turma.stopRecording())}
    />
  );
  const chatButton = (
    <RoundButton title={showChat ? "Esconder mensagens" : "Mostrar mensagens"} onClick={() => toggleChat()}>
      <span className="relative">
        💬
        {!showChat && unread > 0 && (
          <span className="absolute -right-3 -top-2 rounded-full bg-[color:var(--color-brand)] px-1.5 text-xs">{unread}</span>
        )}
      </span>
    </RoundButton>
  );
  // Quem apresenta lê ao lado da tela; os outros, por cima do rodapé, sem cobrir a webcam.
  const side = showChat && Boolean(me?.screen);
  const webcams = presenter?.screen ? professors.length : 0;
  // O admin vê o que chega marcado com @admin; o convidado, só o admin: conversa alheia distrai.
  const captioned = useMemo(
    () => turma.messages.filter((m) => !m.mine && m.at > closedAt && (professor || m.professor)),
    [turma.messages, closedAt, professor],
  );
  const beside = webcams > 1 ? "w-[72.5%]" : webcams === 1 ? "w-[85%]" : "w-[97.5%]";
  const chat = showChat ? (
    <div
      className={
        side
          ? `relative w-72 shrink-0 max-sm:h-64 max-sm:w-full ${full ? "self-stretch" : ""}`
          : `pointer-events-none absolute inset-0 z-10 m-auto ${full ? "h-[min(100dvh,calc(100vw*9/16))] w-[min(100vw,calc(100dvh*16/9))] portrait:h-full" : `${STAGE} max-sm:static max-sm:h-64`}`
      }
    >
      <Chat
        place={side ? "lateral" : "rodape"}
        className={
          side
            ? "absolute inset-0"
            : `pointer-events-auto absolute left-[1.25%] ${professor ? "max-h-[38%] deitado:max-h-[60%]" : "max-h-[60%]"} ${
                presenter?.screen ? "bottom-[2.2%]" : "bottom-9"
              } ${beside} ${full ? "portrait:w-[97.5%]" : "max-sm:static max-sm:h-full max-sm:max-h-none max-sm:w-full"}`
        }
        messages={turma.messages}
        focus={replying}
        admin={professor}
        locked={chatLocked && !professor}
        onSend={turma.sendMessage}
        onSendFile={turma.sendFile}
        onNotice={turma.setNotice}
      />
    </div>
  ) : (
    // `cqh` = 1% da altura do palco: as legendas crescem com ele, para o admin ler de longe.
    <div className={`pointer-events-none absolute inset-0 z-10 m-auto [container-type:size] ${full ? "h-[min(100dvh,calc(100vw*9/16))] w-[min(100vw,calc(100dvh*16/9))]" : STAGE}`}>
      <Captions
        messages={captioned}
        people={people}
        onOpen={() => toggleChat(true)}
        // Acima do nome do admin e, em tela cheia, dos botões enquanto aparecem.
        className={`absolute left-[1.25%] ${full && controls ? "bottom-28" : presenter?.screen ? "bottom-12" : "bottom-9"} ${beside}`}
      />
    </div>
  );
  const timer = professor && stopwatch.since !== null && (
    <span role="timer" aria-label="Cronômetro" className="font-bold tabular-nums text-[color:var(--color-ok)]">
      ⏱️ <Elapsed since={stopwatch.since} />
    </span>
  );
  const link = !turma.entered ? "Entrando…" : "Sua conexão caiu. Voltando para a reunião…";
  const note = "rounded-lg bg-[color:var(--color-panel)] px-4 py-1.5 text-sm deitado:py-1 deitado:text-xs";

  return (
    <main
      data-turma-state={turma.state}
      data-turma-full={full ? "1" : undefined}
      onPointerMove={wake}
      onPointerDown={wake}
      className="mx-auto flex min-h-dvh w-full max-w-[1600px] flex-col gap-3 p-3 deitado:gap-1 deitado:p-1 deitado:pr-14"
      style={{ "--n": presenter?.screen ? 1 : Math.max(1, professors.length), "--mais": `${side ? 18.75 : presenter?.screen ? 0 : 0.75 * Math.max(0, professors.length - 1)}rem` } as CSSProperties}
    >
      <header
        className={`relative flex flex-wrap items-center gap-x-4 gap-y-1 text-sm deitado:order-last ${
          professor ? "largo:grid-cols-[minmax(max-content,1fr)_minmax(0,30rem)_minmax(max-content,1fr)]" : "largo:grid-cols-[minmax(max-content,1fr)_minmax(0,44rem)_1fr]"
        } largo:grid ${TOP}`}
      >
        <div className="flex flex-wrap items-center gap-x-4">
        <h1 className="text-xl font-bold">🎥 Meet App!</h1>
        <span data-turma-count={people.length} className="text-[color:var(--color-ink-dim)]">
          {students.length} {students.length === 1 ? "convidado" : "convidados"}
          {entryLocked && " · 🔒 entrada trancada"}
          {recordingNow && recordingSince === null && (
            <span data-turma-recording>
              {" · "}
              <span className="text-[color:var(--color-danger)]">●</span> gravando
            </span>
          )}
        </span>
        </div>
        {/* Os avisos nunca empurram o vídeo: no meio do topo ou, sem espaço, por cima do palco. No celular em pé, embaixo do topo. */}
        <div
          className={
            full
              ? "pointer-events-none fixed left-2 top-2 z-50 flex max-w-[60vw] flex-col items-start gap-1 opacity-90"
              : "pointer-events-none z-20 flex flex-col items-center gap-1 max-sm:order-last max-sm:basis-full max-sm:empty:hidden medio:absolute medio:inset-x-2 medio:top-full medio:mt-5 medio:opacity-90 largo:relative largo:h-0 largo:-translate-y-4 deitado:fixed deitado:left-2 deitado:top-2 deitado:max-w-[55vw] deitado:items-start deitado:opacity-90"
          }
        >
        {turma.state !== "connected" && (
          <p className={`${note} text-[color:var(--color-warn)]`}>{link}</p>
        )}
        {timer && <p className={`${note} ${full ? "" : "hidden deitado:block"}`}>{timer}</p>}
        {recordingSince !== null ? (
          <p role="status" className={note}>
            <span className="text-[color:var(--color-danger)]">●</span> Gravando no seu computador <Elapsed since={recordingSince} />
          </p>
        ) : (
          recordingNow && (
            <Brief ms={10_000}>
              <p role="status" data-turma-recording-notice className={note}>
                <span className="text-[color:var(--color-danger)]">●</span> Esta reunião está sendo gravada pelo admin. Sua voz entra. Se você
                escrever ao @admin, entram também a mensagem, seu nome e uma foto sua tirada nessa hora.
              </p>
            </Brief>
          )
        )}
        {notice && (
          <p role="status" className={`${note} text-[color:var(--color-warn)]`}>
            {notice}
          </p>
        )}
        {!professor && me && (micsLocked || !me.micAllowed) && (
          <p role="status" data-turma-locked className={note}>
            {me.micAllowed
              ? "O admin liberou o seu microfone: pode falar."
              : `O admin desligou ${micsLocked ? "os microfones" : "o seu microfone"}. Levante a mão ✋ para falar.`}
          </p>
        )}
        </div>
        {professor && (
          <div className="ml-auto flex items-center gap-3">
          {timer}
          <button
            type="button"
            onClick={() =>
              void navigator.clipboard.writeText(studentLink).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              })
            }
            className="rounded-lg border border-[color:var(--color-line)] px-3 py-1 hover:bg-[color:var(--color-panel-2)]"
          >
            <Swap on={copied} yes="Copiado!" no="Copiar link dos convidados" />
          </button>
          </div>
        )}
      </header>

      {turma.photoAt !== null && <PhotoCountdown at={turma.photoAt} />}

      <section
        aria-label="Palco"
        className={
          full
            ? "fixed inset-0 z-40 flex items-center justify-center bg-black portrait:flex-col"
            : "relative flex justify-center gap-3 max-sm:flex-col deitado:flex-row deitado:gap-1"
        }
      >
        {presenter?.screen ? (
          <div
            data-turma-screen
            className={`relative aspect-video overflow-hidden bg-black ${full ? (side ? "w-[min(calc(100vw-18rem),calc(100dvh*16/9))]" : "w-[min(100vw,calc(100dvh*16/9))]") : `rounded-xl ring-1 ring-[color:var(--color-brand)] ${STAGE}`}`}
          >
            <Video track={presenter.screen} contain onLines={setLines} />
            <StageCorner lines={lines} hands={hands} />
            <span className={`absolute ${showChat && !side ? "top-2" : "bottom-2"} left-2 max-w-[50%] truncate rounded-lg bg-black/80 px-3 py-1 text-sm max-sm:text-xs`}>
              🖥️ <AdminTag />
              {presenter.name}
            </span>
            {/* Mesmo canto e mesma proporção da gravação (recordLayout): quem apresenta fica na ponta. */}
            <div data-turma-webcam className="absolute bottom-[2.2%] right-[1.25%] flex w-full flex-row-reverse gap-[1.25%] *:w-[11.25%]">
              {[presenter, ...professors.filter((p) => p !== presenter)].map((p) => (
                <PersonTile key={p.id} p={p} mirror={mirror} round />
              ))}
            </div>
            {me && <MarkSheet board={turma.board} me={me.id} marker={marker.open ? marker : undefined} />}
          </div>
        ) : professors.length > 0 ? (
          professors.map((p, i) => (
            <div key={p.id} className={full ? "h-full min-h-0 w-full min-w-0" : STAGE}>
              <PersonTile
                p={p}
                mirror={mirror}
                big
                marks={me && <MarkSheet board={turma.board} me={me.id} who={p.id} flip={p.me && mirror} marker={p.me && marker.open ? marker : undefined} />}
                fill={full}
                {...(i === 0 ? { onLines: setLines, actions: <StageCorner lines={p.camera ? lines : 0} hands={hands} /> } : {})}
              />
            </div>
          ))
        ) : (
          <p className="rounded-xl border border-dashed border-[color:var(--color-line)] px-10 py-16 text-[color:var(--color-ink-dim)]">
            {turma.state === "connecting" ? "Entrando na reunião…" : "Aguardando o admin…"}
          </p>
        )}
        {chat}
      </section>

      {full && (
        <div
          data-turma-full-controls
          className={`fixed ${showChat ? "top-4" : "bottom-10"} left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-full bg-black/60 px-3 py-2 ring-1 ring-white/20 transition ${
            controls && !marker.drawing ? "" : "pointer-events-none opacity-0"
          }`}
        >
          {markButton}
          {micButton}
          {camButton}
          {speakerButton}
          {handButton}
          {chatButton}
          {recordButton}
          <RoundButton title="Sair da tela cheia" onClick={closeFull}>
            ✕
          </RoundButton>
        </div>
      )}

      <div className="relative deitado:contents">
      {/* Linha sem altura, na largura do palco: o menu do marcador se encosta nela. */}
      {marker.open && (
        <div className={`max-sm:mb-3 sm:absolute sm:inset-x-0 sm:top-0 ${TOP}`}>
          <MarkerMenu marker={marker} full={full} />
        </div>
      )}
      <nav
        aria-label="Controles"
        hidden={full}
        className="flex flex-wrap items-center justify-center gap-2 [&[hidden]]:hidden deitado:fixed deitado:inset-y-1 deitado:right-1 deitado:z-30 deitado:flex-col deitado:flex-nowrap deitado:justify-center-safe deitado:gap-0.5 deitado:overflow-y-auto"
      >
        {markButton}
        {micButton}
        {camButton}
        {speakerButton}
        {handButton}
        <RoundButton title="Tela cheia" disabled={professors.length === 0} onClick={openFull}>
          ⛶
        </RoundButton>
        {canPresent && (
          <RoundButton
            title={me?.screen ? "Parar de apresentar" : "Apresentar minha tela"}
            disabled={turma.state !== "connected" || Boolean(presenter && !presenter.me)}
            onClick={() => void (me?.screen ? turma.stopScreen() : turma.startScreen())}
          >
            {me?.screen ? "⏹️" : "🖥️"}
          </RoundButton>
        )}
        {chatButton}
        <TextButton
          icon="👥"
          label={<Swap on={showClass} yes="Ocultar" no="Mostrar" />}
          title={showClass ? "Ocultar convidados" : "Mostrar convidados"}
          onClick={() => setShowClass(!showClass)}
        />
        {professor && (
          <TextButton
            icon={<MicIcon off={!micsLocked} />}
            label={<Swap on={micsLocked} yes="Liberar microfones" no="Mutar todos" />}
            title={micsLocked ? "Liberar microfones" : "Mutar todos"}
            alert={micsLocked}
            disabled={busy}
            onClick={() => void control(micsLocked ? "liberar" : "travar")}
          />
        )}
        {professor && (
          <TextButton
            icon={chatLocked ? "🔓" : "🤐"}
            label={<Swap on={chatLocked} yes="Liberar chat" no="Travar chat" />}
            title={chatLocked ? "Liberar chat" : "Travar chat"}
            alert={chatLocked}
            disabled={busy}
            onClick={() => void control(chatLocked ? "liberar-chat" : "travar-chat")}
          />
        )}
        {professor && (
          <TextButton
            icon={entryLocked ? "🔓" : "🔒"}
            label={<Swap on={entryLocked} yes="Abrir a entrada" no="Trancar a entrada" />}
            title={entryLocked ? "Abrir a entrada" : "Trancar a entrada"}
            alert={entryLocked}
            disabled={busy}
            onClick={() => void control(entryLocked ? "destrancar" : "trancar")}
          />
        )}
        {professor && (
          <RoundButton
            title="Foto do grupo"
            disabled={turma.state !== "connected" || turma.photoAt !== null}
            onClick={() => void turma.takePhoto()}
          >
            📸
          </RoundButton>
        )}
        {recordButton}
        {professor && (
          <RoundButton title={stopwatch.since === null ? "Iniciar o cronômetro" : "Parar e zerar o cronômetro"} onClick={stopwatch.toggle}>
            <span className="text-base font-bold">C</span>
          </RoundButton>
        )}
        {/* Abre para cima, por cima do vídeo: embaixo, criava barra de rolagem. */}
        <div className="relative max-sm:static deitado:contents">
          <RoundButton title="Câmera, microfone e som" onClick={() => setShowDevices(!showDevices)}>
            ⚙️
          </RoundButton>
          {showDevices && <Devices turma={turma} stream={profile.stream} onClose={() => setShowDevices(false)} />}
        </div>
        <RoundButton danger title={professor ? "Encerrar a reunião" : "Sair da reunião"} onClick={() => void leave()}>
          📞
        </RoundButton>
      </nav>
      </div>

      {showClass && (
        <section
          aria-label="Convidados"
          className="grid grid-cols-[repeat(auto-fill,minmax(min(30%,150px),1fr))] gap-2 [&>*]:max-w-[320px]"
        >
          {students.map((p, i) => (
            <PersonTile key={p.id} p={p} mirror={mirror} turn={i < hands ? i + 1 : 0} actions={moderation(p)} />
          ))}
        </section>
      )}
    </main>
  );
}
