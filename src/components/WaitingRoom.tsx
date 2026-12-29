"use client";

// Página do convite de uma reunião marcada: o link para repassar, a data e a hora. O botão de
// entrar só existe depois que o admin inicia, e aparece sozinho.
import { useEffect, useState } from "react";
import { CopyButton } from "@/components/CopyButton";
import { clock, longDay, pollDelay } from "@/lib/shared/schedule";

export function WaitingRoom({
  roomId,
  scheduledAt,
  started: startedAtFirst,
  onEnter,
  onGone,
}: {
  roomId: string;
  scheduledAt: number;
  started: boolean;
  onEnter: () => void;
  /** O link deixou de valer; diz se a reunião chegou a começar. */
  onGone: (started: boolean) => void;
}) {
  const [started, setStarted] = useState(startedAtFirst);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let left = false;
    let timer: ReturnType<typeof setTimeout>;
    let begun = startedAtFirst;
    let asking = false;
    const ask = async () => {
      if (asking) return;
      asking = true;
      clearTimeout(timer);
      // Sem internet, a página fica como está e pergunta de novo na próxima vez.
      const res = await fetch(`/api/rooms/${roomId}`, { cache: "no-store" }).catch(() => null);
      const info = res?.ok ? ((await res.json().catch(() => null)) as { started?: boolean } | null) : null;
      asking = false;
      if (left) return;
      if (res?.status === 404) return onGone(begun);
      if (info?.started) setStarted((begun = true));
      setNow(Date.now());
      plan();
    };
    const plan = () => {
      timer = setTimeout(() => void ask(), pollDelay(scheduledAt, Date.now(), document.hidden));
    };
    const back = () => !document.hidden && void ask();
    plan();
    document.addEventListener("visibilitychange", back);
    window.addEventListener("online", back);
    return () => {
      left = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("online", back);
    };
  }, [roomId, scheduledAt, startedAtFirst, onGone]);

  // Quem está em outra aba vê no título que já começou.
  useEffect(() => {
    if (!started) return;
    const title = document.title;
    document.title = "🟢 A reunião começou!";
    return () => {
      document.title = title;
    };
  }, [started]);

  const link = window.location.href;
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <div data-espera={started ? "comecou" : "aguarde"} className="w-full max-w-md space-y-6 rounded-2xl border border-[color:var(--color-line)] bg-[color:var(--color-panel)] p-6 text-center sm:p-8">
        <p className="font-bold">🎥 Meet App!</p>
        <div role="status" className="space-y-2">
          <h1 className={`text-2xl font-bold ${started ? "text-[color:var(--color-ok)]" : ""}`}>{started ? "A reunião já começou!" : "Sua reunião está marcada"}</h1>
          <p className="text-[color:var(--color-ink-dim)]">
            {started
              ? "O admin já está esperando. Clique em Entrar."
              : now >= scheduledAt
                ? "Está quase! O admin ainda não iniciou. Aguarde nesta página: o botão para entrar aparece sozinho."
                : "Ainda não começou. Volte no dia e na hora marcados ou aguarde nesta página: quando o admin iniciar, o botão para entrar aparece sozinho."}
          </p>
        </div>
        {started && (
          <button type="button" onClick={onEnter} className="w-full rounded-lg bg-[color:var(--color-brand)] px-5 py-3 text-lg font-semibold text-white transition hover:brightness-110">
            Entrar
          </button>
        )}
        <div className="space-y-1 text-left text-sm">
          <p className="font-semibold">Link para repassar a outros convidados:</p>
          <div className="flex gap-2">
            <input readOnly value={link} aria-label="Link da reunião" className="w-full min-w-0 rounded-lg border border-[color:var(--color-line)] bg-[color:var(--color-panel-2)] px-3 py-3 text-xs outline-none" />
            <CopyButton text={link} title="Copiar o link" />
          </div>
        </div>
        <div className="rounded-xl bg-[color:var(--color-panel-2)] px-4 py-4">
          <p className="font-semibold">📅 {longDay(scheduledAt)}</p>
          <p className="mt-1 text-3xl font-bold tabular-nums">{clock(scheduledAt)}</p>
          <p className="mt-1 text-xs text-[color:var(--color-ink-dim)]">no horário do seu aparelho</p>
        </div>
      </div>
    </main>
  );
}
