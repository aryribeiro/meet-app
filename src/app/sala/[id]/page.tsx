"use client";

// Página da sala: pré-chamada → chamada → encerramento. O token do anfitrião
// viaja no FRAGMENTO da URL (#k=...) — o fragmento nunca é enviado ao servidor,
// então não aparece em logs de acesso.
import { use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PreCall, type PreCallResult } from "@/components/PreCall";
import { CallScreen } from "@/components/CallScreen";
import { WaitingRoom } from "@/components/WaitingRoom";
import { useWebRTCCall } from "@/lib/client/useWebRTCCall";
import { fetchIceServers } from "@/lib/client/signaling";
import { fetchRetry, waitRetry } from "@/lib/client/retry";
import { turmaKeyFrom, type TurmaRole } from "@/lib/shared/turma";

// Só quem entra numa turma baixa a parte do servidor de mídia.
const TurmaScreen = dynamic(() => import("@/components/TurmaScreen").then((m) => m.TurmaScreen), { ssr: false });

interface RoomInfo {
  requiresPassword: boolean;
  seatTaken: boolean;
  turma: boolean;
  /** Data e hora marcadas; 0 = reunião criada para já. */
  scheduledAt: number;
  started: boolean;
}

export interface TurmaSession {
  url: string;
  token: string;
  role: TurmaRole;
  micsLocked: boolean;
  entryLocked: boolean;
  chatLocked: boolean;
}

interface JoinedSession {
  role: "host" | "guest";
  token: string;
  profile: PreCallResult;
  iceServers: RTCIceServer[];
}

type PageState =
  | { phase: "loading"; retrying?: boolean }
  | { phase: "gone" }
  | { phase: "waiting"; info: RoomInfo; relayAvailable: boolean }
  | { phase: "precall"; info: RoomInfo; relayAvailable: boolean; error: string | null; refusals: number }
  | { phase: "call"; session: JoinedSession }
  | { phase: "turma"; session: TurmaSession; profile: PreCallResult; key: string; visit: number }
  | { phase: "turma-end"; title: string; body: string };

/** Ligação que durou mais que isto antes de cair: a espera entre tentativas recomeça do início. */
const STEADY_MS = 60_000;

/** Código desta vaga na aula, só neste navegador: recarregar a página não cria outro aluno. */
function turmaDevice(roomId: string): string {
  const fresh = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  try {
    const saved = localStorage.getItem(`meet-turma-${roomId}`);
    if (saved) return saved;
    localStorage.setItem(`meet-turma-${roomId}`, fresh);
  } catch {
    // sem storage: vale só para esta visita
  }
  return fresh;
}

function EndCard({ title, body }: { title: string; body: string }) {
  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <div className="w-full max-w-md space-y-4 rounded-2xl border border-[color:var(--color-line)] bg-[color:var(--color-panel)] p-8 text-center">
        <h1 className="text-2xl font-bold">{title}</h1>
        <p className="text-[color:var(--color-ink-dim)]">{body}</p>
        <Link
          href="/"
          className="inline-block rounded-lg bg-[color:var(--color-brand)] px-5 py-2 font-semibold text-white"
        >
          Voltar ao início
        </Link>
      </div>
    </main>
  );
}

function ActiveCall({ roomId, session }: { roomId: string; session: JoinedSession }) {
  const { profile } = session;
  const call = useWebRTCCall({
    roomId,
    token: session.token,
    role: session.role,
    localName: profile.name,
    localPhoto: profile.photo,
    localStream: profile.stream,
    startWithVideo: profile.withVideo,
    iceServers: session.iceServers,
    relayOnly: profile.relayOnly,
  });

  const localPhotoUrl = useMemo(
    () => (profile.photo ? URL.createObjectURL(profile.photo) : null),
    [profile.photo],
  );
  useEffect(() => {
    return () => {
      if (localPhotoUrl) URL.revokeObjectURL(localPhotoUrl);
    };
  }, [localPhotoUrl]);

  // Acabou: o convidado lê o aviso e vai sozinho para a página inicial. `replace` tira
  // a sala do histórico: o botão voltar não devolve para uma reunião que não existe.
  const router = useRouter();
  const leaving = session.role === "guest" && (call.state === "ended" || call.state === "expired");
  useEffect(() => {
    if (!leaving) return;
    try {
      sessionStorage.removeItem(`meet-guest-${roomId}`);
    } catch {
      // sem storage
    }
    const timer = setTimeout(() => router.replace("/"), 4000);
    return () => clearTimeout(timer);
  }, [leaving, roomId, router]);
  const goingHome = leaving ? " Voltando à página inicial…" : "";

  const guestLink =
    session.role === "host" && typeof window !== "undefined"
      ? `${window.location.origin}/sala/${roomId}`
      : null;

  if (call.state === "ended") {
    return (
      <EndCard
        title="Conversa encerrada"
        body={`O link desta sala deixou de funcionar. Até a próxima!${goingHome}`}
      />
    );
  }
  if (call.state === "expired") {
    return (
      <EndCard
        title="Este link não vale mais"
        body={
          session.role === "host"
            ? "A reunião foi encerrada ou passou 1 hora sem ninguém entrar. Crie uma nova no painel para conversar."
            : `A sala expirou ou foi encerrada. Peça um convite novo para conversar.${goingHome}`
        }
      />
    );
  }
  if (call.state === "p2p-failed") {
    return (
      <main className="flex min-h-dvh items-center justify-center p-6">
        <div className="w-full max-w-md space-y-4 rounded-2xl border border-[color:var(--color-line)] bg-[color:var(--color-panel)] p-8 text-center">
          <h1 className="text-2xl font-bold">Não conseguimos conectar vocês</h1>
          <p className="text-[color:var(--color-ink-dim)]">
            A internet de um dos dois está bloqueando a conexão direta — isso é comum em
            internet de celular (4G/5G), VPNs e redes de empresa. Não é culpa sua, nem do
            seu aparelho.
          </p>
          <p className="text-sm text-[color:var(--color-ink-dim)]">
            Vale tentar: desligar VPN, trocar o celular para o wi-fi (ou vice-versa) e
            tentar de novo. Se acontecer sempre, o administrador do serviço precisa ativar
            o modo de retransmissão.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-block rounded-lg bg-[color:var(--color-brand)] px-5 py-2 font-semibold text-white"
          >
            Tentar de novo
          </button>
        </div>
      </main>
    );
  }

  return (
    <CallScreen
      call={call}
      localStream={profile.stream}
      localName={profile.name}
      localPhotoUrl={localPhotoUrl}
      guestLink={guestLink}
    />
  );
}

export default function RoomPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [state, setState] = useState<PageState>({ phase: "loading" });
  const [hostToken, setHostToken] = useState<string | null>(null);
  const turma = state.phase === "precall" && state.info.turma;

  useEffect(() => {
    // Token do anfitrião no fragmento (#k=...).
    const match = window.location.hash.match(/k=([0-9a-f]{64})/);
    if (match?.[1]) setHostToken(match[1]);

    let left = false;
    void (async () => {
      // Só o servidor diz que o link acabou. Sem internet ou com o servidor falhando, tenta de novo.
      for (let attempt = 0; !left; attempt++) {
        try {
          const [roomRes, iceRes] = await Promise.all([
            fetch(`/api/rooms/${id}`, { cache: "no-store" }),
            fetch("/api/ice", { cache: "no-store" }),
          ]);
          if (left) return;
          if (roomRes.status === 404) return setState({ phase: "gone" });
          if (roomRes.ok) {
            const info = (await roomRes.json()) as RoomInfo;
            const ice = (await iceRes.json().catch(() => null)) as { relayAvailable?: boolean } | null;
            const relayAvailable = Boolean(ice?.relayAvailable);
            if (info.scheduledAt && !match) return setState({ phase: "waiting", info, relayAvailable });
            return setState({ phase: "precall", info, relayAvailable, error: null, refusals: 0 });
          }
        } catch {
          // sem internet
        }
        if (left) return;
        setState({ phase: "loading", retrying: true });
        await waitRetry(attempt);
      }
    })();
    return () => {
      left = true;
    };
  }, [id]);

  const askSeat = useCallback(
    async (result: PreCallResult, tries?: number) => {
      const res = await fetchRetry(`/api/rooms/${id}/turma`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: result.name,
          ...(hostToken
            ? { token: hostToken }
            : { aparelho: turmaDevice(id), ...(result.password ? { password: result.password } : {}) }),
        }),
      }, tries).catch(() => null);
      const data = (await res?.json().catch(() => null)) as (TurmaSession & { error?: string }) | null;
      return { status: res?.status ?? 0, session: res?.ok && data?.token ? data : null, error: data?.error };
    },
    [hostToken, id],
  );

  /** Muda quando a pessoa sai ou a reunião acaba: a volta em andamento desiste. */
  const stay = useRef(0);
  const back = useRef({ at: 0, attempt: 0 });
  useEffect(() => () => void stay.current++, []);
  const endTurma = useCallback((title: string, body: string) => {
    stay.current++;
    setState({ phase: "turma-end", title, body });
  }, []);
  const enterMarked = useCallback(
    () => setState((prev) => (prev.phase === "waiting" ? { ...prev, phase: "precall", error: null, refusals: 0 } : prev)),
    [],
  );
  const markedGone = useCallback(
    (started: boolean) =>
      started
        ? endTurma("Esta reunião já aconteceu", "Ela foi encerrada pelo admin, e o link deixou de funcionar. Até a próxima!")
        : endTurma("Esta reunião não está mais marcada", "Fale com quem convidou você para saber a nova data."),
    [endTurma],
  );
  /** A ligação caiu: pede outra entrada até conseguir, com a tela, a câmera e as mensagens no lugar. */
  const comeBack = useCallback(
    async (profile: PreCallResult) => {
      const mine = stay.current;
      if (Date.now() - back.current.at > STEADY_MS) back.current.attempt = 0;
      for (;;) {
        await waitRetry(back.current.attempt++);
        if (stay.current !== mine) return;
        const { status, session, error } = await askSeat(profile, 1);
        if (stay.current !== mine) return;
        if (session) {
          back.current.at = Date.now();
          setState((prev) => (prev.phase === "turma" ? { ...prev, session, visit: prev.visit + 1 } : prev));
          return;
        }
        if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
          for (const t of profile.stream.getTracks()) t.stop();
          if (status === 404) endTurma("Reunião encerrada", "Ela terminou enquanto você estava sem conexão.");
          else endTurma("Você saiu da reunião", error ?? "Não foi possível voltar. Abra o link de novo.");
          return;
        }
      }
    },
    [askSeat, endTurma],
  );

  const handleJoin = useCallback(
    async (result: PreCallResult) => {
      const showError = (error: string) =>
        setState((prev) => (prev.phase === "precall" ? { ...prev, error, refusals: prev.refusals + 1 } : prev));

      if (turma) {
        const key = turmaKeyFrom(window.location.hash);
        if (!key) {
          showError("O link está incompleto. Copie de novo o link inteiro que o admin enviou.");
          return;
        }
        const { session, error } = await askSeat(result);
        if (!session) {
          showError(error ?? "Não foi possível entrar. Tente de novo.");
          return;
        }
        back.current = { at: Date.now(), attempt: 0 };
        setState({ phase: "turma", session, profile: result, key, visit: 0 });
        return;
      }

      // Os servidores de retransmissão só são entregues a quem tem token da sala.
      const enter = async (role: "host" | "guest", token: string) => {
        let res = await fetchIceServers(id, token).catch(() => null);
        for (let i = 0; i < 2 && (!res || res.status >= 500); i++) {
          await waitRetry(i);
          res = await fetchIceServers(id, token).catch(() => null);
        }
        if (res?.status === 401) {
          setState({ phase: "gone" });
          return;
        }
        if (!res?.ok) {
          showError("Não foi possível entrar. Tente de novo.");
          return;
        }
        const { iceServers } = (await res.json()) as { iceServers: RTCIceServer[] };
        setState({ phase: "call", session: { role, token, profile: result, iceServers } });
      };

      if (hostToken) {
        await enter("host", hostToken);
        return;
      }

      // Reentrada do convidado (ex.: recarregou após falha de conexão): a vaga
      // já é dele — reusa o token salvo em vez de disputar a vaga de novo.
      let saved: string | null = null;
      try {
        saved = sessionStorage.getItem(`meet-guest-${id}`);
      } catch {
        // sem storage — segue o fluxo normal
      }
      if (saved) {
        const probe = await fetchRetry(
          `/api/rooms/${id}/signal?after=0`,
          { cache: "no-store", headers: { "x-room-token": saved } },
        ).catch(() => null);
        if (probe?.ok) {
          await enter("guest", saved);
          return;
        }
        // Só o servidor pode dizer que a vaga acabou: esquecê-la numa falha de rede deixaria o convidado de fora.
        if (!probe || probe.status >= 500) {
          showError("Não foi possível entrar. Verifique sua internet e tente de novo.");
          return;
        }
        sessionStorage.removeItem(`meet-guest-${id}`);
      }

      const res = await fetchRetry(`/api/rooms/${id}/join`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(result.password ? { password: result.password } : {}),
      }).catch(() => null);
      const data = (await res?.json().catch(() => null)) as
        | { guestToken?: string; error?: string }
        | null;
      if (!res?.ok || !data?.guestToken) {
        showError(data?.error ?? "Não foi possível entrar. Tente de novo.");
        return;
      }
      try {
        sessionStorage.setItem(`meet-guest-${id}`, data.guestToken);
      } catch {
        // sem storage — reentrada não estará disponível
      }
      await enter("guest", data.guestToken);
    },
    [askSeat, hostToken, id, turma],
  );

  if (state.phase === "loading") {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
        {state.retrying && <p role="status">Não conseguimos falar com o servidor. Verifique sua internet: estamos tentando de novo.</p>}
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-[color:var(--color-line)] border-t-[color:var(--color-brand)]" />
      </main>
    );
  }
  if (state.phase === "gone") {
    return (
      <EndCard
        title="Este link não vale mais"
        body="A reunião já aconteceu, foi encerrada ou o convite venceu. Para participar de outra, peça um link novo."
      />
    );
  }
  if (state.phase === "waiting") {
    const { scheduledAt, started } = state.info;
    return <WaitingRoom roomId={id} scheduledAt={scheduledAt} started={started} onEnter={enterMarked} onGone={markedGone} />;
  }
  if (state.phase === "turma-end") return <EndCard title={state.title} body={state.body} />;
  if (state.phase === "turma") {
    return (
      <TurmaScreen
        roomId={id}
        hostToken={hostToken}
        session={state.session}
        profile={state.profile}
        encryptionKey={state.key}
        visit={state.visit}
        onDrop={() => void comeBack(state.profile)}
        onEnd={endTurma}
      />
    );
  }
  if (state.phase === "precall") {
    // Anfitrião entra sem senha (o token dele já autoriza); convidado segue as regras.
    return (
      <main className="flex min-h-dvh items-center justify-center p-4">
        <PreCall
          requiresPassword={state.info.requiresPassword && !hostToken}
          relayAvailable={state.relayAvailable && !turma}
          turma={turma}
          errorMessage={state.error}
          refusals={state.refusals}
          onJoin={(r) => void handleJoin(r)}
        />
      </main>
    );
  }
  return <ActiveCall roomId={id} session={state.session} />;
}
