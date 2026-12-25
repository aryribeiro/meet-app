"use client";

// Arquivos nas mensagens, iguais nos dois modos: como aparecem na conversa e o que foi
// colado com Ctrl+V. O colado espera na bandeja; só sai com Enter ou Enviar, para um print
// com algo particular não ir parar na reunião por engano.
import { useCallback, useEffect, useState, type RefObject } from "react";
import { checkFile, filesFromPaste, formatBytes, type FileTransfer } from "@/lib/shared/chat";
import { FILE_TRAY_MAX } from "@/lib/shared/constants";

export function FileBody({ name, file: f, mine }: { name: string; file: FileTransfer; mine: boolean }) {
  const pct = f.size > 0 ? Math.min(100, Math.round((f.bytes / f.size) * 100)) : 0;
  const statusText = {
    sending: `enviando… ${pct}%`,
    receiving: `recebendo… ${pct}%`,
    failed: "falhou",
    expired: "não está mais disponível",
    done: mine ? "enviado" : "recebido",
  }[f.status];
  return (
    <div className="flex min-w-48 flex-col gap-1" data-chat-file-status={f.status}>
      <p className="flex items-center gap-2 break-all font-medium">
        <span aria-hidden>📎</span>
        <span data-chat-text>{name}</span>
      </p>
      <p className="text-xs text-[color:var(--color-ink-dim)]">
        {formatBytes(f.size)} · {statusText}
      </p>
      {(f.status === "sending" || f.status === "receiving") && (
        <div
          className="h-1.5 w-full overflow-hidden rounded-full bg-black/30"
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div className="h-full bg-[color:var(--color-brand)] transition-[width]" style={{ width: `${pct}%` }} />
        </div>
      )}
      {f.status === "done" && f.url && !mine && (
        <a
          href={f.url}
          download={name}
          className="mt-1 w-fit rounded-lg bg-[color:var(--color-brand)] px-3 py-1 text-xs font-semibold text-white hover:brightness-110"
        >
          Baixar
        </a>
      )}
    </div>
  );
}

function Waiting({ file, onRemove }: { file: File; onRemove: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  // Miniatura só do que a própria pessoa colou; arquivo recebido nunca é aberto na página.
  useEffect(() => {
    if (!file.type.startsWith("image/")) return;
    const made = URL.createObjectURL(file);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [file]);
  return (
    <li
      data-chat-waiting
      className="flex max-w-full items-center gap-2 rounded-lg border border-[color:var(--color-line)] bg-[color:var(--color-panel-2)] py-1 pl-2 pr-1 text-xs"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {url ? <img src={url} alt="" className="h-8 max-w-16 rounded object-cover" /> : <span aria-hidden>📎</span>}
      <span className="min-w-0 truncate">{file.name}</span>
      <span className="shrink-0 text-[color:var(--color-ink-dim)]">{formatBytes(file.size)}</span>
      <button type="button" onClick={onRemove} aria-label={`Tirar ${file.name}`} className="shrink-0 rounded px-2 py-1 hover:bg-black/30">
        ✕
      </button>
    </li>
  );
}

/** Ouve o Ctrl+V enquanto as mensagens estão abertas, com ou sem o cursor no campo. */
export function useFileTray(field: RefObject<HTMLElement | null>, onNotice: (text: string) => void) {
  const [files, setFiles] = useState<File[]>([]);
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const found = filesFromPaste(Array.from(e.clipboardData?.files ?? []), e.clipboardData?.getData("text/plain") ?? "");
      if (found.length === 0) return;
      e.preventDefault();
      const good: File[] = [];
      for (const file of found) {
        const r = checkFile(file.name, file.size);
        if (r.ok) good.push(file);
        else onNotice(`${file.name}: ${r.reason}`);
      }
      setFiles((prev) => [...prev, ...good].slice(0, FILE_TRAY_MAX));
      field.current?.focus();
    };
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, [field, onNotice]);

  const take = useCallback(() => {
    setFiles([]);
    return files;
  }, [files]);

  const tray = files.length > 0 && (
    <ul aria-label="Arquivos prontos para enviar" className="flex max-h-24 flex-wrap items-center gap-2 overflow-y-auto border-t border-[color:var(--color-line)] px-3 py-2">
      {files.map((file, i) => (
        <Waiting key={`${file.name}-${file.lastModified}-${i}`} file={file} onRemove={() => setFiles((prev) => prev.filter((f) => f !== file))} />
      ))}
      <li className="text-xs text-[color:var(--color-ink-dim)]">Enter envia</li>
    </ul>
  );
  return { waiting: files.length, take, tray };
}
