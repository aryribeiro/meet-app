"use client";

// Reuniões marcadas, no painel. A lista vem do servidor; a chave de cada link, deste navegador.
import { useState } from "react";
import { CopyButton } from "@/components/CopyButton";
import { fetchRetry } from "@/lib/client/retry";
import { keyOf } from "@/lib/client/openMeeting";
import { clock, longDay } from "@/lib/shared/schedule";

export interface Marked {
  roomId: string;
  hostToken: string;
  requiresPassword: boolean;
  scheduledAt: number;
  started: boolean;
}

export function MarkedMeetings({ list, onChange }: { list: Marked[]; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (list.length === 0) return null;

  async function cancel(m: Marked) {
    if (!window.confirm(`Cancelar a reunião de ${longDay(m.scheduledAt)}, às ${clock(m.scheduledAt)}? O link deixa de funcionar.`)) return;
    setBusy(true);
    const res = await fetchRetry(`/api/rooms/${m.roomId}/end`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: m.hostToken }),
    }).catch(() => null);
    // 401 = já não existe: a primeira tentativa pode ter valido e só a resposta se perdeu.
    setFailed(!res?.ok && res?.status !== 401);
    setBusy(false);
    onChange();
  }

  return (
    <section aria-label="Reuniões marcadas" className="space-y-4 rounded-2xl border border-[color:var(--color-line)] bg-[color:var(--color-panel)] p-6 text-sm">
      <h2 className="text-xl font-semibold">Reuniões marcadas</h2>
      {failed && (
        <p role="status" className="text-[color:var(--color-warn)]">
          Não foi possível cancelar. Tente de novo.
        </p>
      )}
      <ul className="space-y-4">
        {list.map((m) => {
          const key = keyOf(m.roomId);
          const base = `${window.location.origin}/sala/${m.roomId}`;
          const host = `${base}#k=${m.hostToken}&s=${key}`;
          const guest = `${base}#s=${key}`;
          return (
            <li key={m.roomId} data-marcada={m.roomId} className="space-y-3 border-t border-[color:var(--color-line)] pt-4">
              <div className="flex items-start justify-between gap-3">
                <p className="font-semibold">
                  📅 {longDay(m.scheduledAt)}, às {clock(m.scheduledAt)}
                  {m.started && <span className="text-[color:var(--color-ok)]"> · em andamento</span>}
                </p>
                <button type="button" disabled={busy} onClick={() => void cancel(m)} className="shrink-0 text-[color:var(--color-ink-dim)] hover:underline disabled:opacity-50">
                  Cancelar
                </button>
              </div>
              {key ? (
                <>
                  <div className="space-y-1">
                    <p>Link dos convidados (envie inteiro, sem cortar):</p>
                    <div className="flex gap-2">
                      <input readOnly value={guest} aria-label="Link dos convidados" className="w-full min-w-0 rounded-lg border border-[color:var(--color-line)] bg-[color:var(--color-panel-2)] px-3 py-3 text-xs outline-none" />
                      <CopyButton text={guest} title="Copiar link dos convidados" />
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <a href={host} target="_blank" rel="noopener" className="flex-1 rounded-lg bg-[color:var(--color-brand)] px-5 py-3 text-center font-semibold text-white transition hover:brightness-110">
                      Iniciar como admin
                    </a>
                    <CopyButton text={host} title="Copiar meu link de admin" />
                  </div>
                  {m.requiresPassword && <p className="text-[color:var(--color-ink-dim)]">Esta sala tem senha. Avise aos convidados por outro canal.</p>}
                </>
              ) : (
                <p className="text-[color:var(--color-ink-dim)]">
                  Os links desta reunião ficam só no navegador em que ela foi marcada. Abra o painel nele, ou use o link de admin que você copiou.
                </p>
              )}
            </li>
          );
        })}
      </ul>
      <p className="text-[color:var(--color-ink-dim)]">
        A reunião começa quando você entra. Para iniciar por outro aparelho, copie antes o seu link de admin e guarde. Quem tem esse link entra como admin.
      </p>
    </section>
  );
}
