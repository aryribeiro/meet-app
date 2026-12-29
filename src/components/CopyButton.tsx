"use client";

import { useState } from "react";

/** Os dois quadradinhos: copia o texto e confirma com ✓, sem mudar de tamanho. */
export function CopyButton({ text, title }: { text: string; title: string }) {
  const [copied, setCopied] = useState(false);
  const label = copied ? "Copiado!" : title;
  return (
    <button
      type="button"
      onClick={() =>
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        })
      }
      title={label}
      aria-label={label}
      className="flex w-11 shrink-0 items-center justify-center rounded-lg border border-[color:var(--color-line)] transition hover:bg-[color:var(--color-panel-2)]"
    >
      {copied ? (
        <span className="text-[color:var(--color-ok)]">✓</span>
      ) : (
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden>
          <rect x="9" y="9" width="12" height="12" rx="2" />
          <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
        </svg>
      )}
    </button>
  );
}
