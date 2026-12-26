// @admin no grupo: o admin só recebe do convidado o que veio marcado; o resto fica entre os convidados.
// Uso: BASE_URL=... node scripts/e2e-turma-marca.mjs   (FOTO=caminho guarda imagens)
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
async function enter(name, hash, viewport = { width: 1280, height: 800 }) {
  const page = await (await browser.newContext({ permissions: ["camera", "microphone"], viewport })).newPage();
  page.on("dialog", (d) => void d.accept());
  await page.goto(`${BASE}/sala/${roomId}${hash}`);
  await page.getByPlaceholder("Como os outros vão te ver").fill(name);
  await page.locator("button:enabled", { hasText: "Entrar na reunião" }).click({ timeout: 20000 });
  await page.locator('main[data-turma-state="connected"]').waitFor({ timeout: 40000 });
  return page;
}
const field = (page) => page.getByLabel("Sua mensagem");
const say = async (page, text) => {
  await field(page).fill(text);
  await page.keyboard.press("Enter");
};
const seen = (loc, timeout = 8000) => loc.first().waitFor({ timeout }).then(() => true, () => false);
const msg = (page, text) => page.locator("[data-turma-msg]", { hasText: text });
const caption = (page, text) => page.locator("[data-turma-caption]", { hasText: text });
const attach = (page, name) => page.locator("[data-chat-file]").setInputFiles({ name, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 teste") });

try {
  const [admin, ana, bia] = await Promise.all([
    enter("Ary", `#k=${hostToken}&s=${key}`),
    enter("Ana", `#s=${key}`),
    enter("Bia", `#s=${key}`, { width: 412, height: 839 }),
  ]);
  await admin.locator('[data-turma-count="3"]').waitFor({ timeout: 15000 });
  for (const p of [ana, bia]) await p.getByRole("button", { name: "Mostrar mensagens" }).click();

  // Conta tudo o que chega ao navegador do admin, apareça ou não na tela.
  await admin.evaluate(() => {
    window.__chegou = 0;
    window.__turmaQA.room().engine.on("dataPacketReceived", (p) => p.value?.case !== "speaker" && window.__chegou++);
  });
  const arrived = () => admin.evaluate(() => window.__chegou);

  await say(ana, "Alguém anotou a data?");
  await attach(ana, "rascunho.pdf");
  check("sem @admin: os outros convidados recebem mensagem e arquivo", (await seen(msg(bia, "Alguém anotou a data?"))) && (await seen(msg(bia, "rascunho.pdf"))));
  check("e quem mandou é avisado de que o admin não recebe", (await ana.locator("[data-turma-guests-only]").count()) === 2);

  await admin.waitForTimeout(1000);
  const quiet = await arrived();
  check("nada disso chega nem ao navegador do admin", quiet === 0, `${quiet} pacotes`);

  const mark = ana.getByRole("button", { name: "@admin", exact: true });
  await mark.click();
  check("o botão @admin marca e deixa o cursor no campo", (await field(ana).inputValue()) === "@admin " && (await field(ana).evaluate((el) => el === document.activeElement)));
  await ana.keyboard.press("Enter");
  check("só a marca, sem texto, não é enviada", (await seen(ana.getByText("Escreva a mensagem depois de @admin."))) && (await ana.locator("[data-turma-msg]").count()) === 2);
  await ana.keyboard.type("Qual é a data da prova?");
  if (process.env.FOTO) await ana.screenshot({ path: `${process.env.FOTO}-convidada.png` });
  await ana.keyboard.press("Enter");
  const c = caption(admin, "Qual é a data da prova?");
  check("com @admin: passa como legenda na tela do admin, sem repetir a marca", (await seen(c)) && !(await c.innerText()).includes("@admin") && (await c.innerText()).includes("Ana"));
  if (process.env.FOTO) await admin.screenshot({ path: `${process.env.FOTO}-admin.png` });
  check("prova do instrumento: a marcada é contada", (await arrived()) > quiet);
  check("os outros convidados também leem a pergunta", await seen(msg(bia, "Qual é a data da prova?")));

  await field(ana).fill("@admin");
  await attach(ana, "trabalho.pdf");
  check("arquivo marcado chega ao admin", await seen(caption(admin, "📎 trabalho.pdf")));
  await say(bia, "@Admin obrigada pela aula");
  check("no celular, @Admin com maiúscula também vale", await seen(caption(admin, "obrigada pela aula")));
  const m = await bia.evaluate(() => {
    const r = (s) => document.querySelector(s).getBoundingClientRect();
    return { field: r('[aria-label="Sua mensagem"]').width, chat: r("[data-turma-chat]").right, wide: document.documentElement.scrollWidth };
  });
  check("no celular em pé sobra campo para escrever, sem rolagem lateral", m.field >= 130 && m.chat <= 412 && m.wide <= 412, JSON.stringify(m));
  if (process.env.FOTO) await bia.screenshot({ path: `${process.env.FOTO}-celular.png` });

  await admin.getByRole("button", { name: "Mostrar mensagens" }).click();
  await admin.waitForTimeout(500);
  check("no chat do admin, só o que veio marcado", (await admin.locator("[data-turma-msg]").count()) === 3 && (await msg(admin, "Alguém anotou").count()) + (await msg(admin, "rascunho.pdf").count()) === 0);
  check("o admin não tem o botão @admin", (await admin.getByRole("button", { name: "@admin", exact: true }).count()) === 0);
  await say(admin, "A prova é dia 10.");
  check("o que o admin escreve chega a todos, sem marca", (await seen(msg(ana, "A prova é dia 10."))) && (await seen(msg(bia, "A prova é dia 10."))) && (await admin.locator("[data-turma-guests-only]").count()) === 0);
} catch (err) {
  check("roteiro completo", false, String(err));
} finally {
  await api(`/api/rooms/${roomId}/end`, { method: "POST", body: { token: hostToken } });
  await browser.close();
}
summary("Marcar @admin");
