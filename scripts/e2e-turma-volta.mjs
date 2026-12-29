// Queda de internet e de energia no meio da reunião: cada um volta para a mesma, com o que já
// tinha na tela, e quem estava calado continua calado.
//   BASE_URL=https://... CANAL=chrome node scripts/e2e-turma-volta.mjs
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { api, check, createRoomViaDb, loadEnv, summary } from "../tests/_helpers.mjs";

loadEnv();
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
/** Mais que os 43 s que a biblioteca insiste sozinha antes de desistir. */
const OUTAGE_MS = 55_000;
await api("/api/rooms/acorda");
const { roomId, hostToken } = await createRoomViaDb(null, { turma: true });
const options = {
  channel: process.env.CANAL,
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream=fps=10", "--autoplay-policy=no-user-gesture-required"],
};
const context = { permissions: ["camera", "microphone"], viewport: { width: 1280, height: 800 } };
const browser = await chromium.launch(options);
const profileDir = mkdtempSync(join(tmpdir(), "volta-"));
const seen = (loc, ms = 10000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const button = (page, name) => page.getByRole("button", { name, exact: true });
const connected = (page, ms = 40000) => seen(page.locator('main[data-turma-state="connected"]'), ms);

/** A tomada da internet deste navegador: desligada, o que está aberto cai e nada novo abre. */
async function plug(ctx) {
  await ctx.addInitScript(() => {
    const open = [];
    let off = false;
    window.__net = (on) => {
      off = !on;
      if (off) for (const c of open.splice(0)) c.close();
    };
    const watch = (name, args) => {
      window[name] = new Proxy(window[name], {
        construct(T, a) {
          const c = new T(...args(a));
          open.push(c);
          return c;
        },
      });
    };
    watch("WebSocket", (a) => (off ? ["ws://127.0.0.1:9/"] : a));
    watch("RTCPeerConnection", (a) => a);
  });
}
async function net(page, on) {
  await page.context().setOffline(!on);
  await page.evaluate((v) => window.__net(v), on);
}
async function enter(page, name) {
  page.on("dialog", (d) => void d.accept());
  await page.getByPlaceholder("Como os outros vão te ver").fill(name);
  await page.locator("button:enabled", { hasText: "Entrar na reunião" }).click({ timeout: 20000 });
  if (!(await connected(page))) throw new Error(`${name} não entrou`);
  return page;
}
async function join1(hash, name) {
  const ctx = await browser.newContext(context);
  await plug(ctx);
  const page = await ctx.newPage();
  await page.goto(`${BASE}/sala/${roomId}${hash}`);
  return enter(page, name);
}
/** O vídeo anda? Dois quadros diferentes contados em 3 s. */
const moving = (page, name) =>
  page.waitForFunction(
    async (n) => {
      const v = [...document.querySelectorAll("video")].find((e) => (n ? e.closest("[data-turma-tile]")?.textContent.includes(n) : e.closest('[aria-label="Palco"]')));
      if (!v) return false;
      const a = v.getVideoPlaybackQuality().totalVideoFrames;
      await new Promise((r) => setTimeout(r, 1500));
      return v.isConnected && v.getVideoPlaybackQuality().totalVideoFrames > a;
    },
    name,
    { timeout: 25000 },
  ).then(() => true, () => false);
const count = (page, n, ms = 30000) => seen(page.locator(`[data-turma-count="${n}"]`), ms);
const chat = async (page) => {
  if (!(await page.getByLabel("Sua mensagem").count())) await button(page, "Mostrar mensagens").click();
};
const say = async (page, text) => {
  await chat(page);
  await page.getByLabel("Sua mensagem").fill(text);
  await page.keyboard.press("Enter");
};
const reads = (page, text) => seen(page.locator("[data-turma-msg]", { hasText: text }), 8000);
const file = page1 => page1.locator('[data-turma-msg] a[download="apostila.txt"]');

try {
  const key = randomBytes(32).toString("hex");
  const admin = await join1(`#k=${hostToken}&s=${key}`, "Ary");
  const ana = await join1(`#s=${key}`, "Ana");
  const lucas = await join1(`#s=${key}`, "Lucas");
  await count(admin, 3);
  await chat(admin);
  await say(ana, "@admin antes da queda");
  await reads(admin, "antes da queda");
  await ana.getByRole("button", { name: "Marcar o admin" }).or(ana.locator('[title^="Marcar o admin"]')).first().click().catch(() => undefined);
  await ana.locator("input[data-chat-file]").setInputFiles({ name: "apostila.txt", mimeType: "text/plain", buffer: Buffer.from("conteudo da apostila") });
  await ana.keyboard.press("Enter");
  await seen(file(admin));
  await button(admin, "Desligar meu microfone").click();
  await seen(button(admin, "Abrir meu microfone"));
  await button(admin, "Travar chat").click();
  await seen(button(admin, "Liberar chat"));
  await admin.evaluate(() => {
    window.showSaveFilePicker = async (o) => (window.__arquivo = await (await navigator.storage.getDirectory()).getFileHandle(o.suggestedName, { create: true }));
    const cv = document.createElement("canvas");
    Object.assign(cv, { width: 1280, height: 720 });
    setInterval(() => cv.getContext("2d").fillRect(Math.random() * 900, 0, 40, 720), 50);
    return window.__turmaQA.startScreen(cv.captureStream(20));
  });
  await button(admin, "Gravar a reunião no meu computador").click();
  const recording = await seen(admin.getByText("Gravando no seu computador"));
  check("antes da queda, o admin apresenta e grava", recording && (await seen(button(admin, "Parar de apresentar"))));
  await admin.waitForTimeout(3000);
  check("e segue gravando até a queda", await button(admin, "Parar de gravar").isVisible(), (await admin.locator("[role=status]").allInnerTexts()).join(" | "));

  console.log(`— O admin fica ${OUTAGE_MS / 1000} s sem internet —`);
  await net(admin, false);
  await admin.waitForTimeout(OUTAGE_MS);
  check("a tela dele continua na reunião e avisa", await admin.getByText("Sua conexão caiu. Voltando para a reunião").first().isVisible());
  check("os convidados continuam na reunião", (await connected(ana, 1000)) && (await connected(lucas, 1000)));
  await net(admin, true);
  const t0 = Date.now();
  check("a internet volta e ele entra sozinho", await connected(admin, 45000), `${((Date.now() - t0) / 1000).toFixed(1)} s`);
  check("com todos na sala, sem admin repetido", (await count(admin, 3)) && (await count(ana, 3)));
  check("os convidados voltam a ver o admin", await moving(ana, null));
  check("e ele volta a ver os convidados", await moving(admin, "Ana"));
  check("o microfone que estava desligado continua desligado", await seen(button(admin, "Abrir meu microfone")));
  check("o chat travado continua travado", await seen(button(admin, "Liberar chat")));
  check("as mensagens de antes continuam na tela", await reads(admin, "antes da queda"));
  check("o arquivo recebido ainda abre", (await file(admin).evaluate(async (a) => (await fetch(a.href)).text()).catch(String)) === "conteudo da apostila");
  check("ele é avisado do que precisa recomeçar", await seen(admin.getByText("Apresente a tela de novo. A gravação parou na queda e o arquivo foi salvo")));
  const size = await admin.evaluate(async () => (await window.__arquivo.getFile()).size);
  check("o arquivo da gravação tem conteúdo", size > 10_000, String(size));
  await button(admin, "Liberar chat").click();
  await seen(button(admin, "Travar chat"));
  await say(admin, "voltei");
  check("a mensagem dele chega", (await chat(ana), await reads(ana, "voltei")));
  await say(ana, "@admin que bom");
  check("e a do convidado também", await reads(admin, "que bom"));

  console.log("— O convidado cai —");
  await button(lucas, "Abrir meu microfone").click();
  await seen(button(lucas, "Desligar meu microfone"));
  await button(lucas, "Levantar a mão").click();
  await seen(admin.locator('[data-turma-hands="1"]'));
  await lucas.waitForTimeout(1000);
  await net(lucas, false);
  await lucas.waitForTimeout(OUTAGE_MS);
  await button(ana, "Levantar a mão").click();
  await net(lucas, true);
  check("o convidado volta sozinho", (await connected(lucas, 45000)) && (await count(admin, 3)));
  check("e o microfone que estava aberto continua aberto", await seen(button(lucas, "Desligar meu microfone")));
  check("o admin vê o convidado de novo", await moving(admin, "Lucas"));
  const turn = (name, n) => seen(admin.locator("[data-turma-tile]", { hasText: name }).locator(`[data-turma-turn="${n}"]`));
  check("e a mão dele continua na frente de quem levantou depois", (await turn("Lucas", 1)) && (await turn("Ana", 2)));

  console.log("— Encerrada durante a queda —");
  await net(lucas, false);
  await lucas.waitForTimeout(OUTAGE_MS);
  await button(admin, "Encerrar a reunião").click();
  check("quem está na sala é avisado", await seen(ana.getByText("Reunião encerrada")));
  await net(lucas, true);
  check("quem estava sem internet descobre ao voltar", await seen(lucas.getByText("Reunião encerrada"), 45000));
  check("e a câmera dele é desligada", await lucas.evaluate(() => !document.querySelector("video")));

  console.log("— Falta de energia: o navegador some e o admin volta pelo painel —");
  const other = await createRoomViaDb(null, { turma: true });
  try {
    const start = async () => {
      const ctx = await chromium.launchPersistentContext(profileDir, { ...options, ...context });
      const page = ctx.pages()[0] ?? (await ctx.newPage());
      const json = (body) => (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
      await page.route("**/api/operator/login", json({ token: "x".repeat(8), mustChange: false }));
      await page.route("**/api/rooms", json({ ...other, requiresPassword: false, turma: true }));
      await page.goto(`${BASE}/painel`);
      await page.locator('input[type="password"]').first().fill("simulada");
      await page.keyboard.press("Enter");
      return { ctx, page };
    };
    const before = await start();
    await before.page.getByRole("button", { name: /Evento/ }).click();
    await before.page.getByRole("button", { name: "Criar reunião" }).click();
    const go = (p) => p.getByRole("link", { name: "Entrar", exact: true });
    const link = await go(before.page).getAttribute("href");
    await before.ctx.close();

    const after = await start();
    check("o painel mostra a reunião aberta", await seen(after.page.getByText("Sua última reunião continua aberta")));
    check("com o mesmo link, chave incluída", (await go(after.page).getAttribute("href")) === link && /&s=[0-9a-f]{64}$/.test(link));
    const popup = after.ctx.waitForEvent("page");
    await go(after.page).click();
    const room = await enter(await popup, "Ary");
    check("e ele entra como admin", await seen(button(room, "Encerrar a reunião")));
    await button(room, "Encerrar a reunião").click();
    await seen(room.getByText("Reunião encerrada"));
    await after.page.reload();
    await after.page.getByRole("button", { name: "Criar reunião" }).waitFor({ timeout: 15000 });
    await after.page.waitForTimeout(3000);
    check("depois de encerrada, o painel não oferece mais", (await go(after.page).count()) === 0);
    await after.ctx.close();
  } finally {
    await api(`/api/rooms/${other.roomId}/end`, { method: "POST", body: { token: other.hostToken } });
  }

  console.log("— Abrir o link ainda sem internet —");
  const third = await createRoomViaDb(null, { turma: true });
  try {
    const page = await (await browser.newContext(context)).newPage();
    let down = true;
    await page.route("**/api/rooms/**", (r) => (down ? r.abort() : r.continue()));
    await page.goto(`${BASE}/sala/${third.roomId}#s=${key}`);
    check("a página diz que é a internet, não que o link acabou", (await seen(page.getByText("Verifique sua internet"))) && (await page.getByText("Este link não vale mais").count()) === 0);
    down = false;
    check("e abre quando ela volta", await seen(page.getByPlaceholder("Como os outros vão te ver"), 20000));
    await page.goto(`${BASE}/sala/naoexiste22#s=${key}`);
    check("link que não existe continua sendo recusado", await seen(page.getByText("Este link não vale mais")));
  } finally {
    await api(`/api/rooms/${third.roomId}/end`, { method: "POST", body: { token: third.hostToken } });
  }
} catch (err) {
  check("roteiro completo", false, String(err));
} finally {
  await api(`/api/rooms/${roomId}/end`, { method: "POST", body: { token: hostToken } });
  await browser.close();
  rmSync(profileDir, { recursive: true, force: true, maxRetries: 5 });
}
summary("Queda e volta");
