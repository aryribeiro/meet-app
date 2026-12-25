"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Tela cheia do modo turma. O app cobre a janela por conta própria (funciona no iPhone) e, onde
 * o navegador deixa, some também a barra de endereço e o celular vira para deitado.
 */
export function useFullScreen() {
  const [full, setFull] = useState(false);
  const [controls, setControls] = useState(true);
  const active = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Mostra os botões; sem mexer por 3 s, eles somem. */
  const wake = useCallback(() => {
    if (!active.current) return;
    setControls(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setControls(false), 3000);
  }, []);
  const open = useCallback(() => setFull(true), []);
  const close = useCallback(() => setFull(false), []);

  useEffect(() => {
    if (!full) return;
    active.current = true;
    wake();
    let done = false;
    let entered = false;
    void document.documentElement
      .requestFullscreen?.()
      .then(async () => {
        // O navegador demora um instante: se já fecharam, desfaz.
        if (done) return document.exitFullscreen();
        const turn = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
        if (window.matchMedia("(pointer: coarse)").matches) await turn?.lock?.("landscape");
      })
      .catch(() => undefined);
    const onChange = () => {
      if (document.fullscreenElement) entered = true;
      else if (entered) setFull(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setFull(false);
    document.addEventListener("fullscreenchange", onChange);
    window.addEventListener("keydown", onKey);
    return () => {
      done = true;
      active.current = false;
      if (timer.current) clearTimeout(timer.current);
      document.removeEventListener("fullscreenchange", onChange);
      window.removeEventListener("keydown", onKey);
      // Sair da tela cheia também devolve o giro normal do celular.
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, [full, wake]);

  return { full, controls, open, close, wake };
}
