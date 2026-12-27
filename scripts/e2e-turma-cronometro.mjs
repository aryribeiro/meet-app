// Cronômetro do admin (C) e o botão "Parar" da gravação.
//   BASE_URL=https://... CANAL=chrome node scripts/e2e-turma-cronometro.mjs
import { mkdtempSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { api, check, createRoomViaDb, loadEnv, summary } from "../tests/_helpers.mjs";

loadEnv();
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = process.env.SAIDA ?? mkdtempSync(join(tmpdir(), "cronometro-"));
await api("/api/rooms/acorda");
const { roomId, hostToken } = await createRoomViaDb(null, { turma: true });
const key = randomBytes(32).toString("hex");
const browser = await chromium.launch({
  channel: process.env.CANAL,
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream=fps=15", "--autoplay-policy=no-user-gesture-required"],
});
const button = (page, name) => page.getByRole("button", { name, exact: true });
const timer = (page) => page.getByRole("timer").filter({ visible: true });
const seconds = async (page) => {
  const [, m, s] = /(\d+):(\d+)/.exec(await timer(page).first().innerText());
  return Number(m) * 60 + Number(s);
};
const box = (loc) => loc.first().boundingBox();
async function enter(page, name) {
  await page.getByPlaceholder("Como os outros vão te ver").fill(name);
  await page.locator("button:enabled", { hasText: "Entrar na reunião" }).click({ timeout: 20000 });
  await page.locator('main[data-turma-state="connected"]').waitFor({ timeout: 40000 });
}
async function open(hash, name) {
  const page = await (await browser.newContext({ permissions: ["camera", "microphone"], viewport: { width: 1280, height: 800 } })).newPage();
  page.on("dialog", (d) => void d.accept());
  await page.goto(`${BASE}/sala/${roomId}${hash}`);
  await enter(page, name);
  return page;
}
try {
  const admin = await open(`#k=${hostToken}&s=${key}`, "Professora");
  const ana = await open(`#s=${key}`, "Ana");
  const names = await admin.getByRole("navigation", { name: "Controles" }).getByRole("button").evaluateAll((l) => l.map((b) => b.ariaLabel));
  check("o C fica ao lado da engrenagem", names.indexOf("Câmera, microfone e som") - names.indexOf("Iniciar o cronômetro") === 1, names.join(" | "));
  check("começa parado, sem nada no topo", (await admin.getByRole("timer").count()) === 0);
  await button(admin, "Iniciar o cronômetro").click();
  await admin.waitForTimeout(3300);
  const s = await seconds(admin);
  check("conta para cima", s >= 3 && s <= 5, String(s));
  const [t, link, count] = [await box(timer(admin)), await box(button(admin, "Copiar link dos convidados")), await box(admin.locator("[data-turma-count]"))];
  check("fica no topo, logo antes de copiar o link", t.x > count.x + count.width && t.x + t.width < link.x && link.x - t.x - t.width < 30 && Math.abs(t.y + t.height / 2 - link.y - link.height / 2) < 6, JSON.stringify([count, t, link]));
  check("convidado não vê o botão nem o tempo", (await ana.getByRole("timer").count()) === 0 && (await ana.getByRole("button", { name: /cronômetro/ }).count()) === 0);

  await admin.evaluate(() => (window.showSaveFilePicker = async (o) => (await navigator.storage.getDirectory()).getFileHandle(o.suggestedName, { create: true })));
  const stage = () => box(admin.locator('[aria-label="Palco"] [data-turma-tile]'));
  const free = await stage();
  await button(admin, "Gravar a reunião no meu computador").click();
  await button(admin, "Parar de gravar").waitFor({ timeout: 15000 });
  const near = await stage();
  check("o aviso de gravação não empurra nem encolhe o vídeo", free.y === near.y && free.width === near.width, JSON.stringify([free, near]));
  const stop = await button(admin, "Parar de gravar").innerText();
  check('gravando, o botão diz só "Parar"', stop.trim() === "Parar", stop);
  const row = await admin.getByRole("navigation", { name: "Controles" }).getByRole("button").evaluateAll((l) => new Set(l.map((b) => Math.round(b.getBoundingClientRect().top))).size);
  check("todos os botões numa linha só", row === 1, `${row} linhas`);
  await admin.screenshot({ path: join(OUT, "cronometro.png") });
  // Avisos no meio do topo (ou sobre o vídeo, sem espaço) e marcador encostado no vídeo, sem cobrir botão.
  const over = (a, b) => a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;
  await button(admin, "Marcar a tela (Alt+M)").click();
  for (const [w, h] of [[2560, 1300], [2048, 1018], [1920, 950], [1440, 900], [1366, 650], [1280, 800], [800, 900]]) {
    await admin.setViewportSize({ width: w, height: h });
    await admin.waitForTimeout(400);
    const [v, pill, menu, copy, left] = [await stage(), await box(admin.getByText("Gravando no seu computador")), await box(admin.locator("[data-turma-marker]")), await box(button(admin, "Copiar link dos convidados")), await box(admin.locator("[data-turma-count]"))];
    const keys = await admin.getByRole("navigation", { name: "Controles" }).getByRole("button").evaluateAll((l) => l.map((b) => b.getBoundingClientRect().toJSON()));
    const all = JSON.stringify({ v, pill, menu, copy, left });
    const roomy = w >= 1000 && h >= 840;
    check(`${w}x${h}: aviso no meio${roomy ? ", na linha do logo" : ""}, sem cobrir nada do topo`, Math.abs(pill.x + pill.width / 2 - v.x - v.width / 2) < 40 && !over(pill, copy) && !over(pill, left) && pill.height < 40 && (!roomy || pill.y + pill.height <= v.y + 2), all);
    check(`${w}x${h}: marcador junto do vídeo, inteiro na janela e sem cobrir botão`, menu.x >= 0 && menu.y >= 0 && menu.y + menu.height <= h && (v.x < 183 || Math.abs(v.x - menu.x - menu.width - 6) < 2) && !keys.some((k) => over(menu, k)), all);
    await admin.screenshot({ path: join(OUT, `posicao-${w}.png`) });
  }
  await admin.setViewportSize({ width: 1280, height: 800 });
  await button(admin, "Fechar o marcador e apagar tudo (Alt+M)").click();
  await button(admin, "Parar de gravar").click();
  await admin.getByText("Gravação salva").waitFor({ timeout: 15000 });

  await button(admin, "Tela cheia").click();
  await admin.waitForTimeout(500);
  // A do topo continua atrás do vídeo: a que está à vista fica no canto.
  check("aparece em tela cheia", (await timer(admin).evaluateAll((l) => l.filter((e) => e.getBoundingClientRect().left < 100).length)) === 1);
  await admin.screenshot({ path: join(OUT, "cronometro-cheia.png") });
  await admin.mouse.move(600, 400);
  await button(admin, "Sair da tela cheia").click();

  const before = await seconds(admin);
  await admin.reload();
  await enter(admin, "Professora");
  const after = await seconds(admin);
  check("recarregar a página não zera", after > before && after < before + 60, `${before} → ${after}`);
  await admin.setViewportSize({ width: 390, height: 844 });
  await admin.waitForTimeout(300);
  const wide = await admin.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  check("cabe no celular em pé", wide && (await timer(admin).count()) === 1);
  await admin.screenshot({ path: join(OUT, "cronometro-celular.png") });
  await admin.setViewportSize({ width: 844, height: 390 });
  await admin.waitForTimeout(300);
  check("e deitado, por cima do palco", (await box(admin.getByRole("status").or(timer(admin)))) !== null && (await timer(admin).evaluateAll((l) => l.some((e) => e.getBoundingClientRect().top < 60))));
  await admin.screenshot({ path: join(OUT, "cronometro-deitado.png") });
  await admin.setViewportSize({ width: 1280, height: 800 });
  await button(admin, "Parar e zerar o cronômetro").click();
  await admin.waitForTimeout(300);
  check("outro clique para e some", (await admin.getByRole("timer").count()) === 0 && (await button(admin, "Iniciar o cronômetro").count()) === 1);
} catch (err) {
  check("roteiro completo", false, String(err));
} finally {
  await api(`/api/rooms/${roomId}/end`, { method: "POST", body: { token: hostToken } });
  await browser.close();
}
summary("Cronômetro do admin");
