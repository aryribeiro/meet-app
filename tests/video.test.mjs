// Geometria de vídeo em Node puro: o "bug dos 1280p" (celular em pé).
import { frameLines, isPortrait, shownLines } from "../src/lib/shared/video.ts";
import { check, summary } from "./_helpers.mjs";

check("1280×720 (deitado) é 720p", frameLines(1280, 720) === 720);
check("720×1280 (celular em pé) TAMBÉM é 720p — não 1280p", frameLines(720, 1280) === 720);
check("640×360 é 360p; 360×640 também", frameLines(640, 360) === 360 && frameLines(360, 640) === 360);
check("sem dimensões dá 0", frameLines(0, 0) === 0 && frameLines(NaN, 720) === 0);
check("guia e janela de largura cheia são 1080p, não 902p nem 1034p", shownLines(1920, 902) === 1080 && shownLines(1920, 1034) === 1080 && shownLines(1904, 1000) === 1080);
check("num monitor de 1440p, 1440p", shownLines(2560, 1202) === 1440 && shownLines(2560, 1380) === 1440 && shownLines(2560, 1440) === 1440);
check("câmeras seguem com o mesmo rótulo", shownLines(1280, 720) === 720 && shownLines(720, 1280) === 720 && shownLines(640, 360) === 360 && shownLines(640, 480) === 480);
check("janela pequena mostra o que é; sem imagem, 0", shownLines(1000, 600) === 600 && shownLines(0, 0) === 0 && shownLines(NaN, 720) === 0);
check("retrato detectado", isPortrait(720, 1280) === true && isPortrait(1280, 720) === false);
check("quadrado não é retrato", isPortrait(480, 480) === false);

summary("Geometria de vídeo");
