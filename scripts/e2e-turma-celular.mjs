// Celular do convidado: em pé, deitado, com tela apresentada e em tela cheia.
// O admin (ou a tela dele) tem de ser sempre a maior imagem e caber inteira na janela.
//   BASE_URL=https://... node scripts/e2e-turma-celular.mjs      FOTO=prefixo salva as telas
import { randomBytes } from "node:crypto";
import { chromium, devices } from "playwright";
import { api, check, createRoomViaDb, loadEnv, summary } from "../tests/_helpers.mjs";

loadEnv();
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
await api("/api/rooms/acorda");
const { roomId, hostToken } = await createRoomViaDb(null, { turma: true });
const key = randomBytes(32).toString("hex");
const browser = await chromium.launch({
  channel: process.env.CANAL || undefined,
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream=fps=10", "--autoplay-policy=no-user-gesture-required"],
});
async function enter(name, hash, options) {
  const page = await (await browser.newContext({ permissions: ["camera", "microphone"], ...options })).newPage();
  await page.goto(`${BASE}/sala/${roomId}${hash}`);
  await page.getByPlaceholder("Como os outros vão te ver").fill(name);
  await page.locator("button:enabled", { hasText: "Entrar na reunião" }).click({ timeout: 20000 });
  await page.locator('main[data-turma-state="connected"]').waitFor({ timeout: 30000 });
  return page;
}
const PC = { viewport: { width: 1280, height: 800 } };
const seen = (loc, ms = 10000) => loc.waitFor({ timeout: ms }).then(() => true, () => false);

try {
  const admin = await enter("Ary", `#k=${hostToken}&s=${key}`, PC);
  await enter("Lucas", `#s=${key}`, PC);
  const cel = await enter("Convidado", `#s=${key}`, devices["Pixel 7"]);
  await cel.locator('[data-turma-count="3"]').waitFor({ timeout: 15000 });
  await cel.locator("[data-professor] video").waitFor({ timeout: 15000 });

  const look = async (label, width, height) => {
    await cel.setViewportSize({ width, height });
    await cel.waitForTimeout(1000);
    if (process.env.FOTO) await cel.screenshot({ path: `${process.env.FOTO}-${label}.png` });
    return cel.evaluate(() => {
      const box = (el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, w: Math.round(r.width), h: Math.round(r.height), inside: r.x >= -1 && r.y >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 };
      };
      const stage = document.querySelector("[data-turma-screen]") ?? document.querySelector("[data-professor]");
      return {
        stage: box(stage),
        others: [...document.querySelectorAll("[data-turma-tile]")].filter((e) => e !== stage).map(box),
        buttons: [...document.querySelectorAll('nav[aria-label="Controles"] button')].map(box),
        sideways: document.documentElement.scrollWidth > innerWidth,
      };
    });
  };
  const covers = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const fits = (label, m, height, share) => {
    const text = `${m.stage.w}x${m.stage.h}`;
    check(`${label}: o admin é a maior imagem (${text})`, m.stage.inside && m.others.every((o) => o.w < m.stage.w) && m.stage.h >= height * share, JSON.stringify(m));
    check(`${label}: botões à vista, fora da imagem e sem rolagem lateral`, !m.sideways && m.buttons.every((b) => b.inside && !covers(b, m.stage)), JSON.stringify(m.buttons));
  };

  console.log("— Câmera do admin —");
  fits("em pé", await look("pe", 412, 839), 839, 0.25);
  fits("deitado", await look("deitado", 839, 370), 370, 0.9);
  fits("deitado, celular pequeno", await look("pequeno", 568, 300), 300, 0.9);

  console.log("— Tela apresentada —");
  await admin.evaluate(() => {
    const c = Object.assign(document.createElement("canvas"), { width: 1920, height: 1080 });
    const x = c.getContext("2d");
    setInterval(() => {
      x.fillStyle = "#fff";
      x.fillRect(0, 0, 1920, 1080);
      x.fillStyle = "#111";
      x.font = "60px sans-serif";
      for (let i = 0; i < 16; i++) x.fillText(`Linha ${i} da apresentação ${Date.now()}`, 60, 80 + i * 62);
    }, 100);
    return window.__turmaQA.startScreen(c.captureStream(10));
  });
  await cel.locator("[data-turma-screen] > video").waitFor({ timeout: 15000 });
  // A webcam do admin mora dentro da apresentação, no canto inferior direito, como na gravação.
  const corner = async (page, label) => {
    const m = await page.evaluate(() => {
      const s = document.querySelector("[data-turma-screen]").getBoundingClientRect();
      const w = document.querySelector("[data-turma-webcam] [data-turma-tile]")?.getBoundingClientRect();
      return w && { alto: w.height / w.width, raio: getComputedStyle(document.querySelector("[data-turma-webcam] [data-turma-tile]")).borderRadius, largura: w.width / s.width, direita: (s.right - w.right) / s.width, baixo: (s.bottom - w.bottom) / s.height, video: Boolean(document.querySelector("[data-turma-webcam] video")?.videoWidth), copias: document.querySelectorAll("[data-professor]").length };
    });
    const near = (v, want) => Math.abs(v - want) < 0.01;
    check(`${label}: webcam do admin num círculo dentro da apresentação, embaixo à direita`, Boolean(m) && near(m.largura, 0.1125) && near(m.alto, 1) && parseFloat(m.raio) > 100 && near(m.direita, 0.0125) && near(m.baixo, 0.022) && m.video && m.copias === 1, JSON.stringify(m));
  };
  fits("tela, deitado", await look("tela-deitado", 839, 370), 370, 0.9);
  await corner(cel, "deitado");
  fits("tela, em pé", await look("tela-pe", 412, 839), 839, 0.25);
  await corner(cel, "em pé");
  await corner(admin, "no computador do admin");
  if (process.env.FOTO) await admin.screenshot({ path: `${process.env.FOTO}-admin.png` });

  console.log("— Tela cheia —");
  await cel.setViewportSize({ width: 839, height: 370 });
  await cel.getByRole("button", { name: "Tela cheia" }).click();
  const whole = async () => {
    const m = await look("cheia", 839, 370);
    return m.stage.inside && m.stage.h === 370 && m.stage.w >= 656 ? true : JSON.stringify(m.stage);
  };
  const full = await whole();
  check("a tela apresentada ocupa a altura inteira", full === true, String(full));
  await corner(cel, "tela cheia");
  const fit = await cel.locator("[data-turma-screen] > video").evaluate((v) => getComputedStyle(v).objectFit);
  check("sem cortar as bordas", fit === "contain", fit);
  const controls = cel.locator("[data-turma-full-controls]");
  await cel.waitForTimeout(3500);
  const faded = () => controls.evaluate((e) => getComputedStyle(e).opacity);
  check("os botões somem sozinhos", (await faded()) === "0", await faded());
  await cel.touchscreen.tap(400, 100);
  await cel.waitForTimeout(400);
  check("um toque traz os botões de volta", (await faded()) === "1", await faded());
  await controls.getByRole("button", { name: "Levantar a mão" }).click();
  check("dá para levantar a mão sem sair", await seen(admin.locator('[data-turma-hands="1"]')));
  await cel.touchscreen.tap(400, 100);
  await controls.getByRole("button", { name: "Sair da tela cheia" }).click();
  check("sai pelo ✕", await seen(cel.getByRole("button", { name: "Tela cheia", exact: true })));
  await admin.evaluate(() => window.__turmaQA.stopScreen());
  await cel.locator("[data-turma-screen]").waitFor({ state: "detached", timeout: 10000 });
  await cel.getByRole("button", { name: "Tela cheia", exact: true }).click();
  check("sem apresentação, a câmera do admin cobre a janela", (await whole()) === true);
  await cel.keyboard.press("Escape");
  check("sai pelo ESC", await seen(cel.getByRole("button", { name: "Tela cheia", exact: true })));
  await admin.getByRole("button", { name: "Tela cheia", exact: true }).click();
  await admin.waitForTimeout(800);
  const own = await admin.evaluate(() => {
    const r = document.querySelector("[data-professor]").getBoundingClientRect();
    return r.width === innerWidth && r.height === innerHeight;
  });
  check("admin também tem tela cheia, com o Gravar à mão", own && (await admin.locator("[data-turma-full-controls]").getByRole("button", { name: "Gravar a reunião" }).isVisible()));
  await admin.locator("[data-turma-full-controls]").getByRole("button", { name: "Sair da tela cheia" }).click();
  check("e sai pelo ✕", await seen(admin.getByRole("button", { name: "Tela cheia", exact: true })));
} catch (err) {
  check("roteiro completo", false, String(err));
} finally {
  await api(`/api/rooms/${roomId}/end`, { method: "POST", body: { token: hostToken } });
  await browser.close();
}
summary("Turma no celular");
