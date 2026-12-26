// Mensagens por cima do palco: a imagem não encolhe, a webcam não é coberta, funciona em tela
// cheia, e quem apresenta lê numa coluna à direita. FOTO=caminho guarda as telas.
//   BASE_URL=https://... node scripts/e2e-turma-chat.mjs
import { randomBytes } from "node:crypto";
import { chromium } from "playwright";
import { api, check, createRoomViaDb, loadEnv, summary } from "../tests/_helpers.mjs";

loadEnv();
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
await api("/api/rooms/acorda");
const { roomId, hostToken } = await createRoomViaDb(null, { turma: true });
const key = randomBytes(32).toString("hex");
const browser = await chromium.launch({
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream=fps=10", "--autoplay-policy=no-user-gesture-required"],
});
async function enter(name, hash, options = { viewport: { width: 1280, height: 800 } }) {
  const page = await (await browser.newContext({ permissions: ["camera", "microphone"], ...options })).newPage();
  page.on("dialog", (d) => void d.accept());
  await page.goto(`${BASE}/sala/${roomId}${hash}`);
  await page.getByPlaceholder("Como os outros vão te ver").fill(name);
  await page.locator("button:enabled", { hasText: "Entrar na reunião" }).click({ timeout: 20000 });
  await page.locator('main[data-turma-state="connected"]').waitFor({ timeout: 40000 });
  await page.locator("[data-professor] video").first().waitFor({ timeout: 20000 });
  return page;
}
const boxes = (page) =>
  page.evaluate(() => {
    const r = (q) => {
      const b = document.querySelector(q)?.getBoundingClientRect();
      return b && { x: b.left, y: b.top, r: b.right, b: b.bottom, w: Math.round(b.width), h: Math.round(b.height) };
    };
    const chat = document.querySelector("[data-turma-chat]");
    return {
      stage: r("[data-turma-screen]") ?? r("[data-professor]"),
      chat: r("[data-turma-chat]"),
      field: r('[aria-label="Sua mensagem"]'),
      webcam: r("[data-turma-webcam] [data-turma-tile]"),
      place: chat?.getAttribute("data-turma-chat"),
      vw: innerWidth,
      vh: innerHeight,
      wide: document.documentElement.scrollWidth,
    };
  });
const inside = (a, b) => a.x >= b.x - 1 && a.y >= b.y - 1 && a.r <= b.r + 1 && a.b <= b.b + 1;
const apart = (a, b) => a.r <= b.x + 1 || b.r <= a.x + 1 || a.b <= b.y + 1 || b.b <= a.y + 1;
/** Em tela cheia os botões somem com o mouse parado: mexer nele antes, como uma pessoa. */
const open = async (page) => {
  const { width, height } = page.viewportSize();
  await page.mouse.move(width / 3, height / 4);
  await page.mouse.move(width / 3 + 20, height / 4);
  await page.getByRole("button", { name: "Mostrar mensagens" }).click();
};
const close = (page) => page.getByRole("button", { name: "Esconder mensagens" }).click();
const photo = (page, name) => (process.env.FOTO ? page.screenshot({ path: `${process.env.FOTO}-${name}.png` }) : null);
/** Abre o chat e confere que ele cobre só o rodapé do palco. */
async function footer(page, label) {
  const before = await boxes(page);
  await open(page);
  await page.locator("[data-turma-chat]").waitFor();
  const m = await boxes(page);
  const ok = m.place === "rodape" && m.stage.w === before.stage.w && m.stage.h === before.stage.h && inside(m.chat, m.stage) && m.chat.y > m.stage.y + m.stage.h * 0.3 && m.field.b <= m.vh && m.wide <= m.vw;
  check(`${label}: no rodapé do palco, que não encolhe`, ok, JSON.stringify(m));
  if (m.webcam) check(`${label}: não cobre a webcam`, apart(m.chat, m.webcam), JSON.stringify(m));
}
const say = async (page, text) => {
  await page.getByLabel("Sua mensagem").fill(text);
  await page.keyboard.press("Enter");
};
const reads = (page, text) => page.locator("[data-turma-msg]", { hasText: text }).waitFor({ timeout: 8000 }).then(() => true, () => false);

try {
  const phone = { viewport: { width: 839, height: 370 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
  const [admin, ana, cel] = await Promise.all([
    enter("Ary", `#k=${hostToken}&s=${key}`),
    enter("Ana", `#s=${key}`),
    enter("Lucas", `#s=${key}`, phone),
  ]);
  console.log("— Câmera do admin no palco —");
  await footer(ana, "computador");
  await footer(cel, "celular deitado");
  await footer(admin, "admin");
  for (let i = 0; i < 14; i++) await say(admin, `Linha ${i}`);
  await admin.waitForTimeout(500);
  const tall = await boxes(admin);
  const list = await admin.locator("[data-turma-chat] ul").evaluate((u) => ({ rola: u.scrollHeight > u.clientHeight + 20, fim: u.scrollHeight - u.scrollTop - u.clientHeight < 24 }));
  check("admin no PC: chat cheio não passa de 40% do palco e rola", tall.chat.h <= tall.stage.h * 0.4 && list.rola && list.fim, JSON.stringify([tall.chat, tall.stage, list]));
  await photo(admin, "admin-cheio");
  await say(ana, "Boa noite! O som está ótimo.");
  await say(cel, "@admin Vai ficar gravado?");
  await say(admin, "Vai sim, mando o link depois.");
  check("todos leem todos", (await reads(admin, "Vai ficar gravado?")) && (await reads(ana, "mando o link")) && (await reads(cel, "Boa noite!")));
  await photo(ana, "camera");
  await photo(cel, "deitado");

  await ana.getByRole("button", { name: "Tela cheia" }).click();
  await ana.waitForTimeout(600);
  const f = await boxes(ana);
  check("em tela cheia continua no rodapé", inside(f.chat, f.stage) && f.chat.b > f.vh * 0.8, JSON.stringify(f));
  await say(ana, "@admin Escrevendo em tela cheia");
  check("dá para escrever sem sair da tela cheia", (await reads(admin, "Escrevendo em tela cheia")) && (await ana.locator("[data-turma-full]").count()) === 1);
  await ana.mouse.move(400, 200);
  await close(ana);
  check("e esconder pelos controles dela", (await ana.locator("[data-turma-chat]").count()) === 0);

  await cel.setViewportSize({ width: 412, height: 839 });
  await cel.waitForTimeout(500);
  const up = await boxes(cel);
  check("celular em pé: logo abaixo do palco, sem cobrir", up.chat.y >= up.stage.b && up.chat.y - up.stage.b < 40 && up.field.b <= up.vh && up.wide <= up.vw, JSON.stringify(up));
  await photo(cel, "pe");
  await cel.setViewportSize({ width: 839, height: 370 });
  await close(cel);

  console.log("— Tela apresentada —");
  await admin.evaluate(() => {
    const c = Object.assign(document.createElement("canvas"), { width: 1920, height: 1080 });
    const x = c.getContext("2d");
    setInterval(() => {
      x.fillStyle = "#fff";
      x.fillRect(0, 0, 1920, 1080);
      x.fillStyle = "#111";
      x.font = "56px sans-serif";
      for (let l = 0; l < 16; l++) x.fillText(`Linha ${l} da apresentação ${Date.now()}`, 60, 80 + l * 62);
    }, 100);
    return window.__turmaQA.startScreen(c.captureStream(10));
  });
  for (const p of [admin, ana, cel]) await p.locator("[data-turma-webcam] video").waitFor({ timeout: 15000 });
  const s = await boxes(admin);
  check("quem apresenta lê numa coluna à direita", s.place === "lateral" && s.chat.x >= s.stage.r && Math.abs(s.chat.h - s.stage.h) <= 2 && s.chat.r <= s.vw && s.wide <= s.vw, JSON.stringify(s));
  await photo(admin, "lateral");
  await close(admin);
  const wide = await boxes(admin);
  check("fechou a coluna, a tela volta ao tamanho cheio", !wide.chat && wide.stage.w >= s.stage.w, JSON.stringify(wide));
  await open(admin);
  await admin.getByRole("button", { name: "Tela cheia" }).click();
  await admin.waitForTimeout(600);
  const af = await boxes(admin);
  check("coluna também em tela cheia, sem cobrir a apresentação", af.chat.x >= af.stage.r - 1 && af.chat.r <= af.vw + 1, JSON.stringify(af));
  await photo(admin, "lateral-cheia");
  await footer(ana, "convidada em tela cheia, com apresentação");
  await photo(ana, "tela-cheia");
  await footer(cel, "celular deitado, com apresentação");
  await photo(cel, "tela-deitado");
} catch (err) {
  check("roteiro completo", false, String(err));
} finally {
  await api(`/api/rooms/${roomId}/end`, { method: "POST", body: { token: hostToken } });
  await browser.close();
}
summary("Mensagens por cima do palco");
