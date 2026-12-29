"use client";

// Painel do OPERADOR (dono do serviço): login, troca de senha obrigatória na
// primeira utilização e criação de reuniões. Sessão fica só em sessionStorage
// (morre com a aba — decisão de privacidade).
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Footer } from "@/components/Footer";
import { fetchRetry } from "@/lib/client/retry";
import { CopyButton } from "@/components/CopyButton";
import { MarkedMeetings, type Marked } from "@/components/MarkedMeetings";
import { Swap } from "@/components/Swap";
import { canSchedule, clock, fieldValue, longDay, SCHEDULE_MAX_MS } from "@/lib/shared/schedule";
import { forgetMeeting, keepKey, keepMeeting, openMeeting, pruneKeys, type CreatedRoom } from "@/lib/client/openMeeting";

const SESSION_KEY = "meet-operator-session";

export default function PanelPage() {
  const [session, setSession] = useState<string | null>(null);
  const [mustChange, setMustChange] = useState(false);
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [roomPassword, setRoomPassword] = useState("");
  const [turma, setTurma] = useState(false);
  const [created, setCreated] = useState<CreatedRoom | null>(null);
  /** O cartão mostra uma reunião de antes, achada ao abrir o painel. */
  const [found, setFound] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  /** Marcar para outro dia; `when` é o valor do campo de data e hora. */
  const [later, setLater] = useState(false);
  const [when, setWhen] = useState("");
  const [marked, setMarked] = useState<Marked[]>([]);
  const scheduledAt = turma && later ? new Date(when).getTime() : 0;

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(SESSION_KEY);
      if (saved) setSession(saved);
    } catch {
      // storage bloqueado — segue deslogado
    }
  }, []);

  // Caiu a energia ou fechou a aba: a reunião que continua aberta volta para a tela.
  useEffect(() => {
    if (!session || mustChange) return;
    let left = false;
    void openMeeting().then((room) => {
      if (left || !room) return;
      setCreated((now) => {
        if (!now) setFound(true);
        return now ?? room;
      });
    });
    return () => {
      left = true;
    };
  }, [session, mustChange]);

  const loadMarked = useCallback(async () => {
    if (!session) return;
    const res = await fetchRetry("/api/rooms/marcadas", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: session }),
    }).catch(() => null);
    const list = res?.ok ? ((await res.json().catch(() => null)) as { marcadas?: Marked[] } | null)?.marcadas : null;
    if (!list) return;
    pruneKeys(list.map((m) => m.roomId));
    setMarked(list);
  }, [session]);

  // Ao voltar para o painel, a que acabou já saiu da lista.
  useEffect(() => {
    if (!session || mustChange) return;
    void loadMarked();
    const back = () => void loadMarked();
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, [session, mustChange, loadMarked]);

  const login = useCallback(async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/operator/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = (await res.json().catch(() => null)) as
        | { token?: string; mustChange?: boolean; error?: string }
        | null;
      if (!res.ok || !data?.token) {
        setMessage(data?.error ?? "Falha no login.");
        return;
      }
      setSession(data.token);
      setMustChange(Boolean(data.mustChange));
      setPassword("");
      try {
        sessionStorage.setItem(SESSION_KEY, data.token);
      } catch {
        // sem storage — sessão vive só no estado
      }
    } catch {
      setMessage("Sem resposta do servidor. Verifique sua internet e tente de novo.");
    } finally {
      setBusy(false);
    }
  }, [password]);

  const changePassword = useCallback(async () => {
    if (!session) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/operator/password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: session, newPassword }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setMessage(data?.error ?? "Não foi possível trocar a senha.");
        return;
      }
      setMustChange(false);
      setNewPassword("");
      setMessage("Senha atualizada com sucesso.");
    } catch {
      setMessage("Sem resposta do servidor. Verifique sua internet e tente de novo.");
    } finally {
      setBusy(false);
    }
  }, [session, newPassword]);

  const createRoom = useCallback(async () => {
    if (!session) return;
    setBusy(true);
    setMessage(null);
    setCreated(null);
    setFound(false);
    try {
      const res = await fetchRetry("/api/rooms", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: session, turma, ...(scheduledAt ? { scheduledAt } : {}), ...(roomPassword ? { roomPassword } : {}) }),
      });
      const data = (await res.json().catch(() => null)) as
        | (CreatedRoom & { error?: string })
        | null;
      if (!res.ok || !data?.roomId) {
        if (res.status === 401) {
          setSession(null);
          try {
            sessionStorage.removeItem(SESSION_KEY);
          } catch {
            // ignora
          }
          setMessage("Sessão expirou — entre de novo.");
          return;
        }
        if (res.status === 403) setMustChange(true);
        setMessage(data?.error ?? "Não foi possível criar a reunião.");
        return;
      }
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      const room: CreatedRoom = {
        roomId: data.roomId,
        hostToken: data.hostToken,
        requiresPassword: data.requiresPassword,
        turma: data.turma,
        key: Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(""),
      };
      setRoomPassword("");
      if (scheduledAt) {
        keepKey(room.roomId, room.key);
        setWhen("");
        setLater(false);
        setMessage(`Reunião marcada: ${longDay(scheduledAt)}, às ${clock(scheduledAt)}. Os links estão em "Reuniões marcadas".`);
        await loadMarked();
        return;
      }
      keepMeeting(room);
      setCreated(room);
    } catch {
      setMessage("Sem resposta do servidor. Verifique sua internet e tente de novo.");
    } finally {
      setBusy(false);
    }
  }, [session, roomPassword, turma, scheduledAt, loadMarked]);

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  // Link do anfitrião: token no fragmento (#k=) — não vai para logs de servidor.
  const hostLink = created ? `${origin}/sala/${created.roomId}#k=${created.hostToken}${created.turma ? `&s=${created.key}` : ""}` : "";
  const guestLink = created
    ? `${origin}/sala/${created.roomId}${created.turma ? `#s=${created.key}` : ""}`
    : "";

  function copyGuest() {
    void navigator.clipboard.writeText(guestLink).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  const inputClass =
    "w-full rounded-lg border border-[color:var(--color-line)] bg-[color:var(--color-panel-2)] px-4 py-3 outline-none transition focus:border-[color:var(--color-brand)]";
  const buttonClass =
    "rounded-lg bg-[color:var(--color-brand)] px-5 py-3 font-semibold text-white transition hover:brightness-110 disabled:opacity-40";

  return (
    <main className="flex min-h-dvh flex-col">
      <div className="mx-auto w-full max-w-lg flex-1 space-y-6 px-6 py-12">
        <div className="flex items-center justify-between">
          <h1 className="text-3xl font-bold">Painel</h1>
          <Link href="/" className="text-sm text-[color:var(--color-ink-dim)] hover:underline">
            ← Início
          </Link>
        </div>

        {message && (
          <p className="rounded-lg border border-[color:var(--color-line)] bg-[color:var(--color-panel)] px-4 py-3 text-sm">
            {message}
          </p>
        )}

        {!session && (
          <form
            className="space-y-4 rounded-2xl border border-[color:var(--color-line)] bg-[color:var(--color-panel)] p-6"
            onSubmit={(e) => {
              e.preventDefault();
              void login();
            }}
          >
            <p className="text-sm text-[color:var(--color-ink-dim)]">
              Área restrita do administrador do serviço.
            </p>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Senha do administrador"
              className={inputClass}
              autoFocus
            />
            <button type="submit" disabled={busy || !password} className={`${buttonClass} w-full`}>
              {busy ? "Entrando…" : "Entrar"}
            </button>
          </form>
        )}

        {session && mustChange && (
          <form
            className="space-y-4 rounded-2xl border border-[color:var(--color-warn)] bg-[color:var(--color-panel)] p-6"
            onSubmit={(e) => {
              e.preventDefault();
              void changePassword();
            }}
          >
            <h2 className="text-xl font-semibold">Primeira utilização</h2>
            <p className="text-sm text-[color:var(--color-ink-dim)]">
              Por segurança, troque a senha inicial antes de criar reuniões.
            </p>
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Nova senha (mín. 8 caracteres)"
              className={inputClass}
              autoFocus
            />
            <button
              type="submit"
              disabled={busy || newPassword.length < 8}
              className={`${buttonClass} w-full`}
            >
              Salvar nova senha
            </button>
          </form>
        )}

        {session && !mustChange && (
          <>
            <div className="space-y-4 rounded-2xl border border-[color:var(--color-line)] bg-[color:var(--color-panel)] p-6">
              <h2 className="text-xl font-semibold">Nova reunião</h2>
              <div className="flex gap-2">
                {[false, true].map((t) => (
                  <button
                    key={String(t)}
                    type="button"
                    aria-pressed={turma === t}
                    onClick={() => setTurma(t)}
                    className={`flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition ${turma === t ? "border-[color:var(--color-brand)] bg-[color:var(--color-brand-soft)]" : "border-[color:var(--color-line)] text-[color:var(--color-ink-dim)]"}`}
                  >
                    {t ? "📣 Evento / Reunião / Aula" : "👥 Conversa a dois"}
                  </button>
                ))}
              </div>
              {turma && (
                <div className="flex gap-2">
                  {[false, true].map((l) => (
                    <button
                      key={String(l)}
                      type="button"
                      aria-pressed={later === l}
                      onClick={() => setLater(l)}
                      className={`flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition ${later === l ? "border-[color:var(--color-brand)] bg-[color:var(--color-brand-soft)]" : "border-[color:var(--color-line)] text-[color:var(--color-ink-dim)]"}`}
                    >
                      {l ? "📅 Marcar dia e hora" : "▶️ Começar agora"}
                    </button>
                  ))}
                </div>
              )}
              {turma && later && (
                <label className="block space-y-1 text-sm">
                  <span className="font-semibold">Dia e hora da reunião:</span>
                  <input
                    type="datetime-local"
                    value={when}
                    min={fieldValue(Date.now())}
                    max={fieldValue(Date.now() + SCHEDULE_MAX_MS)}
                    onChange={(e) => setWhen(e.target.value)}
                    className={`${inputClass} [color-scheme:dark]`}
                  />
                </label>
              )}
              <input
                type="text"
                value={roomPassword}
                onChange={(e) => setRoomPassword(e.target.value)}
                placeholder="Senha da sala (opcional, mín. 4)"
                className={inputClass}
              />
              <button
                type="button"
                onClick={() => void createRoom()}
                disabled={busy || (roomPassword.length > 0 && roomPassword.length < 4) || (turma && later && !canSchedule(scheduledAt, Date.now()))}
                className={`${buttonClass} w-full`}
              >
                {turma && later ? (busy ? "Marcando…" : "Marcar reunião") : busy ? "Criando…" : "Criar reunião"}
              </button>

              {created && (
                <div className="space-y-3 border-t border-[color:var(--color-line)] pt-4 text-sm">
                  {found && (
                    <p role="status" className="rounded-lg border border-[color:var(--color-ok)] px-3 py-2">
                      Sua última reunião continua aberta. Clique em Entrar para voltar a ela.
                    </p>
                  )}
                  <div className="space-y-1">
                    <p className="font-semibold">
                      {created.turma ? "Sala do admin (o link serve para dois admins):" : "Sua sala:"}
                    </p>
                    <div className="flex gap-2">
                      <input readOnly value={hostLink} className={`${inputClass} text-xs`} />
                      <a
                        href={hostLink}
                        target="_blank"
                        rel="noopener"
                        className="flex shrink-0 items-center rounded-lg bg-[color:var(--color-brand)] px-5 text-sm font-semibold text-white transition hover:brightness-110"
                      >
                        Entrar
                      </a>
                      <CopyButton text={hostLink} title="Copiar meu link" />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <p className="font-semibold">
                      {created.turma ? "Link dos convidados (envie inteiro, sem cortar):" : "Link do convidado (envie a ele):"}
                    </p>
                    <div className="flex gap-2">
                      <input readOnly value={guestLink} className={`${inputClass} text-xs`} />
                      <button
                        type="button"
                        onClick={copyGuest}
                        className="shrink-0 rounded-lg border border-[color:var(--color-line)] px-3 text-sm transition hover:bg-[color:var(--color-panel-2)]"
                      >
                        <Swap on={copied} yes="Copiado!" no="Copiar" />
                      </button>
                    </div>
                  </div>
                  {created.requiresPassword && (
                    <p className="text-[color:var(--color-ink-dim)]">
                      Lembre de avisar a senha da sala {created.turma ? "aos convidados" : "ao convidado"} — por outro canal.
                    </p>
                  )}
                  <p className="text-[color:var(--color-ink-dim)]">
                    {created.turma
                      ? "Os links valem para uma reunião: quando você encerra, eles deixam de funcionar. Se ninguém entrar em 1 hora, também."
                      : "O link vale para uma conversa: quando ela termina, ele deixa de funcionar. Se o convidado não entrar em 1 hora, também."}
                  </p>
                </div>
              )}
            </div>

            <MarkedMeetings list={marked} onChange={() => void loadMarked()} />

            <details className="rounded-2xl border border-[color:var(--color-line)] bg-[color:var(--color-panel)] p-6">
              <summary className="cursor-pointer font-semibold">Trocar minha senha</summary>
              <div className="mt-4 space-y-3">
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Nova senha (mín. 8 caracteres)"
                  className={inputClass}
                />
                <button
                  type="button"
                  onClick={() => void changePassword()}
                  disabled={busy || newPassword.length < 8}
                  className={buttonClass}
                >
                  Salvar
                </button>
              </div>
            </details>

            <button
              type="button"
              onClick={() => {
                setSession(null);
                setCreated(null);
                forgetMeeting();
                try {
                  sessionStorage.removeItem(SESSION_KEY);
                } catch {
                  // ignora
                }
              }}
              className="text-sm text-[color:var(--color-ink-dim)] hover:underline"
            >
              Sair do painel
            </button>
          </>
        )}
      </div>
      <Footer />
    </main>
  );
}
