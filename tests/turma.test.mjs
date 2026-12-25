// Regras puras do modo turma: nome mostrado e tamanho declarado no JPEG.
import { check, summary } from "./_helpers.mjs";
import { jpegSize, recordLayout, shelf, shownName, turmaSeal } from "../src/lib/shared/turma.ts";

const name = (raw, admin, want) => check(`${admin ? "admin" : "convidado"} "${raw}" aparece como "${want}"`, shownName(raw, admin) === want, shownName(raw, admin));
name("Ary", true, "Ary");
name("Maria", false, "Maria");
name("Admin: Ary", false, "Ary");
name("  ADMIN : admin: Ary", false, "Ary");
name("Ad\u200bmin\uff1a Ary", false, "Ary");
name("[Administrador: Ary", false, "Ary");
name("Admin:", false, "Sem nome");
name("\u0410dmin: Ary", false, "\u0410dmin Ary");
name("Admin\ua789 Ary", false, "Ary");
name("Ad\u034fmin\u2236Ary", false, "Ary");
name("\u200b\u2060", false, "Sem nome");
name("Adminilson Souza", false, "Adminilson Souza");
name("Família 👨‍👩‍👧", false, "Família 👨‍👩‍👧");

// SOI, um segmento qualquer (APP0 de 4 bytes) e o quadro com altura e largura.
const jpeg = (w, h, sof = 0xc0) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, sof, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 0, 0, 0]);
const size = (b) => JSON.stringify(jpegSize(b));
check("lê 1280x720", size(jpeg(1280, 720)) === '{"height":720,"width":1280}', size(jpeg(1280, 720)));
check("lê o tamanho num JPEG progressivo", jpegSize(jpeg(60000, 60000, 0xc2))?.width === 60000);
const hidden = (marker) => new Uint8Array([0xff, 0xd8, 0xff, marker, ...jpeg(60000, 60000).slice(2)]);
check("marcador sem tamanho antes do quadro não esconde uma imagem gigante", [0x00, 0x01, 0xd0, 0xd7, 0xd8, 0xd9].every((k) => jpegSize(hidden(k)) === null));
check("PNG não passa", jpegSize(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0])) === null);
check("JPEG cortado ou sem quadro não passa", jpegSize(jpeg(10, 10).slice(0, 9)) === null && jpegSize(new Uint8Array(0)) === null);
check("segmento de tamanho zero não prende o leitor", jpegSize(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])) === null);
const at = (screen, n) => recordLayout(screen, n).map((b) => [b.x, b.y, b.width, b.height].join(",")).join(" ");
check("gravação: câmera do admin ocupa tudo", at(false, 1) === "0,0,1920,1080", at(false, 1));
check("gravação: apresentando, câmera no canto inferior direito", at(true, 1) === "1512,840,384,216", at(true, 1));
check("gravação: dois admins, lado a lado", at(false, 2) === "0,270,960,540 960,270,960,540", at(false, 2));
check("gravação: sem câmera não há quadro", at(false, 0) === "" && at(true, 0) === "");
const dropped = [];
const kept = shelf(100, (id) => dropped.push(id));
kept.put("a", 60, "a");
kept.put("b", 30, "b");
check("arquivos: dentro do teto, todos ficam", dropped.length === 0);
kept.put("c", 40, "c");
check("arquivos: passou do teto, sai o mais antigo", dropped.join() === "a");
kept.put("b", 30, "outro");
check("arquivos: trocar solta o anterior e a conta não infla", dropped.join() === "a,b" && (kept.put("d", 30, "d"), dropped.join() === "a,b"));
kept.clear();
check("arquivos: ao sair, tudo é solto", dropped.length === 5);

const seals = await Promise.all(["a".repeat(64), "a".repeat(64), "b".repeat(64)].map(turmaSeal));
check("selo: igual para a mesma chave, outro para outra, e não revela a chave", seals[0] === seals[1] && seals[0] !== seals[2] && !seals[0].includes("aaaa"));

summary("Regras da turma");
