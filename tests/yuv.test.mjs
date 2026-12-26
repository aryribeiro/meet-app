// Colagem de desenhos no quadro de vídeo da gravação.
import { check, summary } from "./_helpers.mjs";
import { fitsWhole, stick, sticker } from "../src/lib/shared/yuv.ts";

const at = (...a) => JSON.stringify(fitsWhole(...a));
check("tela do tamanho do vídeo entra no canto", at(2560, 1440, 2560, 1440) === '{"x":0,"y":0}');
check("guia mais baixa fica centralizada, em posição par", at(2560, 1202, 2560, 1440) === '{"x":0,"y":118}', at(2560, 1202, 2560, 1440));
check("tela 16:10 encosta em cima e embaixo", at(2304, 1440, 2560, 1440) === '{"x":128,"y":0}');
check("janela pequena, maior que o vídeo ou de lado ímpar precisa de escala", [at(1200, 800, 2560, 1440), at(2562, 1440, 2560, 1440), at(2559, 1440, 2560, 1440)].every((v) => v === "null"));

const [W, H] = [8, 8];
const frame = () => new Uint8Array(W * H * 1.5).fill(16, 0, W * H).fill(128, W * H);
const box = (r, g, b, a) => new Uint8ClampedArray(Array.from({ length: 16 }, () => [r, g, b, a]).flat());
const put = (...c) => {
  const f = frame();
  stick(f, W, H, sticker(box(...c), 2, 2, 4, 4, true));
  return f;
};
const px = (f, x, y) => [f[y * W + x], f[W * H + (y >> 1) * 4 + (x >> 1)], f[W * H * 1.25 + (y >> 1) * 4 + (x >> 1)]];
const white = put(255, 255, 255, 255);
check("branco opaco vira branco de vídeo", px(white, 3, 3).join() === "235,128,128", px(white, 3, 3).join());
check("fora do desenho nada muda", px(white, 0, 0).join() === "16,128,128" && px(white, 6, 6).join() === "16,128,128");
check("vermelho opaco (BT.709)", px(put(255, 0, 0, 255), 4, 4).join() === "63,102,240", px(put(255, 0, 0, 255), 4, 4).join());
const half = px(put(255, 255, 255, 128), 3, 3);
check("meia opacidade mistura com o fundo", Math.abs(half[0] - 126) <= 1 && half[1] === 128, half.join());
check("transparente não toca em nada", put(255, 0, 0, 0).join() === frame().join());
summary("Colagem na gravação");
