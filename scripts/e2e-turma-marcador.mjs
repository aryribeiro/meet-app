// Marcador de tela do admin: todos veem o traço no mesmo lugar, quem chega depois também; Ctrl+Z,
// Ctrl+V, atalho; fechar apaga tudo para todos; entra na gravação; convidado não desenha.
//   BASE_URL=https://... CANAL=chrome node scripts/e2e-turma-marcador.mjs
import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { api, check, createRoomViaDb, loadEnv, summary } from "../tests/_helpers.mjs";

loadEnv();
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = process.env.SAIDA ?? mkdtempSync(join(tmpdir(), "marcador-"));
await api("/api/rooms/acorda");
const { roomId, hostToken } = await createRoomViaDb(null, { turma: true });
const key = randomBytes(32).toString("hex");
const browser = await chromium.launch({
  channel: process.env.CANAL,
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream=fps=15", "--autoplay-policy=no-user-gesture-required"],
});
const button = (page, name) => page.getByRole("button", { name, exact: true });
const seen = (loc, ms = 10000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const menu = (page) => page.locator("[data-turma-marker]");
async function enter(hash, name, viewport) {
  const ctx = await browser.newContext({ permissions: ["camera", "microphone"], viewport, acceptDownloads: true });
  // O admin se vê como num espelho (preferência dele); os outros, não.
  if (name === "Ary") await ctx.addInitScript(() => localStorage.setItem("meet.mirrorSelf", "1"));
  const page = await ctx.newPage();
  page.on("dialog", (d) => void d.accept());
  page.on("pageerror", (e) => check(`sem erro na página de ${name}`, false, String(e)));
  await page.goto(`${BASE}/sala/${roomId}${hash}`);
  await page.getByPlaceholder("Como os outros vão te ver").fill(name);
  await page.locator("button:enabled", { hasText: "Entrar na reunião" }).click({ timeout: 20000 });
  if (!(await seen(page.locator('main[data-turma-state="connected"]'), 40000))) throw new Error(`${name} não entrou`);
  return page;
}
/** Cor da folha num ponto do palco, de 0 a 1. */
const ink = (page, x, y) =>
  page.evaluate(([x, y]) => {
    const c = document.querySelector("[data-turma-marks]");
    return c ? [...c.getContext("2d").getImageData(Math.floor(c.width * x), Math.floor(c.height * y), 1, 1).data] : null;
  }, [x, y]);
const until = async (page, x, y, ok, ms = 6000) => {
  for (const end = Date.now() + ms; ; await page.waitForTimeout(100)) {
    const c = await ink(page, x, y);
    if (c && ok(c)) return true;
    if (Date.now() > end) return false;
  }
};
const painted = (c) => c[3] > 60;
const empty = (c) => c[3] === 0;
const near = (r, g, b) => (c) => c[3] > 200 && Math.abs(c[0] - r) + Math.abs(c[1] - g) + Math.abs(c[2] - b) < 40;
const orange = near(249, 115, 22);
const blank = (page) =>
  page.evaluate(() => {
    const c = document.querySelector("[data-turma-marks]");
    return c.getContext("2d").getImageData(0, 0, c.width, c.height).data.every((v) => v === 0);
  });
const cleared = async (page, ms = 6000) => {
  for (const end = Date.now() + ms; ; await page.waitForTimeout(150)) {
    if (await blank(page)) return true;
    if (Date.now() > end) return false;
  }
};
/** Arrasta de um ponto do palco a outro, com o mouse de verdade. */
const drag = async (page, x1, y1, x2, y2, steps = 12) => {
  const b = await page.locator("[data-turma-marks]").first().boundingBox();
  await page.mouse.move(b.x + b.width * x1, b.y + b.height * y1);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * x2, b.y + b.height * y2, { steps });
  await page.mouse.up();
};
const pasteImage = (page, color) =>
  page.evaluate(async (color) => {
    const c = Object.assign(document.createElement("canvas"), { width: 600, height: 300 });
    const g = c.getContext("2d");
    g.fillStyle = color;
    g.fillRect(0, 0, 600, 300);
    const blob = await new Promise((r) => c.toBlob(r, "image/png"));
    const data = new DataTransfer();
    data.items.add(new File([blob], "print.png", { type: "image/png" }));
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, color);

try {
  const admin = await enter(`#k=${hostToken}&s=${key}`, "Ary", { width: 1600, height: 900 });
  const ana = await enter(`#s=${key}`, "Ana", { width: 1280, height: 720 });
  await seen(admin.locator('[data-turma-count="2"]'), 30000);

  console.log("— Abrir e fechar —");
  const names = await admin.locator('nav[aria-label="Controles"] button').evaluateAll((b) => b.map((e) => e.title));
  check("o botão fica logo antes do microfone", names[0] === "Marcar a tela (Alt+M)" && names[1].includes("microfone"), names.slice(0, 3).join(" | "));
  check("convidado não tem o botão", (await ana.getByRole("button", { name: /Marcar a tela/ }).count()) === 0);
  await ana.keyboard.press("Alt+m");
  await admin.keyboard.press("Alt+m");
  check("Alt+M abre para o admin e não faz nada para o convidado", (await seen(menu(admin))) && (await menu(ana).count()) === 0);
  await admin.keyboard.press("Alt+m");
  check("Alt+M de novo fecha", await menu(admin).waitFor({ state: "detached", timeout: 3000 }).then(() => true, () => false));

  console.log("— Sem apresentação, por cima da câmera —");
  const mirror = () => admin.locator("[data-turma-tile] video").first().evaluate((v) => v.classList.contains("mirror"));
  const [was, open] = [await mirror(), await button(admin, "Marcar a tela (Alt+M)").click().then(mirror)];
  check("abrir o marcador não vira a minha imagem", was && open, `${was} ${open}`);
  await drag(admin, 0.2, 0.3, 0.6, 0.3);
  check("o traço aparece para mim onde passei", (await until(admin, 0.3, 0.3, orange)) && empty(await ink(admin, 0.7, 0.3)));
  // Eu me vejo no espelho; a convidada, não: para cair na mesma coisa, o traço fica do outro lado.
  check("e, para a convidada, sobre a mesma parte da imagem", (await until(ana, 0.7, 0.3, orange)) && empty(await ink(ana, 0.6, 0.36)) && empty(await ink(ana, 0.3, 0.3)));
  await admin.keyboard.press("t");
  const cam = await admin.locator("[data-turma-marks]").first().boundingBox();
  await admin.mouse.click(cam.x + cam.width * 0.1, cam.y + cam.height * 0.6);
  const typing = await admin.getByLabel("Texto da marcação").boundingBox();
  await admin.getByLabel("Texto da marcação").pressSequentially("Letra F de frente");
  await admin.keyboard.press("Enter");
  /** O retângulo de tinta da faixa do texto, em frações do palco. */
  const span = (page) =>
    page.evaluate(() => {
      const c = document.querySelector("[data-turma-marks]");
      const [top, h] = [Math.round(c.height * 0.55), Math.round(c.height * 0.1)];
      const d = c.getContext("2d").getImageData(0, top, c.width, h).data;
      const cols = [];
      for (let x = 0; x < c.width; x++) for (let y = 0; y < h; y++) if (d[(y * c.width + x) * 4 + 3] > 100) { cols.push(x / c.width); break; }
      return [cols[0], cols.at(-1)];
    });
  await ana.waitForTimeout(600);
  const [mine, hers] = [await span(admin), await span(ana)];
  check("texto: começa onde cliquei e, para ela, fica do outro lado", Math.abs(typing.x - cam.x - cam.width * 0.1) < 4 && Math.abs(mine[0] - 0.1) < 0.01 && Math.abs(1 - mine[1] - hers[0]) < 0.01 && Math.abs(1 - mine[0] - hers[1]) < 0.01, JSON.stringify([mine, hers]));
  await admin.keyboard.press("v");
  await drag(admin, 0.15, 0.6, 0.35, 0.6);
  await ana.waitForTimeout(600);
  const [mine2, hers2] = [await span(admin), await span(ana)];
  check("mover acompanha o mouse", Math.abs(mine2[0] - mine[0] - 0.2) < 0.01 && Math.abs(hers[0] - hers2[0] - 0.2) < 0.01, JSON.stringify([mine2, hers2]));
  await admin.screenshot({ path: join(OUT, "espelho-admin.png") });
  await ana.screenshot({ path: join(OUT, "espelho-ana.png") });
  await admin.keyboard.press("Delete");
  await admin.keyboard.press("p");
  for (let i = 0; i < 3; i++) await admin.keyboard.press("Control+z");
  await admin.keyboard.press("Control+z");
  check("Ctrl+Z desfaz para todos", (await cleared(admin)) && (await cleared(ana)));
  await admin.keyboard.press("Control+y");
  check("Ctrl+Y refaz", await until(ana, 0.6, 0.3, orange));

  console.log("— Ferramentas, apresentando —");
  await admin.evaluate(() => {
    const cv = Object.assign(document.createElement("canvas"), { width: 1280, height: 720 });
    const g = cv.getContext("2d");
    setInterval(() => ((g.fillStyle = "#123456"), g.fillRect(0, 0, 1280, 720)), 50);
    return window.__turmaQA.startScreen(cv.captureStream(20));
  });
  await seen(ana.locator("[data-turma-screen]"));
  check("começar a apresentar não apaga o que estava marcado", (await until(ana, 0.6, 0.3, orange)) && (await until(admin, 0.6, 0.3, orange)));
  await button(admin, "Limpar tudo").click();
  check("limpar tudo", await cleared(ana));
  await admin.keyboard.press("r");
  await drag(admin, 0.1, 0.1, 0.3, 0.3);
  check("retângulo: borda pintada, miolo vazio", (await until(ana, 0.2, 0.1, orange)) && empty(await ink(ana, 0.2, 0.2)));
  await button(admin, "Círculo cheio").click();
  await drag(admin, 0.4, 0.1, 0.5, 0.3);
  check("círculo cheio", (await until(ana, 0.45, 0.2, orange)) && empty(await ink(ana, 0.405, 0.11)));
  await admin.keyboard.press("a");
  await drag(admin, 0.1, 0.5, 0.4, 0.5);
  check("seta", (await until(ana, 0.2, 0.5, orange)) && (await until(ana, 0.392, 0.5, orange)));
  await button(admin, "Marca-texto").click();
  await drag(admin, 0.1, 0.6, 0.4, 0.6);
  check("marca-texto deixa ver o que está embaixo", await until(ana, 0.3, 0.6, (c) => c[3] > 60 && c[3] < 120));
  await admin.keyboard.press("t");
  const b = await admin.locator("[data-turma-marks]").first().boundingBox();
  await admin.mouse.click(b.x + b.width * 0.1, b.y + b.height * 0.75);
  await admin.getByLabel("Texto da marcação").pressSequentially("Reparem aqui, vapt");
  await admin.keyboard.press("Enter");
  const textInk = (page) =>
    page.evaluate(() => {
      const c = document.querySelector("[data-turma-marks]");
      const d = c.getContext("2d").getImageData(c.width * 0.1, c.height * 0.7, c.width * 0.2, c.height * 0.1).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) n += d[i] > 100;
      return n / (d.length / 4);
    });
  await ana.waitForTimeout(600);
  const [mineText, herText] = [await textInk(admin), await textInk(ana)];
  check("texto, com letras que também são atalhos", mineText > 0.02 && Math.abs(mineText - herText) < 0.03, `${mineText} ${herText}`);
  check("escrever não troca de ferramenta", (await button(admin, "Texto (T)").getAttribute("aria-pressed")) === "true");

  await admin.keyboard.press("v");
  await drag(admin, 0.45, 0.2, 0.65, 0.2);
  check("mover leva a forma para todos", (await until(ana, 0.65, 0.2, orange)) && (await until(ana, 0.45, 0.2, empty)));
  await button(admin, "Duplicar").click();
  await admin.keyboard.press("Delete");
  check("duplicar e apagar a cópia deixam a original", (await until(ana, 0.65, 0.2, orange)) && (await until(ana, 0.71, 0.24, empty)));
  await admin.keyboard.press("e");
  await drag(admin, 0.2, 0.45, 0.2, 0.55);
  check("a borracha tira só o que toca", (await until(ana, 0.3, 0.5, empty)) && painted(await ink(ana, 0.3, 0.6)));

  console.log("— Colar imagem —");
  await admin.evaluate(() => document.activeElement?.blur());
  await pasteImage(admin, "#00cc44");
  const green = near(0, 204, 68);
  check("Ctrl+V põe a imagem no palco, para todos", (await until(admin, 0.5, 0.5, green)) && (await until(ana, 0.5, 0.5, green)));
  await button(admin, "Mostrar mensagens").click();
  await admin.getByLabel("Sua mensagem").click();
  await pasteImage(admin, "#cc0000");
  check("com o cursor na mensagem, a imagem vai para o chat", (await seen(admin.locator("[data-chat-waiting]"), 4000)) && green(await ink(admin, 0.5, 0.5)));
  await admin.getByRole("button", { name: /^Tirar print/ }).click();
  await admin.getByLabel("Sua mensagem").fill("");
  await button(admin, "Esconder mensagens").click();

  console.log("— Quem chega depois —");
  const lucas = await enter(`#s=${key}`, "Lucas", { width: 390, height: 844 });
  await seen(lucas.locator("[data-turma-screen]"), 20000);
  check("recebe o que já estava marcado, com a imagem", (await until(lucas, 0.65, 0.2, orange, 10000)) && (await until(lucas, 0.5, 0.5, green, 10000)) && painted(await ink(lucas, 0.3, 0.6)));
  check("sem duplicar nada para quem já estava", (await ink(ana, 0.3, 0.6))[3] < 120, String(await ink(ana, 0.3, 0.6)));

  console.log("— Convidado não desenha —");
  const selo = createHash("sha256").update(`meet-app:selo:${key}`).digest("hex");
  await ana.evaluate(async (selo) => {
    const passos = [{ set: { id: "falso", kind: "rectFull", color: "#ff00ff", width: 4, p: [1500, 100, 1800, 300] } }];
    await window.__turmaQA.room().localParticipant.publishData(new TextEncoder().encode(JSON.stringify({ selo, passos })), { reliable: true, topic: "marcas" });
  }, selo);
  await admin.waitForTimeout(1500);
  check("nem por fora da página", empty(await ink(admin, 0.86, 0.18)) && empty(await ink(lucas, 0.86, 0.18)));

  console.log("— Gravação —");
  await admin.evaluate(() => {
    window.showSaveFilePicker = async (o) => (window.__f = await (await navigator.storage.getDirectory()).getFileHandle(o.suggestedName, { create: true }));
  });
  await button(admin, "Gravar a reunião no meu computador").click();
  await admin.waitForTimeout(3000);
  await button(admin, "Parar de gravar").click();
  await seen(admin.getByText("Gravação salva"), 15000);
  const dl = admin.waitForEvent("download");
  await admin.evaluate(async () => Object.assign(document.createElement("a"), { href: URL.createObjectURL(await window.__f.getFile()), download: "g.mp4" }).click());
  const file = join(OUT, "marcador.mp4");
  await (await dl).saveAs(file);
  const raw = execFileSync("ffmpeg", ["-v", "error", "-ss", "2", "-i", file, "-frames:v", "1", "-vf", "scale=960:540,format=rgb24", "-f", "rawvideo", "-"], { maxBuffer: 1e8 });
  const px = (x, y) => [...raw.subarray((Math.floor(540 * y) * 960 + Math.floor(960 * x)) * 3).subarray(0, 3), 255];
  check("as marcações entram no vídeo, no mesmo lugar", orange(px(0.65, 0.2)) && green(px(0.5, 0.5)) && near(18, 52, 86)(px(0.8, 0.1)), JSON.stringify([px(0.65, 0.2), px(0.5, 0.5), px(0.8, 0.1)]));

  console.log("— Queda do admin —");
  await admin.evaluate(() => window.__turmaQA.room().simulateScenario("full-reconnect"));
  await admin.waitForTimeout(7000);
  check("as marcações continuam para todos", (await until(admin, 0.65, 0.2, orange)) && (await until(ana, 0.65, 0.2, orange, 10000)) && (await until(lucas, 0.5, 0.5, green, 10000)));

  console.log("— Tela cheia —");
  await admin.locator('main[data-turma-state="connected"]').waitFor({ timeout: 20000 });
  await button(admin, "Tela cheia").click();
  await admin.waitForTimeout(800);
  await admin.keyboard.press("p");
  await drag(admin, 0.3, 0.9, 0.7, 0.9, 30);
  check("desenha até embaixo, onde ficam os botões", (await until(admin, 0.5, 0.9, orange)) && (await until(ana, 0.5, 0.9, orange)));
  await admin.screenshot({ path: join(OUT, "tela-cheia.png") });
  await button(admin, "Sair da tela cheia").click();
  await admin.waitForTimeout(500);
  await admin.screenshot({ path: join(OUT, "admin.png") });
  await ana.screenshot({ path: join(OUT, "convidada.png") });

  console.log("— Laser —");
  await button(admin, "Limpar tudo").click();
  await button(admin, "Ponteiro laser").click();
  const box = await admin.locator("[data-turma-marks]").first().boundingBox();
  await admin.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.4);
  await admin.mouse.down();
  let laser = false;
  for (let i = 0; i < 40 && !laser; i++) {
    await admin.mouse.move(box.x + box.width * (0.3 + (i % 10) * 0.01), box.y + box.height * 0.4);
    laser = !(await blank(ana));
  }
  await admin.mouse.up();
  check("o laser aparece e some sozinho", laser && (await cleared(ana, 3000)));

  console.log("— Fechar apaga tudo —");
  await admin.keyboard.press("p");
  await drag(admin, 0.2, 0.3, 0.6, 0.3);
  await until(ana, 0.4, 0.3, orange);
  await button(admin, "Fechar o marcador e apagar tudo (Alt+M)").click();
  check("some para todos na hora", (await cleared(admin)) && (await cleared(ana)) && (await cleared(lucas)));
  await button(admin, "Marcar a tela (Alt+M)").click();
  await admin.keyboard.press("Control+z");
  await admin.waitForTimeout(500);
  check("e Ctrl+Z não traz de volta", (await blank(admin)) && (await blank(ana)));

  console.log("— Celular —");
  await admin.setViewportSize({ width: 390, height: 844 });
  await admin.waitForTimeout(500);
  const wide = await admin.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const m = await menu(admin).boundingBox();
  const stage = await admin.locator("[data-turma-screen]").boundingBox();
  check("no celular em pé o menu cabe e não cobre o palco", wide && m.x >= 0 && m.x + m.width <= 390 && (m.y >= stage.y + stage.height || m.y + m.height <= stage.y), JSON.stringify([m, stage]));
  await admin.screenshot({ path: join(OUT, "celular.png") });
  console.log("  imagens em", OUT);
} catch (err) {
  check("roteiro completo", false, String(err));
} finally {
  await api(`/api/rooms/${roomId}/end`, { method: "POST", body: { token: hostToken } });
  await browser.close();
}
summary("Marcador de tela");
