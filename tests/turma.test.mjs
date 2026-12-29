// Regras puras do modo turma: nome mostrado e tamanho declarado no JPEG.
import { backoff } from "../src/lib/shared/backoff.ts";
import { check, summary } from "./_helpers.mjs";
import { FACE_MAX_CHARS, callsAdmin, captionsAt, facePhoto, handAt, handQueue, handTime, jpegSize, recordLayout, SCREEN_PACE, screenCapture, screenPace, screenSend, shelf, shownName, turmaSeal, withoutCall, wrapLines } from "../src/lib/shared/turma.ts";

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
const face = (bytes, type = "jpeg") => `data:image/${type};base64,${Buffer.from(bytes).toString("base64")}`;
const good = face(jpeg(192, 192));
check("foto da legenda: aceita um JPEG pequeno", facePhoto(good) === good);
check("foto da legenda: recusa imagem gigante, mesmo com poucos bytes", facePhoto(face(jpeg(60000, 60000))) === null && facePhoto(face(jpeg(193, 10))) === null);
check("foto da legenda: recusa outro formato, endereço de fora e lixo", [face(jpeg(10, 10), "svg+xml"), "https://exemplo.com/a.jpg", `${good}" onerror="x`, face([1, 2, 3]), "", null, 7, {}].every((v) => facePhoto(v) === null));
check("foto da legenda: recusa acima do teto", facePhoto(face([...jpeg(10, 10), ...new Uint8Array(FACE_MAX_CHARS)])) === null);
const at = (screen, n) => recordLayout(screen, n).map((b) => [b.x, b.y, b.width, b.height].join(",")).join(" ");
check("gravação: câmera do admin ocupa tudo", at(false, 1) === "0,0,1920,1080", at(false, 1));
check("gravação: apresentando, câmera em círculo no canto inferior direito", at(true, 1) === "1680,840,216,216", at(true, 1));
check("gravação: dois admins apresentando, um círculo ao lado do outro", at(true, 2) === "1680,840,216,216 1440,840,216,216", at(true, 2));
const cap = (screen, ratio, inner = 1000, outer = 1000) => screenCapture({ screen, ratio, inner, outer }).height;
check("captura: monitor de 1080p (100% ou 125%) e notebook ficam em 1080p", cap(1920, 1) === 1080 && cap(1536, 1.25) === 1080 && cap(1366, 1) === 1080);
check("captura: monitor de 1440p e 4K vão a 1440p", cap(2048, 1.25) === 1440 && cap(2560, 1) === 1440 && cap(1920, 2) === 1440);
check("captura: zoom reduzido na página não vira monitor menor", cap(2048, 0.625, 2048, 1024) === 1440 && cap(1920, 0.5, 2000, 1000) === 1080);
const sent = (n) => Object.values(screenSend(n)).join("@");
check("tela: até 3 pessoas recebem 8 Mbps a 30 quadros; sala cheia, como antes", sent(0) === "8000000@30" && sent(1) === "8000000@30" && sent(3) === "8000000@30" && sent(9) === "1500000@15", [1, 3, 9].map(sent).join(" "));
const pace = (steps, from = SCREEN_PACE) => steps.reduce((p, [shown, sent, qp = 200, fps = 30]) => screenPace(p, { shown, sent, qp, fps }), from);
const times = (n, step) => Array.from({ length: n }, () => step);
const small = pace(times(2, [30, 9]));
check("ritmo: um segundo ruim não muda o tamanho; dois seguidos vão a 720p", !pace([[30, 9]]).small && !pace([[30, 9], [30, 25], [30, 9]]).small && small.small);
check("ritmo: tela parada, ou 15 quadros com a sala cheia, não é perda", !pace(times(20, [1, 1])).small && !pace(times(20, [30, 14, 200, 15])).small);
check("ritmo: parou de rolar, volta a 1080p em 2 segundos", pace([[1, 1]], small).small && !pace(times(2, [1, 1]), small).small);
check("ritmo: em movimento só volta com folga, e não antes da espera", pace(times(60, [30, 30, 180]), small).small && pace(times(4, [30, 30, 110]), small).small && !pace(times(5, [30, 30, 110]), small).small);
const again = pace(times(2, [30, 9]), pace(times(5, [30, 30, 110]), small));
check("ritmo: voltou e não segurou, a espera dobra", again.small && again.wait === 10 && pace(times(9, [30, 30, 110]), again).small && !pace(times(10, [30, 30, 110]), again).small);
check("ritmo: segurou 10 segundos, a espera volta ao começo", pace(times(11, [30, 29]), pace(times(10, [30, 30, 110]), again)).wait === 5);
check("tela: o total que sai do servidor não passa de 24 Mbps e cai quando a sala enche", [1, 2, 3, 4, 5, 6, 7, 8, 9].every((n) => n * screenSend(n).bitrate <= 24_000_000 - 2_100_000 * Math.max(0, n - 4) + 5));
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

const msg = (at, text = "oi") => ({ at, text });
const on = (list, now) => captionsAt(list, now).map((c) => c.item.at).join();
check("legenda: curta fica 10 s e some", on([msg(1000)], 1000) === "1000" && on([msg(1000)], 11000) === "1000" && on([msg(1000)], 11200) === "");
check("legenda: longa fica mais, até 25 s", on([msg(0, "a".repeat(100))], 17900) === "0" && on([msg(0, "a".repeat(2000))], 24900) === "0" && on([msg(0, "a".repeat(2000))], 25000) === "");
const rush = [0, 100, 200, 300, 400].map((t) => msg(t, "a".repeat(100)));
check("legenda: no máximo 3, e a quarta espera 6 s da primeira", on(rush, 500) === "0,100,200" && on(rush, 6000) === "100,200,300" && on(rush, 6100) === "200,300,400", [500, 6000, 6100].map((t) => on(rush, t)).join(" | "));
const two = (now) => captionsAt(rush, now, 2).map((c) => c.item.at).join();
check("legenda ao vivo: duas por vez, e a terceira espera 6 s da primeira", two(500) === "0,100" && two(6000) === "100,200" && two(6100) === "200,300", [500, 6000, 6100].map(two).join(" | "));
check("legenda: nenhuma se perde numa enxurrada", (() => {
  const many = Array.from({ length: 40 }, (_, i) => msg(i));
  const seen = new Set();
  for (let t = 0; t < 120000; t += 100) {
    const now = captionsAt(many, t);
    if (now.length > 3) return false;
    for (const c of now) seen.add(c.item.at);
  }
  return seen.size === 40;
})());

const line = (...people) => handQueue(people.map(([id, handAt]) => ({ id, handAt }))).map((p) => p.id).join();
check("mãos: quem levantou primeiro vem primeiro, e quem está sem a mão não entra", line(["c", 30], ["a", 0], ["b", 10], ["d", 20]) === "b,d,c");
check("mãos: quem abaixa sai, e os de trás avançam", line(["c", 30], ["b", 0], ["d", 20]) === "d,c");
check("mãos: no empate, a ordem é a mesma em todas as telas", line(["x", 5], ["m", 5]) === "m,x" && line(["m", 5], ["x", 5]) === "m,x");
check("mãos: relógio atrasado não fura a fila, e adiantado não a prende", handTime([500, 900], 100) === 901 && handTime([500], 1000) === 1000 && handTime([], 7) === 7);
check("mãos: valor forjado vale como abaixada", ["-5", "Infinity", "1.5", "abc", "", undefined, "1e300"].every((v) => handAt(v) === 0) && handAt("1798570000000") === 1798570000000);
check("mãos: hora absurda não arrasta quem levanta depois", handTime([Number.MAX_SAFE_INTEGER, 500], 1000) === 1000);
const fits = (s) => s.length <= 10;
const wrap = (text, max = 3) => wrapLines(text, fits, max).join("|");
check("legenda: quebra entre palavras", wrap("bom dia a todos") === "bom dia a|todos", wrap("bom dia a todos"));
check("legenda: palavra sem espaço é partida", wrap("abcdefghijklmno") === "abcdefghij|klmno", wrap("abcdefghijklmno"));
check("legenda: passou de 3 linhas, corta com reticências", wrap("um dois tres quatro cinco seis sete oito") === "um dois|tres|quatro…", wrap("um dois tres quatro cinco seis sete oito"));
check("legenda: emoji não é partido e texto vazio não trava", wrapLines("😀😀😀", (s) => s.length <= 3, 3).join("|") === "😀|😀|😀" && wrap("") === "");

const marks = ["@admin oi", "@Admin, oi", "@ admin oi", "oi @ADMIN", "(@admin) oi", "@admin"];
const plain = ["oi", "admin oi", "@administrador oi", "@admin2 oi", "@adminácia", "ary@admin.com", "@@admin oi"];
check("@admin: reconhece a marca, com maiúscula, espaço ou no meio", marks.every(callsAdmin), marks.filter((t) => !callsAdmin(t)).join(" | "));
check("@admin: não confunde com palavra parecida nem e-mail", !plain.some(callsAdmin), plain.filter(callsAdmin).join(" | "));
check("@admin: a legenda sai sem a marca do começo", withoutCall("@admin, tudo bem?") === "tudo bem?" && withoutCall("fala @admin") === "fala @admin" && withoutCall(" @admin ") === "");

const seals = await Promise.all(["a".repeat(64), "a".repeat(64), "b".repeat(64)].map(turmaSeal));
check("selo: igual para a mesma chave, outro para outra, e não revela a chave", seals[0] === seals[1] && seals[0] !== seals[2] && !seals[0].includes("aaaa"));

const waits = (r) => [0, 1, 2, 3, 4, 9].map((n) => backoff(n, 1000, 15_000, () => r)).join();
check("nova tentativa: dobra até o teto, com metade sorteada", waits(0) === "500,1000,2000,4000,7500,7500" && waits(1) === "1000,2000,4000,8000,15000,15000", `${waits(0)} | ${waits(1)}`);
check("nova tentativa: duas pessoas não esperam o mesmo tempo", new Set(Array.from({ length: 10 }, () => backoff(3))).size > 5);

summary("Regras da turma");
