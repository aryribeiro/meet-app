"use client";

// Marcador de tela do admin: o menu de ferramentas (do projeto quadro-branco) e a folha
// transparente por cima do palco. Todos veem; só o admin que abriu o menu desenha.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as Pointer, type ReactNode } from "react";
import { STROKE_MAX, markFont, newMarkId, paintMark, type MarkBoard } from "@/lib/client/markBoard";
import { MARK_H, MARK_TEXT_MAX, MARK_W, MARK_WIDTH_MAX, frameOf, mirrored, moved, pick, scaled, type Mark, type MarkKind } from "@/lib/shared/marks";

type Tool = "select" | "eraser" | Exclude<MarkKind, "image">;

const PICTURES = ["image/png", "image/jpeg", "image/webp"];
const KEYS: Record<string, Tool> = { v: "select", p: "pen", e: "eraser", t: "text", r: "rect", c: "oval", l: "line", a: "arrow" };

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || t.matches("textarea, select, input:not([type=range], [type=color], [type=file], [type=checkbox])"));

export type Marker = ReturnType<typeof useMarker>;

export function useMarker(board: MarkBoard, allowed: boolean, onNotice: (text: string) => void) {
  const [open, setOpen] = useState(false);
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState("#f97316");
  const [width, setWidth] = useState(4);
  const [selected, setSelected] = useState<string | null>(null);
  /** No meio de um traço: os botões da tela cheia saem da frente. */
  const [drawing, setDrawing] = useState(false);

  const toggle = useCallback(() => {
    // Fechou, apagou tudo, para todos.
    if (open) board.close();
    setSelected(null);
    setDrawing(false);
    setTool("pen");
    setOpen(!open);
  }, [board, open]);

  const choose = useCallback((next: Tool) => {
    setTool(next);
    setSelected(null);
  }, []);

  const addPicture = useCallback(
    async (file: Blob) => {
      if (!PICTURES.includes(file.type)) return onNotice("O marcador aceita imagens png, jpg e webp.");
      try {
        const { id, w, h } = await board.addPicture(file);
        const fit = Math.min(1, (MARK_W * 0.6) / w, (MARK_H * 0.6) / h);
        const size = [Math.round(w * fit), Math.round(h * fit)] as const;
        const mark: Mark = { id: newMarkId(), kind: "image", color: "#000000", width: 1, image: id, p: [(MARK_W - size[0]) / 2, (MARK_H - size[1]) / 2, ...size] };
        board.change([...board.mine, mark]);
        setTool("select");
        setSelected(mark.id);
      } catch {
        onNotice("Não conseguimos abrir essa imagem.");
      }
    },
    [board, onNotice],
  );

  const remove = useCallback(() => {
    if (!board.mine.some((m) => m.id === selected)) return;
    board.change(board.mine.filter((m) => m.id !== selected));
    setSelected(null);
  }, [board, selected]);
  const duplicate = useCallback(() => {
    const m = board.mine.find((o) => o.id === selected);
    if (!m) return;
    const copy = { ...moved(m, 24, 24), id: newMarkId() };
    board.change([...board.mine, copy]);
    setSelected(copy.id);
  }, [board, selected]);
  const toFront = useCallback(() => {
    const m = board.mine.find((o) => o.id === selected);
    if (m && board.mine.at(-1) !== m) board.change([...board.mine.filter((o) => o !== m), m]);
  }, [board, selected]);
  const clear = useCallback(() => {
    if (board.mine.length > 0) board.change([]);
    setSelected(null);
  }, [board]);
  const paint = useCallback(
    (next: string) => {
      setColor(next);
      const m = board.mine.find((o) => o.id === selected);
      if (m && m.kind !== "image") board.change(board.mine.map((o) => (o === m ? { ...m, color: next } : o)));
    },
    [board, selected],
  );

  useEffect(() => {
    if (!allowed) return;
    const key = (e: KeyboardEvent) => {
      // `code`: no Mac, Option+M escreve um símbolo.
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyM") {
        e.preventDefault();
        if (!e.repeat) toggle();
        return;
      }
      if (!open || isTyping(e.target) || e.altKey) return;
      const k = e.key.toLowerCase();
      if (e.ctrlKey || e.metaKey) {
        if (k !== "z" && k !== "y") return;
        e.preventDefault();
        if (k === "y" || e.shiftKey) board.redo();
        else board.undo();
      } else if (k === "delete" || k === "backspace") remove();
      else if (KEYS[k]) choose(KEYS[k]);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [allowed, board, choose, open, remove, toggle]);

  // Antes do chat: com o marcador aberto, a imagem colada vai para a tela. Com o cursor na mensagem, vai para ela.
  useEffect(() => {
    if (!open) return;
    const paste = (e: ClipboardEvent) => {
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
      if (!file || isTyping(document.activeElement)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      void addPicture(file);
    };
    window.addEventListener("paste", paste, true);
    return () => window.removeEventListener("paste", paste, true);
  }, [addPicture, open]);

  return { board, open, toggle, tool, choose, color, setColor, paint, width, setWidth, selected, setSelected, drawing, setDrawing, addPicture, remove, duplicate, toFront, clear };
}

type Gesture = { before: Mark[]; x: number; y: number; mark?: Mark; resize?: boolean };
const HANDLE = 7;

/**
 * A folha por cima do palco. `who`: só as marcações desta pessoa. Sem `marker`, só mostra.
 * `flip`: o vídeo debaixo está espelhado para mim; guardo e mando a posição que os outros veem.
 */
export function MarkSheet({ board, me, who, marker, flip = false }: { board: MarkBoard; me: string; who?: string; marker?: Marker; flip?: boolean }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const field = useRef<HTMLInputElement | null>(null);
  const [draft, setDraft] = useState<{ x: number; y: number; scale: number } | null>(null);
  const selected = marker?.tool === "select" ? marker.selected : null;

  useEffect(() => {
    const el = ref.current!;
    const ctx = el.getContext("2d")!;
    let frame = 0;
    const draw = () => {
      frame = 0;
      const [w, h] = [Math.round(el.clientWidth * devicePixelRatio), Math.round(el.clientHeight * devicePixelRatio)];
      if (el.width !== w || el.height !== h) [el.width, el.height] = [w, h];
      const k = w / MARK_W;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.setTransform(k, 0, 0, k, 0, 0);
      for (const d of board.layers(me, who)) paintMark(ctx, flip ? { ...d, mark: mirrored(d.mark) } : d);
      const m = board.mine.find((o) => o.id === selected);
      if (!m) return;
      const a = frameOf(flip ? mirrored(m) : m);
      const px = devicePixelRatio / k;
      // O canto de aumentar é o mesmo dos outros: espelhado, ele fica à esquerda.
      const corner = flip ? a.x : a.x + a.w;
      ctx.strokeStyle = "#2563eb";
      ctx.lineWidth = 1.5 * px;
      ctx.setLineDash([6 * px, 4 * px]);
      ctx.strokeRect(a.x, a.y, a.w, a.h);
      ctx.setLineDash([]);
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.rect(corner - HANDLE * px, a.y + a.h - HANDLE * px, HANDLE * 2 * px, HANDLE * 2 * px);
      ctx.fill();
      ctx.stroke();
    };
    const ask = () => void (frame ||= requestAnimationFrame(draw));
    const size = new ResizeObserver(ask);
    size.observe(el);
    const off = board.subscribe(ask);
    ask();
    return () => {
      off();
      size.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [board, me, who, selected, flip]);

  // A apresentação acabou no meio de um traço: o gesto termina junto.
  const release = marker?.setDrawing;
  useEffect(() => () => release?.(false), [release]);

  const round = (v: number) => Math.round(v * 10) / 10;
  /** Do ponto na tela para o palco de 1920x1080, como os outros o veem. */
  const spot = (e: { clientX: number; clientY: number }) => {
    const box = ref.current!.getBoundingClientRect();
    const scale = MARK_W / box.width;
    return { x: round((flip ? box.right - e.clientX : e.clientX - box.left) * scale), y: round((e.clientY - box.top) * scale), scale };
  };
  const swap = (from: Mark, to: Mark) => board.show(board.mine.map((m) => (m === from ? to : m)));
  const erase = (x: number, y: number, reach: number) => {
    const hit = pick(board.mine, x, y, reach);
    if (hit) board.show(board.mine.filter((m) => m !== hit));
  };

  const finishText = () => {
    const at = draft;
    const text = field.current?.value.trim().slice(0, MARK_TEXT_MAX);
    // Enter fecha o campo, e o fechamento conta como sair dele: sem isto, o texto entraria duas vezes.
    if (field.current) field.current.value = "";
    setDraft(null);
    if (!marker || !at || !text) return;
    const size = textSize(marker.width);
    const ctx = ref.current!.getContext("2d")!;
    ctx.save();
    ctx.font = markFont(size);
    const w = Math.ceil(ctx.measureText(text).width);
    ctx.restore();
    board.change([...board.mine, { id: newMarkId(), kind: "text", color: marker.color, width: size, text, p: [flip ? round(at.x - w) : at.x, round(at.y - size * 0.65), w, round(size * 1.3)] }]);
  };

  const down = (e: Pointer<HTMLCanvasElement>) => {
    if (!marker || e.button !== 0 || gesture.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const { x, y, scale } = spot(e);
    const reach = (e.pointerType === "mouse" ? 6 : 16) * scale;
    const { tool, color, width } = marker;
    const g: Gesture = (gesture.current = { before: board.mine, x, y });
    marker.setDrawing(true);
    if (tool === "text") return;
    if (tool === "laser") return board.point(x, y, Math.max(6, width));
    if (tool === "eraser") return erase(x, y, reach);
    if (tool === "select") {
      const now = board.mine.find((m) => m.id === selected);
      const a = now && frameOf(now);
      if (now && a && Math.hypot(x - a.x - a.w, y - a.y - a.h) <= reach + HANDLE * scale) {
        g.mark = now;
        g.resize = true;
      } else {
        g.mark = pick(board.mine, x, y, reach, true);
        marker.setSelected(g.mark?.id ?? null);
      }
      return;
    }
    g.mark = { id: newMarkId(), kind: tool, color, width, p: tool === "pen" || tool === "highlighter" ? [x, y] : [x, y, x, y] };
    board.show([...board.mine, g.mark]);
  };

  const move = (e: Pointer<HTMLCanvasElement>) => {
    const g = gesture.current;
    if (!marker || !g) return;
    const { x, y, scale } = spot(e);
    const { tool, width } = marker;
    if (tool === "laser") return board.point(x, y, Math.max(6, width));
    if (tool === "eraser") return erase(x, y, (e.pointerType === "mouse" ? 6 : 16) * scale);
    if (tool === "text" || !g.mark) return;
    if (tool === "select") {
      // Sempre a partir de como estava: somar passo a passo acumularia arredondamento.
      const from = g.before.find((m) => m.id === g.mark!.id);
      if (!from) return;
      const a = frameOf(from);
      const by = Math.max((x - a.x) / (a.w || 1), (y - a.y) / (a.h || 1));
      const next = g.resize ? scaled(from, Math.max(0.05, Math.min(20, by))) : moved(from, x - g.x, y - g.y);
      swap(g.mark, next);
      g.mark = next;
      return;
    }
    if (tool !== "pen" && tool !== "highlighter") {
      const next = { ...g.mark, p: [g.x, g.y, x, y] };
      swap(g.mark, next);
      g.mark = next;
      return;
    }
    const p = [...g.mark.p];
    // Vários pontos por quadro: sem eles, um traço rápido vira segmentos retos.
    for (const one of e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent]) {
      const s = spot(one);
      if (Math.hypot(s.x - p.at(-2)!, s.y - p.at(-1)!) >= 1.5) p.push(s.x, s.y);
    }
    if (p.length === g.mark.p.length) return;
    const next = { ...g.mark, p };
    swap(g.mark, next);
    g.mark = next;
    if (p.length < STROKE_MAX) return;
    g.mark = { ...next, id: newMarkId(), p: p.slice(-2) };
    board.show([...board.mine, g.mark]);
  };

  const up = (e: Pointer<HTMLCanvasElement>) => {
    const g = gesture.current;
    if (!marker || !g) return;
    gesture.current = null;
    marker.setDrawing(false);
    if (marker.tool === "text") {
      // Só ao soltar: antes disso, o próprio clique tiraria o cursor do campo.
      if (draft) finishText();
      else setDraft(spot(e));
      return;
    }
    const m = g.mark;
    // Clique sem arrastar não é forma.
    if (m && m.p.length === 4 && ["line", "arrow", "rect", "rectFull", "oval", "ovalFull"].includes(marker.tool)) {
      const a = frameOf(m);
      if (Math.max(a.w, a.h) < 6) return board.show(g.before);
    }
    board.commit(g.before);
  };

  // O campo fica onde cliquei: a posição guardada pode ser a espelhada.
  const draftX = draft && (flip ? MARK_W - draft.x : draft.x) / draft.scale;
  const cursor = !marker ? "" : marker.tool === "select" ? "cursor-move" : marker.tool === "text" ? "cursor-text" : "cursor-crosshair";
  return (
    <div className={`absolute inset-0 ${marker ? "" : "pointer-events-none"}`}>
      <canvas
        ref={ref}
        data-turma-marks
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        className={`block size-full ${marker ? `touch-none ${cursor}` : ""}`}
      />
      {marker && draft && (
        <input
          ref={field}
          autoFocus
          maxLength={MARK_TEXT_MAX}
          aria-label="Texto da marcação"
          onBlur={finishText}
          onKeyDown={(e) => {
            // Atalhos e Esc da tela cheia não valem enquanto se escreve.
            e.stopPropagation();
            if (e.key === "Enter") finishText();
            if (e.key === "Escape") setDraft(null);
          }}
          className="absolute min-w-24 rounded border border-dashed border-[#2563eb] bg-black/30 p-0 font-semibold outline-none"
          style={{
            left: draftX!,
            top: (draft.y - textSize(marker.width) * 0.65) / draft.scale,
            height: (textSize(marker.width) * 1.3) / draft.scale,
            fontSize: textSize(marker.width) / draft.scale,
            width: `calc(100% - ${draftX}px)`,
            color: marker.color,
          }}
        />
      )}
    </div>
  );
}

const textSize = (width: number) => 28 + width * 4;

const Icon = ({ children, fill = false }: { children: ReactNode; fill?: boolean }) => (
  <svg aria-hidden viewBox="0 0 24 24" width="18" height="18" fill={fill ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    {children}
  </svg>
);

/** Três traços: abre e fecha o marcador. */
export const MenuIcon = () => (
  <Icon>
    <path d="M4 6h16M4 12h16M4 18h16" />
  </Icon>
);

/**
 * Encostado na borda esquerda do palco (o pai tem a largura dele). Sem margem na janela, entra no vídeo o que faltar.
 * Desce até o pé dos botões quando nem o menu nem os botões se cobrem; senão termina junto com o vídeo.
 */
const BESIDE =
  "folga:absolute folga:top-auto folga:bottom-0 folga:translate-y-0 folga:left-[max(-165px,calc((100%-100vw)/2+12px))] folga:mb-[clamp(-48px,max(calc((183px-(100vw-100%)/2)*999),calc((1240px-100%)*999)),12px)]";

export function MarkerMenu({ marker, full }: { marker: Marker; full: boolean }) {
  const { board, tool, choose, color, setColor, paint, width, setWidth, selected } = marker;
  useSyncExternalStore(board.subscribe, board.current, board.current);
  const picker = useRef<HTMLInputElement | null>(null);
  const swatch = useRef<HTMLInputElement | null>(null);
  // O `change` do navegador vem uma vez, ao terminar de escolher; o do React, a cada movimento.
  useEffect(() => {
    const el = swatch.current!;
    const done = () => paint(el.value);
    el.addEventListener("change", done);
    return () => el.removeEventListener("change", done);
  }, [paint]);
  const cell = "flex size-[38px] items-center justify-center rounded-[10px] border transition disabled:opacity-35";
  const action = (title: string, icon: ReactNode, onClick: () => void, disabled = false) => (
    <button type="button" title={title} aria-label={title} disabled={disabled} onClick={onClick} className={`${cell} border-slate-200 bg-slate-50 text-slate-600 enabled:hover:bg-slate-100 enabled:hover:text-slate-800`}>
      {icon}
    </button>
  );
  const pickTool = (id: Tool, title: string, icon: ReactNode) => (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={tool === id}
      onClick={() => choose(id)}
      className={`${cell} ${tool === id ? "border-blue-300 bg-blue-100 text-blue-600" : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-800"}`}
    >
      {icon}
    </button>
  );
  return (
    <section
      aria-label="Marcador de tela"
      data-turma-marker
      className={`fixed left-3 top-1/2 z-50 flex max-h-[calc(100dvh-0.5rem)] w-fit -translate-y-1/2 ${full ? "" : `max-sm:static max-sm:mx-auto max-sm:translate-y-0 ${BESIDE}`} flex-col gap-2 overflow-y-auto rounded-[20px] border border-slate-200 bg-white p-2.5 shadow-xl deitado:left-1`}
    >
      <div className={`grid grid-cols-3 gap-1.5 ${full ? "" : "max-sm:grid-cols-7"}`}>
        <label title="Cor" className="relative size-[38px] cursor-pointer overflow-hidden rounded-[10px] border border-slate-300">
          <input ref={swatch} type="color" aria-label="Cor" value={color} onChange={(e) => setColor(e.target.value)} className="absolute -left-2.5 -top-2.5 size-[60px] cursor-pointer border-0" />
        </label>
        {action("Desfazer (Ctrl+Z)", <Icon><path d="M4 4v6h6M4.5 10a8 8 0 1 1-.5 5" /></Icon>, () => board.undo(), !board.canUndo)}
        {action("Refazer (Ctrl+Y)", <Icon><path d="M20 4v6h-6M19.5 10a8 8 0 1 0 .5 5" /></Icon>, () => board.redo(), !board.canRedo)}
        {pickTool("select", "Mover (V)", <Icon><path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3" /></Icon>)}
        {pickTool("pen", "Pincel (P)", <Icon><path d="M4 20l1-5L16 4l4 4L9 19zM13.5 6.5l4 4" /></Icon>)}
        {pickTool("highlighter", "Marca-texto", <Icon><path d="M9 14l-4 4v2h5l2-2M9 14l3 4M9 14l7-10 5 4-9 10" /></Icon>)}
        {pickTool("eraser", "Borracha (E)", <Icon><path d="M8 20l-5-5L14 4l7 7-9 9zM8.5 9.5l7 7M8 20h13" /></Icon>)}
        {pickTool("text", "Texto (T)", <Icon><path d="M5 7V4h14v3M12 4v16M9 20h6" /></Icon>)}
        {pickTool("rect", "Retângulo (R)", <Icon><rect x="4" y="5" width="16" height="14" rx="1" /></Icon>)}
        {pickTool("oval", "Círculo (C)", <Icon><circle cx="12" cy="12" r="8" /></Icon>)}
        {pickTool("line", "Linha (L)", <Icon><path d="M5 19L19 5" /></Icon>)}
        {pickTool("arrow", "Seta (A)", <Icon><path d="M4 12h16M14 6l6 6-6 6" /></Icon>)}
        {pickTool("rectFull", "Retângulo cheio", <Icon fill><rect x="4" y="5" width="16" height="14" rx="1" /></Icon>)}
        {pickTool("ovalFull", "Círculo cheio", <Icon fill><circle cx="12" cy="12" r="8" /></Icon>)}
        {action("Colocar imagem (ou cole com Ctrl+V)", <Icon><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="1.5" /><path d="M4 18l5-5 3 3 4-5 5 6" /></Icon>, () => picker.current?.click())}
        {action("Duplicar", <Icon><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V4H4v12h4" /></Icon>, marker.duplicate, !selected)}
        {action("Trazer para a frente", <Icon><path d="M12 3l9 5-9 5-9-5zM3 13l9 5 9-5" /></Icon>, marker.toFront, !selected)}
        {action("Excluir (Del)", <Icon><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" /></Icon>, marker.remove, !selected)}
        {pickTool("laser", "Ponteiro laser", <Icon><path d="M4 20l9-9" /><circle cx="16" cy="8" r="2" fill="currentColor" /><path d="M16 2v1.5M22 8h-1.5M20.2 3.8l-1 1M20.2 12.2l-1-1" /></Icon>)}
        {action("Limpar tudo", <Icon><path d="M19 4l-7 8M9 10l5 5-3 6-8-7zM6 17l2-2" /></Icon>, marker.clear, board.mine.length === 0)}
        {action("Fechar e apagar tudo (Alt+M)", <Icon><path d="M6 6l12 12M18 6L6 18" /></Icon>, marker.toggle)}
      </div>
      <input
        type="range"
        min={1}
        max={MARK_WIDTH_MAX}
        value={width}
        onChange={(e) => setWidth(Number(e.target.value))}
        title="Espessura"
        aria-label="Espessura"
        className="mx-1 h-4 w-[calc(100%-0.5rem)] cursor-pointer accent-blue-600"
      />
      <input
        ref={picker}
        type="file"
        accept={PICTURES.join(",")}
        aria-label="Escolher imagem"
        className="sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void marker.addPicture(file);
        }}
      />
    </section>
  );
}
