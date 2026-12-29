// Fila das mãos levantadas, botões de tamanho fixo e cor do cronômetro.
//   BASE_URL=https://... node scripts/e2e-turma-fila.mjs
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { api, check, createRoomViaDb, loadEnv, summary } from "../tests/_helpers.mjs";

loadEnv();
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = process.env.SAIDA ?? mkdtempSync(join(tmpdir(), "fila-"));
await api("/api/rooms/acorda");
const { roomId, hostToken } = await createRoomViaDb(null, { turma: true });
const key = randomBytes(32).toString("hex");
const browser = await chromium.launch({
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream=fps=5", "--autoplay-policy=no-user-gesture-required"],
});
const button = (page, name) => page.getByRole("button", { name, exact: true });
/** `slow`: relógio do aparelho atrasado, em ms. */
async function enter(name, hash, slow = 0) {
  const context = await browser.newContext({ permissions: ["camera", "microphone", "clipboard-read", "clipboard-write"], viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on("dialog", (d) => void d.accept());
  if (slow) await page.addInitScript((ms) => { const now = Date.now; Date.now = () => now() - ms; }, slow);
  await page.goto(`${BASE}/sala/${roomId}${hash}`);
  await page.getByPlaceholder("Como os outros vão te ver").fill(name);
  await page.locator("button:enabled", { hasText: "Entrar na reunião" }).click({ timeout: 20000 });
  await page.locator('main[data-turma-state="connected"]').waitFor({ timeout: 40000 });
  return page;
}
/** A fila como a página a mostra: "Ana1 Bia2". */
const queue = (page) =>
  page.locator('section[aria-label="Convidados"] [data-turma-tile]').evaluateAll((l) =>
    l.flatMap((t) => {
      const turn = t.querySelector("[data-turma-turn]");
      return turn ? [`${t.querySelector(".truncate").textContent.trim()}${turn.textContent.replace(/\D/g, "")}`] : [];
    }).join(" "),
  );
async function all(pages, want) {
  let got = [];
  for (let i = 0; i < 40; i++) {
    got = await Promise.all(pages.map(queue));
    if (got.every((g) => g === want)) return [true];
    await pages[0].waitForTimeout(200);
  }
  return [false, `quero "${want}", veio ${JSON.stringify(got)}`];
}
const up = (page) => button(page, "Levantar a mão").click();
const down = (page) => button(page, "Abaixar a mão").click();

try {
  const admin = await enter("Professora", `#k=${hostToken}&s=${key}`);
  const ana = await enter("Ana", `#s=${key}`);
  const bia = await enter("Bia", `#s=${key}`, 10 * 60 * 1000);
  const everyone = [admin, ana, bia];
  await admin.locator('[data-turma-count="3"]').waitFor({ timeout: 15000 });

  console.log("— Fila —");
  check("sem mão levantada, nenhum número", ...(await all(everyone, "")));
  await up(ana);
  check("a primeira é a 1", ...(await all(everyone, "Ana1")));
  await up(bia);
  check("a segunda é a 2, mesmo com o relógio 10 minutos atrasado", ...(await all(everyone, "Ana1 Bia2")));
  const tile = admin.locator('section[aria-label="Convidados"] [data-turma-tile]').first();
  const over = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  for (const width of [1280, 390]) {
    await admin.setViewportSize({ width, height: 800 });
    await admin.waitForTimeout(300);
    const badge = await tile.locator("[data-turma-turn]").boundingBox();
    const others = await tile.locator("button, .truncate").evaluateAll((l) => l.map((e) => e.getBoundingClientRect().toJSON()));
    check(`${width} px: o número não cobre o nome nem os botões`, !others.some((o) => over(badge, o)), JSON.stringify([badge, others]));
    await tile.screenshot({ path: join(OUT, `miniatura-${width}.png`) });
  }
  await admin.setViewportSize({ width: 1280, height: 800 });
  await down(ana);
  check("a primeira abaixou: a segunda avança", ...(await all(everyone, "Bia1")));
  await up(ana);
  check("levantou de novo: vai para o fim", ...(await all(everyone, "Bia1 Ana2")));
  check("o contador do admin continua", (await admin.locator('[data-turma-hands="2"]').count()) === 1);
  await admin.screenshot({ path: join(OUT, "fila.png") });

  console.log("— Botões —");
  await admin.evaluate(() => (window.showSaveFilePicker = async (o) => (await navigator.storage.getDirectory()).getFileHandle(o.suggestedName, { create: true })));
  const places = () =>
    admin.locator('nav[aria-label="Controles"] button, header button, section[aria-label="Convidados"] button').evaluateAll((l) =>
      l.map((b) => { const r = b.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10).join(); }),
    );
  const steady = async (first, second) => {
    const before = await places();
    await button(admin, first).click();
    await button(admin, second).waitFor({ timeout: 15000 });
    await admin.waitForTimeout(500);
    const after = await places();
    const moved = before.filter((p, i) => p !== after[i]).length + Math.abs(before.length - after.length);
    check(`"${first}": nenhum botão muda de tamanho nem de lugar`, moved === 0, `${moved} mudaram`);
  };
  await steady("Gravar a reunião no meu computador", "Parar de gravar");
  await steady("Parar de gravar", "Gravar a reunião no meu computador");
  await steady("Mutar todos", "Liberar microfones");
  await steady("Liberar microfones", "Mutar todos");
  await steady("Travar chat", "Liberar chat");
  await steady("Liberar chat", "Travar chat");
  await steady("Trancar a entrada", "Abrir a entrada");
  await steady("Abrir a entrada", "Trancar a entrada");
  await steady("Copiar link dos convidados", "Copiado!");
  await button(admin, "Copiar link dos convidados").waitFor({ timeout: 5000 });
  await steady("Iniciar o cronômetro", "Parar e zerar o cronômetro");
  await steady("Desligar minha câmera", "Ligar minha câmera");
  const nav = () => admin.locator('nav[aria-label="Controles"] button').evaluateAll((l) => l.map((b) => { const r = b.getBoundingClientRect(); return `${r.x},${r.width}`; }).join());
  const wide = await nav();
  await button(admin, "Ocultar convidados").click();
  await button(admin, "Mostrar convidados").waitFor();
  check('"Ocultar convidados": a fila de botões não se mexe', (await nav()) === wide);

  console.log("— Cronômetro —");
  const look = await admin.getByRole("timer").filter({ visible: true }).first().evaluate((el) => {
    const s = getComputedStyle(el);
    const c = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
    c.fillStyle = s.color;
    c.fillRect(0, 0, 1, 1);
    return { weight: Number(s.fontWeight), rgb: [...c.getImageData(0, 0, 1, 1).data].slice(0, 3) };
  });
  check("verde e negrito", look.weight >= 700 && look.rgb[1] > look.rgb[0] + 40 && look.rgb[1] > look.rgb[2] + 40, JSON.stringify(look));
  await admin.screenshot({ path: join(OUT, "botoes.png") });
  console.log("  telas em", OUT);
} catch (err) {
  check("roteiro completo", false, String(err));
} finally {
  await api(`/api/rooms/${roomId}/end`, { method: "POST", body: { token: hostToken } });
  await browser.close();
}
summary("Fila, botões e cronômetro");
