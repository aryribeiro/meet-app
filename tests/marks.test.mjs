// Marcador de tela: o que vai pela rede e o que se aceita de fora.
import { check, summary } from "./_helpers.mjs";
import { apply, changes, grew, inkOf, moved, packets, parseSteps, pick, recordedScale, scaled } from "../src/lib/shared/marks.ts";

const mark = (id, kind, p, more = {}) => ({ id, kind, color: "#f97316", width: 4, p, ...more });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Como na reunião: passos viram pacotes, atravessam a rede e passam pela conferência. */
const travel = (from, to) => packets(changes(from, to)).reduce((list, pk) => apply(list, parseSteps(JSON.parse(JSON.stringify(pk)))), from);

const long = mark("a", "pen", Array.from({ length: 3000 }, (_, i) => i / 10));
const rect = mark("b", "rect", [100, 100, 500, 400]);
const text = mark("c", "text", [10, 10, 200, 40], { text: "Olá, ção" });
const pic = mark("d", "image", [0, 0, 300, 200], { image: "img1" });
const all = [long, rect, text, pic];

check("tudo chega igual do outro lado", same(travel([], all), all));
check("traço comprido vai em pacotes que cabem no canal", packets(changes([], all)).every((p) => JSON.stringify(p).length < 12000) && packets(changes([], [long])).length > 1);
const grown = { ...long, p: [...long.p, 7, 8] };
check("traço que cresce manda só o fim", same(changes([long], [grown]), [{ more: "a", p: [7, 8] }]) && grew(long, grown));
check("traço cortado ou de outra cor vai inteiro", !grew(grown, long) && !grew(long, { ...grown, color: "#000000" }));
check("desfazer apaga do outro lado", same(travel(all, [rect]), [rect]));
check("trazer para a frente muda a ordem", same(travel(all, [rect, text, pic, long]).map((m) => m.id), ["b", "c", "d", "a"]));
check("trocar uma no meio mantém o lugar dela", same(travel(all, [long, moved(rect, 5, 5), text, pic]).map((m) => m.id), ["a", "b", "c", "d"]));
check("sem mudança, nada é enviado", changes(all, [...all]).length === 0);

const bad = [
  "texto",
  [{ set: { ...rect, color: "url(x)" } }],
  [{ set: { ...rect, kind: "script" } }],
  [{ set: { ...rect, p: [1, 2, 3] } }],
  [{ set: { ...rect, p: [1, 2, 3, null] } }],
  [{ set: { ...rect, p: [1, 2, 3, 1e9] } }],
  [{ set: { ...rect, width: -1 } }],
  [{ set: { ...text, text: "x".repeat(201) } }],
  [{ set: { ...pic, image: "../x" } }],
  [{ more: "a", p: Array(402).fill(1) }],
  [{ nada: 1 }],
  [null],
];
check("fora do formato é recusado", bad.every((b) => parseSteps(b) === null), bad.map((b) => parseSteps(b) === null).join());
let flood = [];
for (let i = 0; i < 500; i++) flood = apply(flood, [{ set: { ...rect, id: `x${i}` } }]);
check("há um teto de marcações", flood.length === 400);

check("clique na borda acerta a forma vazada; no miolo, só para mover", pick([rect], 100, 250, 5) === rect && !pick([rect], 300, 250, 5) && pick([rect], 300, 250, 5, true) === rect);
const oval = mark("o", "oval", [100, 100, 500, 300]);
check("borda do círculo", pick([oval], 300, 100, 5) === oval && pick([oval], 500, 200, 5) === oval && !pick([oval], 300, 200, 5) && !pick([oval], 105, 105, 5));
const line = mark("l", "line", [0, 0, 100, 100]);
check("linha inclinada: perto sim, longe não", pick([line], 50, 52, 5) === line && !pick([line], 80, 20, 5));
check("a de cima vem primeiro", pick([{ ...rect, id: "z", kind: "rectFull" }, text, { ...rect, kind: "rectFull" }], 200, 200, 0).id === "b");
check("aumentar mantém o canto e a proporção", same(scaled(rect, 2).p, [100, 100, 900, 700]) && scaled(text, 2).width === 8 && same(scaled(pic, 0.5).p, [0, 0, 150, 100]));
check("a tinta inclui a espessura e a ponta da seta", inkOf(rect).x === 96 && inkOf({ ...rect, kind: "arrow" }).x === 78);
check("tela quase do tamanho do vídeo encolhe as marcações junto", recordedScale(2560, 1440, 2560, 1440) === 1 && recordedScale(1920, 1080, 2560, 1440) === 1 && Math.abs(recordedScale(2500, 1400, 2560, 1440) - 2500 / 2560) < 1e-9);
summary("Marcador de tela");
