"use client";

// Tela da aula: quem ensina (ou a tela apresentada) em destaque, a turma em miniaturas.
// Miniatura nunca é ampliada além do que chega: é a ampliação que quadricula.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Track } from "livekit-client";
import type { PreCallResult } from "@/components/PreCall";
import type { TurmaSession } from "@/app/sala/[id]/page";
import { MicIcon } from "@/components/MicIcon";
import { useMirrorPreference } from "@/lib/client/mirror";
import { useTurma, type TurmaMessage, type TurmaPerson } from "@/lib/client/useTurma";
import { canRecord } from "@/lib/client/turmaMedia";
import { CHAT_MAX_CHARS } from "@/lib/shared/constants";
import { frameLines } from "@/lib/shared/video";

function Video({
  track,
  contain = false,
  mirror = false,
  onLines,
}: {
  track: Track;
  contain?: boolean;
  mirror?: boolean;
  /** Definição real da imagem, a cada mudança. */
  onLines?: (lines: number) => void;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    track.attach(el);
    return () => void track.detach(el);
  }, [track]);
  return (
    <video
      ref={ref}
      onResize={(e) => onLines?.(frameLines(e.currentTarget.videoWidth, e.currentTarget.videoHeight))}
      autoPlay
      playsInline
      muted
      className={`${mirror ? "mirror " : ""}h-full w-full ${contain ? "object-contain" : "object-cover"}`}
    />
  );
}

/** Vem da identidade dada pelo servidor: um aluno com o nome "Professora" não ganha o selo. */
const ProfessorBadge = () => (
  <span data-professor-badge className="mr-1 rounded bg-[color:var(--color-brand)] px-1 text-[0.7rem] font-semibold text-white">
    Professor
  </span>
);

function PersonTile({
  p,
  mirror,
  big = false,
  actions,
  onLines,
}: {
  p: TurmaPerson;
  mirror: boolean;
  big?: boolean;
  actions?: ReactNode;
  onLines?: (lines: number) => void;
}) {
  return (
    <div
      data-turma-tile={p.id}
      data-professor={p.professor ? "1" : undefined}
      className={`group relative isolate aspect-video w-full overflow-hidden rounded-lg bg-[color:var(--color-panel-2)] ring-2 ${
        p.handAt ? "ring-[color:var(--color-warn)]" : p.speaking ? "ring-[color:var(--color-ok)]" : "ring-transparent"
      }`}
    >
      {p.camera ? (
        <Video track={p.camera} mirror={p.me && mirror} onLines={onLines} />
      ) : (
        <div className="flex h-full items-center justify-center text-2xl font-bold text-[color:var(--color-ink-dim)]">
          {p.name.slice(0, 1).toUpperCase()}
        </div>
      )}
      <div
        className={`absolute inset-x-0 bottom-0 flex items-center gap-1 bg-black/60 px-2 ${big ? "py-1 text-sm" : "py-0.5 text-xs"}`}
      >
        <span className="min-w-0 truncate">
          {p.professor && <ProfessorBadge />}
          {p.name}
          {p.me ? " (você)" : ""}
        </span>
        <span className="ml-auto shrink-0" title={p.micOn ? "Microfone aberto" : "Microfone desligado"}>
          <MicIcon off={!p.micOn} />
        </span>
      </div>
      {p.handAt > 0 && (
        <span className="absolute left-1 top-1 rounded bg-black/70 px-1.5 text-lg" title="Mão levantada">
          ✋
        </span>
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
      className={`flex h-12 w-12 items-center justify-center rounded-full text-xl transition disabled:opacity-40 ${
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
            aria-label={hands === 1 ? "1 aluno com a mão levantada" : `${hands} alunos com a mão levantada`}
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
        📸 {left > 0 ? `Foto da turma em ${left}…` : "Pronto! Montando a foto…"}
      </p>
    </div>
  );
}

function RecordingClock({ since }: { since: number }) {
  const s = Math.max(0, Math.floor((useNow(true, 1000) - since) / 1000));
  const two = (n: number) => String(n).padStart(2, "0");
  return <>{s >= 3600 ? `${Math.floor(s / 3600)}:` : ""}{two(Math.floor(s / 60) % 60)}:{two(s % 60)}</>;
}

function Chat({ messages, onSend }: { messages: TurmaMessage[]; onSend: (text: string) => boolean }) {
  const [draft, setDraft] = useState("");
  const list = useRef<HTMLUListElement | null>(null);
  const atEnd = useRef(true);
  useEffect(() => {
    if (list.current && atEnd.current) list.current.scrollTop = list.current.scrollHeight;
  }, [messages]);
  return (
    <section
      aria-label="Mensagens da turma"
      className="flex h-64 w-full flex-col rounded-xl border border-[color:var(--color-line)] bg-[color:var(--color-panel)]"
    >
      <ul
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
        className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-4 py-3 text-sm"
      >
        {messages.length === 0 && (
          <li className="m-auto text-[color:var(--color-ink-dim)]">Todos da aula leem as mensagens. Nada fica guardado.</li>
        )}
        {messages.map((m) => (
          <li key={m.id} data-turma-msg className="break-words">
            {m.professor && <ProfessorBadge />}
            <strong className={m.mine ? "text-[color:var(--color-brand)]" : ""}>{m.from}:</strong>{" "}
            <span className="whitespace-pre-wrap">{m.text}</span>
          </li>
        ))}
      </ul>
      <form
        className="flex gap-2 border-t border-[color:var(--color-line)] p-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (onSend(draft)) setDraft("");
        }}
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={CHAT_MAX_CHARS}
          aria-label="Mensagem para a turma"
          placeholder="Escreva para a turma"
          className="min-w-0 flex-1 rounded-lg border border-[color:var(--color-line)] bg-[color:var(--color-panel-2)] px-3 py-2 text-sm outline-none focus:border-[color:var(--color-brand)]"
        />
        <button
          type="submit"
          disabled={!draft.trim()}
          className="rounded-lg bg-[color:var(--color-brand)] px-4 text-sm font-semibold text-white disabled:opacity-50"
        >
          Enviar
        </button>
      </form>
    </section>
  );
}

export function TurmaScreen({
  roomId,
  hostToken,
  session,
  profile,
  encryptionKey,
  onEnd,
}: {
  roomId: string;
  hostToken: string | null;
  session: TurmaSession;
  profile: PreCallResult;
  encryptionKey: string;
  onEnd: (title: string, body: string) => void;
}) {
  const professor = session.role === "professor";
  const turma = useTurma({ ...session, professor, encryptionKey, stream: profile.stream, onEnd });
  const { people, micsLocked, entryLocked, notice, setNotice, recordingSince } = turma;
  const [mirror] = useMirrorPreference();
  const [showClass, setShowClass] = useState(true);
  const [showChat, setShowChat] = useState(false);
  const [read, setRead] = useState(0);
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState(0);
  const recordingNow = people.some((p) => p.recording);
  const [copied, setCopied] = useState(false);

  const me = people.find((p) => p.me);
  const professors = people.filter((p) => p.professor);
  // Quem levantou a mão primeiro vem primeiro; o resto fica na ordem de chegada, parado.
  const students = useMemo(
    () =>
      people
        .filter((p) => !p.professor)
        .sort((a, b) => (a.handAt || Infinity) - (b.handAt || Infinity) || 0),
    [people],
  );
  const hands = students.filter((p) => p.handAt).length;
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

  async function control(acao: "travar" | "liberar" | "trancar" | "destrancar" | "remover", alvo?: string) {
    setBusy(true);
    const res = await fetch(`/api/rooms/${roomId}/turma/controle`, {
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
      if (!window.confirm("Encerrar a aula para todos?")) return;
      // Fecha o arquivo antes de a aula acabar.
      await turma.stopRecording().catch(() => undefined);
      const res = await fetch(`/api/rooms/${roomId}/end`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: hostToken }),
      }).catch(() => null);
      if (!res?.ok) {
        setNotice("Não foi possível encerrar. Tente de novo.");
        return;
      }
    }
    for (const t of profile.stream.getTracks()) t.stop();
    onEnd(
      professor ? "Aula encerrada" : "Você saiu da aula",
      professor ? "Os links desta aula deixaram de funcionar." : "Para voltar, abra o link de novo.",
    );
  }

  const studentLink = `${typeof window === "undefined" ? "" : window.location.origin}/sala/${roomId}#s=${encryptionKey}`;

  const moderation = (p: TurmaPerson) =>
    professor && (
      <div className="absolute right-1 top-1 flex gap-1 opacity-0 transition focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
        <button
          type="button"
          disabled={busy}
          title={p.micAllowed ? `Cortar o microfone de ${p.name}` : `Deixar ${p.name} falar`}
          aria-label={p.micAllowed ? `Cortar o microfone de ${p.name}` : `Deixar ${p.name} falar`}
          onClick={() => void control(p.micAllowed ? "travar" : "liberar", p.id)}
          className="rounded bg-black/70 px-1.5 py-0.5 text-sm hover:bg-black"
        >
          <MicIcon off={p.micAllowed} />
        </button>
        <button
          type="button"
          disabled={busy}
          title={`Tirar ${p.name} da aula`}
          aria-label={`Tirar ${p.name} da aula`}
          onClick={() => window.confirm(`Tirar ${p.name} da aula? Neste navegador, a pessoa não entra mais nesta aula.`) && void control("remover", p.id)}
          className="rounded bg-black/70 px-1.5 py-0.5 text-sm hover:bg-black"
        >
          ✕
        </button>
      </div>
    );

  return (
    <main data-turma-state={turma.state} className="mx-auto flex min-h-dvh w-full max-w-[1600px] flex-col gap-3 p-3">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <h1 className="text-xl font-bold">🎓 Aula</h1>
        <span data-turma-count={people.length} className="text-[color:var(--color-ink-dim)]">
          {students.length} {students.length === 1 ? "aluno" : "alunos"}
          {entryLocked && " · 🔒 entrada trancada"}
        </span>
        {turma.state !== "connected" && (
          <span className="text-[color:var(--color-warn)]">{turma.state === "connecting" ? "Entrando…" : "Reconectando…"}</span>
        )}
        <span className="ml-auto text-[color:var(--color-ok)]" title="Voz, imagem, tela e mensagens saem cifradas do seu aparelho">
          🔒 Protegida de ponta a ponta
        </span>
        {professor && (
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
            {copied ? "Copiado!" : "Copiar link dos alunos"}
          </button>
        )}
      </header>

      {turma.photoAt !== null && <PhotoCountdown at={turma.photoAt} />}
      {recordingNow && (
        <p role="status" data-turma-recording className="rounded-lg bg-[color:var(--color-panel)] px-4 py-2 text-sm">
          <span className="text-[color:var(--color-danger)]">●</span>{" "}
          {recordingSince !== null ? (
            <>
              Gravando no seu computador <RecordingClock since={recordingSince} />
            </>
          ) : (
            "Esta aula está sendo gravada pelo professor."
          )}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-lg bg-[color:var(--color-panel)] px-4 py-2 text-sm text-[color:var(--color-warn)]">
          {notice}
        </p>
      )}
      {!professor && micsLocked && (
        <p role="status" data-turma-locked className="rounded-lg bg-[color:var(--color-panel)] px-4 py-2 text-sm">
          {me?.micAllowed
            ? "O professor liberou o seu microfone: pode falar."
            : "O professor desligou os microfones. Levante a mão ✋ para falar."}
        </p>
      )}

      <section aria-label="Palco" className="flex justify-center gap-3 max-sm:flex-col">
        {presenter?.screen ? (
          <>
            <div
              data-turma-screen
              className="relative aspect-video w-full max-w-[calc((100vh-19rem)*16/9)] overflow-hidden rounded-xl bg-black ring-1 ring-[color:var(--color-brand)] max-sm:max-w-none"
            >
              <Video track={presenter.screen} contain onLines={setLines} />
              <StageCorner lines={lines} hands={hands} />
              <span className="absolute bottom-2 left-2 rounded-lg bg-black/60 px-3 py-1 text-sm">🖥️ {presenter.name}</span>
            </div>
            <div className="flex w-56 shrink-0 flex-col gap-3 max-sm:w-full max-sm:flex-row">
              {professors.map((p) => (
                <PersonTile key={p.id} p={p} mirror={mirror} />
              ))}
            </div>
          </>
        ) : professors.length > 0 ? (
          professors.map((p, i) => (
            <div key={p.id} className="w-full max-w-[calc((100vh-19rem)*16/9)] max-sm:max-w-none">
              <PersonTile
                p={p}
                mirror={mirror}
                big
                {...(i === 0 ? { onLines: setLines, actions: <StageCorner lines={p.camera ? lines : 0} hands={hands} /> } : {})}
              />
            </div>
          ))
        ) : (
          <p className="rounded-xl border border-dashed border-[color:var(--color-line)] px-10 py-16 text-[color:var(--color-ink-dim)]">
            {turma.state === "connecting" ? "Entrando na aula…" : "Aguardando o professor…"}
          </p>
        )}
      </section>

      <nav aria-label="Controles" className="flex flex-wrap items-center justify-center gap-2">
        <RoundButton
          on={Boolean(me?.micOn)}
          disabled={!canOpenMic || turma.state !== "connected"}
          title={!canOpenMic ? "O professor desligou os microfones" : me?.micOn ? "Desligar meu microfone" : "Abrir meu microfone"}
          onClick={() => void turma.toggleMic()}
        >
          <MicIcon off={!me?.micOn} />
        </RoundButton>
        {!professor && (
          <RoundButton title={me?.handAt ? "Abaixar a mão" : "Levantar a mão"} onClick={() => void turma.toggleHand()}>
            {me?.handAt ? "👇" : "✋"}
          </RoundButton>
        )}
        {canPresent && (
          <RoundButton
            title={me?.screen ? "Parar de apresentar" : "Apresentar minha tela"}
            disabled={turma.state !== "connected" || Boolean(presenter && !presenter.me)}
            onClick={() => void (me?.screen ? turma.stopScreen() : turma.startScreen())}
          >
            {me?.screen ? "⏹️" : "🖥️"}
          </RoundButton>
        )}
        <RoundButton title={showChat ? "Esconder mensagens" : "Mostrar mensagens"} onClick={() => setShowChat(!showChat)}>
          <span className="relative">
            💬
            {!showChat && unread > 0 && (
              <span className="absolute -right-3 -top-2 rounded-full bg-[color:var(--color-brand)] px-1.5 text-xs">{unread}</span>
            )}
          </span>
        </RoundButton>
        <button
          type="button"
          onClick={() => setShowClass(!showClass)}
          className="h-12 rounded-full bg-[color:var(--color-panel-2)] px-4 text-sm hover:bg-[color:var(--color-line)]"
        >
          {showClass ? "Esconder a turma" : "Mostrar a turma"}
        </button>
        {professor && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void control(micsLocked ? "liberar" : "travar")}
            className={`h-12 rounded-full px-4 text-sm disabled:opacity-50 ${micsLocked ? "bg-[color:var(--color-danger)]/80 text-white" : "bg-[color:var(--color-panel-2)] hover:bg-[color:var(--color-line)]"}`}
          >
            {micsLocked ? "Liberar microfones" : "Mutar todos"}
          </button>
        )}
        {professor && (
          <button
            type="button"
            disabled={busy}
            title={entryLocked ? "Deixar gente nova entrar" : "Ninguém novo entra; quem já esteve na aula pode voltar"}
            onClick={() => void control(entryLocked ? "destrancar" : "trancar")}
            className={`h-12 rounded-full px-4 text-sm disabled:opacity-50 ${entryLocked ? "bg-[color:var(--color-danger)]/80 text-white" : "bg-[color:var(--color-panel-2)] hover:bg-[color:var(--color-line)]"}`}
          >
            {entryLocked ? "Abrir a entrada" : "Trancar a entrada"}
          </button>
        )}
        {professor && (
          <RoundButton
            title="Foto da turma"
            disabled={turma.state !== "connected" || turma.photoAt !== null}
            onClick={() => void turma.takePhoto()}
          >
            📸
          </RoundButton>
        )}
        {canPresent && canRecord() && (
          <button
            type="button"
            title={recordingSince === null ? "Gravar a aula no meu computador" : "Parar de gravar"}
            aria-label={recordingSince === null ? "Gravar a aula no meu computador" : "Parar de gravar"}
            disabled={turma.state !== "connected" || (recordingNow && recordingSince === null)}
            onClick={() => void (recordingSince === null ? turma.record() : turma.stopRecording())}
            className={`h-12 rounded-full px-4 text-sm disabled:opacity-50 ${recordingSince !== null ? "bg-[color:var(--color-danger)]/80 text-white" : "bg-[color:var(--color-panel-2)] hover:bg-[color:var(--color-line)]"}`}
          >
            {recordingSince === null ? (
              <>
                <span className="text-[color:var(--color-danger)]">●</span> Gravar
              </>
            ) : (
              "■ Parar gravação"
            )}
          </button>
        )}
        <RoundButton danger title={professor ? "Encerrar a aula" : "Sair da aula"} onClick={() => void leave()}>
          📞
        </RoundButton>
      </nav>

      {showChat && <Chat messages={turma.messages} onSend={turma.sendMessage} />}

      {showClass && (
        <section
          aria-label="Turma"
          className="grid grid-cols-[repeat(auto-fill,minmax(min(30%,150px),1fr))] gap-2 [&>*]:max-w-[320px]"
        >
          {students.map((p) => (
            <PersonTile key={p.id} p={p} mirror={mirror} actions={moderation(p)} />
          ))}
        </section>
      )}
    </main>
  );
}
