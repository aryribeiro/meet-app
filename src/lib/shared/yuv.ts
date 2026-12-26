// Colagem de desenhos (círculo da câmera, legendas) sobre um quadro de vídeo I420, na memória.
// Montar o quadro na placa de vídeo e trazê-lo de volta tirava quadros da captura da tela: medido
// em 26/12/2026, o convidado caía de 24 para 14 por segundo.

export interface Place {
  x: number;
  y: number;
}

/**
 * Onde o quadro cabe ponto por ponto no vídeo, sem esticar nem encolher: ele precisa encostar
 * (com 6% de folga, como em `draw`) na largura ou na altura. null = precisa de escala.
 */
export function fitsWhole(width: number, height: number, W: number, H: number): Place | null {
  if (width > W || height > H || width % 2 || height % 2) return null;
  if (Math.max(width / W, height / H) * 1.06 < 1) return null;
  const even = (v: number) => Math.floor(v / 4) * 2;
  return { x: even(W - width), y: even(H - height) };
}

/** Um desenho pronto para colar: luz e cor já multiplicadas pela opacidade. */
export interface Sticker extends Place {
  w: number;
  h: number;
  luma: Uint16Array;
  /** 256 menos a opacidade: quanto do fundo fica. */
  keep: Uint16Array;
  cb: Uint16Array;
  cr: Uint16Array;
  keepColor: Uint16Array;
}

/** `rgba` como sai de getImageData; x, y, w e h pares. `bt709`: a matriz de cor do quadro de baixo. */
export function sticker(rgba: Uint8ClampedArray, x: number, y: number, w: number, h: number, bt709: boolean): Sticker {
  const [kr, kb] = bt709 ? [0.2126, 0.0722] : [0.299, 0.114];
  const kg = 1 - kr - kb;
  const luma = new Uint16Array(w * h);
  const keep = new Uint16Array(w * h);
  const [cw, ch] = [w / 2, h / 2];
  const cb = new Uint16Array(cw * ch);
  const cr = new Uint16Array(cw * ch);
  const keepColor = new Uint16Array(cw * ch);
  for (let cy = 0; cy < ch; cy++) {
    for (let cx = 0; cx < cw; cx++) {
      let [sumA, sumB, sumR] = [0, 0, 0];
      for (let k = 0; k < 4; k++) {
        const i = (cy * 2 + (k >> 1)) * w + cx * 2 + (k & 1);
        const raw = rgba[i * 4 + 3]!;
        const a = raw + (raw >> 7);
        if (a) {
          const [r, g, b] = [rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!];
          const light = kr * r + kg * g + kb * b;
          luma[i] = Math.round((16 + (light * 219) / 255) * a);
          sumB += (128 + (((b - light) / (2 * (1 - kb))) * 224) / 255) * a;
          sumR += (128 + (((r - light) / (2 * (1 - kr))) * 224) / 255) * a;
          sumA += a;
        }
        keep[i] = 256 - a;
      }
      const c = cy * cw + cx;
      cb[c] = Math.round(sumB / 4);
      cr[c] = Math.round(sumR / 4);
      keepColor[c] = 256 - Math.round(sumA / 4);
    }
  }
  return { x, y, w, h, luma, keep, cb, cr, keepColor };
}

function blend(to: Uint8Array, offset: number, stride: number, w: number, h: number, add: Uint16Array, keep: Uint16Array): void {
  for (let row = 0, i = 0; row < h; row++) {
    let o = offset + row * stride;
    for (let col = 0; col < w; col++, i++, o++) {
      const k = keep[i]!;
      if (k !== 256) to[o] = (add[i]! + to[o]! * k + 128) >> 8;
    }
  }
}

/** Um quadro na memória. `step` 2 = as duas cores intercaladas (NV12). */
export interface Planes {
  data: Uint8Array;
  width: number;
  height: number;
  /** Onde começa cada cor. */
  cb: number;
  cr: number;
  step: 1 | 2;
}

/** O centro da câmera num círculo de `side` pontos (par), com a borda suavizada. */
export function circle(p: Planes, x: number, y: number, side: number): Sticker {
  const crop = Math.min(p.width, p.height);
  const [left, top, scale] = [(p.width - crop) / 2, (p.height - crop) / 2, crop / side];
  const half = side / 2;
  const luma = new Uint16Array(side * side);
  const keep = new Uint16Array(side * side);
  const cb = new Uint16Array(half * half);
  const cr = new Uint16Array(half * half);
  const keepColor = new Uint16Array(half * half);
  /** Média de `n` x `n` pontos espalhados pela área que vira um só: sem isso, a imagem serrilha. */
  const n = Math.max(1, Math.min(4, Math.round(scale)));
  const spots = (start: number, size: number, max: number) =>
    Int32Array.from({ length: size * n }, (_, i) => Math.min(max - 1, Math.floor(start + ((i + 0.5) * scale) / n)));
  const plane = (offset: number, stride: number, step: number, xs: Int32Array, ys: Int32Array, cx: number, cy: number) => {
    let sum = 0;
    for (let j = 0; j < n; j++) {
      const line = offset + ys[cy * n + j]! * stride;
      for (let i = 0; i < n; i++) sum += p.data[line + xs[cx * n + i]! * step]!;
    }
    return sum / (n * n);
  };
  /** Opacidade (0 a 256) do ponto a esta distância do centro. */
  const cover = (dx: number, dy: number) => Math.round(256 * Math.max(0, Math.min(1, half - Math.hypot(dx, dy) + 0.5)));
  const [xs, ys] = [spots(left, side, p.width), spots(top, side, p.height)];
  for (let row = 0, i = 0; row < side; row++) {
    for (let col = 0; col < side; col++, i++) {
      const a = cover(col + 0.5 - half, row + 0.5 - half);
      keep[i] = 256 - a;
      if (a) luma[i] = plane(0, p.width, 1, xs, ys, col, row) * a;
    }
  }
  const [cxs, cys] = [spots(left / 2, half, p.width / 2), spots(top / 2, half, p.height / 2)];
  const stride = (p.width / 2) * p.step;
  for (let row = 0, i = 0; row < half; row++) {
    for (let col = 0; col < half; col++, i++) {
      const a = cover(col * 2 + 1 - half, row * 2 + 1 - half);
      keepColor[i] = 256 - a;
      if (!a) continue;
      cb[i] = plane(p.cb, stride, p.step, cxs, cys, col, row) * a;
      cr[i] = plane(p.cr, stride, p.step, cxs, cys, col, row) * a;
    }
  }
  return { x, y, w: side, h: side, luma, keep, cb, cr, keepColor };
}

/** Passa as cores para a matriz do quadro de baixo (webcam costuma vir em BT.601; a tela, em BT.709). */
export function recolor(s: Sticker, to709: boolean): void {
  const [yb, yr, bb, br, rb, rr] = to709
    ? [-0.1182, -0.2127, 1.0187, 0.1146, 0.075, 1.0249]
    : [0.1016, 0.1961, 0.9899, -0.1107, -0.0725, 0.9834];
  const clamp = (v: number, a: number) => Math.max(0, Math.min(255 * a, v));
  const cw = s.w / 2;
  for (let i = 0; i < s.cb.length; i++) {
    const a = 256 - s.keepColor[i]!;
    if (!a) continue;
    const [b, r] = [s.cb[i]! / a - 128, s.cr[i]! / a - 128];
    const lift = yb * b + yr * r;
    const at = Math.floor(i / cw) * 2 * s.w + (i % cw) * 2;
    for (const k of [at, at + 1, at + s.w, at + s.w + 1]) {
      const o = 256 - s.keep[k]!;
      s.luma[k] = clamp(s.luma[k]! + lift * o, o);
    }
    s.cb[i] = clamp((bb * b + br * r + 128) * a, a);
    s.cr[i] = clamp((rb * b + rr * r + 128) * a, a);
  }
}

/** Cola no quadro I420 de W x H, com os planos um depois do outro. */
export function stick(frame: Uint8Array, W: number, H: number, s: Sticker): void {
  blend(frame, s.y * W + s.x, W, s.w, s.h, s.luma, s.keep);
  const [cw, at] = [W / 2, (s.y / 2) * (W / 2) + s.x / 2];
  blend(frame, W * H + at, cw, s.w / 2, s.h / 2, s.cb, s.keepColor);
  blend(frame, W * H + (cw * H) / 2 + at, cw, s.w / 2, s.h / 2, s.cr, s.keepColor);
}
