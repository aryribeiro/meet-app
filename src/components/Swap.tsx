import type { ReactNode } from "react";

/** Dois textos no mesmo lugar, um à vista: a troca não muda o tamanho do botão nem empurra os vizinhos. */
export function Swap({ on, yes, no }: { on: boolean; yes: ReactNode; no: ReactNode }) {
  return (
    <span className="inline-grid justify-items-center whitespace-nowrap *:[grid-area:1/1]">
      <span className={on ? "" : "invisible"}>{yes}</span>
      <span className={on ? "invisible" : ""}>{no}</span>
    </span>
  );
}
