// Gravação com captura DE VERDADE (guia ou tela inteira) rolando sem parar: ritmo, definição e nitidez.
// O e2e-turma-midia usa a tela de mentira do Chrome, que nasce na placa de vídeo e é mais lenta de copiar.
// Rodar com o computador quieto: qualquer outra tarefa derruba a medição.
//
//   BASE_URL=https://... node scripts/turma-grava-tela.mjs
//   MONITOR=1     captura a tela inteira ("Tela 1"); sem isso, só a guia da apresentação
//   JANELA=1600,1000  janela menor que a tela (sem isso, maximizada)
//   MARCA=1       com o marcador riscando sem parar durante a medição
//   SAIDA=pasta   guarda o vídeo e um quadro dele
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { api, check, createRoomViaDb, loadEnv, summary } from "../tests/_helpers.mjs";

loadEnv();
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = process.env.SAIDA ?? mkdtempSync(join(tmpdir(), "tela-"));
const MONITOR = process.env.MONITOR;
const VIDEO = "[data-turma-screen] > video";
const card = (i) => `<div><b>Assunto ${i}</b><p>Esta letra pequena precisa continuar legível no arquivo gravado. ${i * 7919}</p></div>`;
const html = `<!doctype html><meta charset=utf-8><title>APRESENTACAO</title><style>body{margin:0;background:#0b0f14;color:#e6edf3;font:14px "Segoe UI",sans-serif;columns:4;padding:20px}div{break-inside:avoid;border:1px solid #243040;padding:12px;margin-bottom:12px}</style>${Array.from({ length: 400 }, (_, i) => card(i)).join("")}`;

await api("/api/rooms/acorda");
const { roomId, hostToken } = await createRoomViaDb(null, { turma: true });
const key = randomBytes(32).toString("hex");
const browser = await chromium.launch({
  channel: "chrome",
  headless: false,
  args: [process.env.JANELA ? `--window-size=${process.env.JANELA}` : "--start-maximized", "--use-fake-device-for-media-stream=fps=30", "--autoplay-policy=no-user-gesture-required", MONITOR ? `--auto-select-desktop-capture-source=Tela ${MONITOR}` : "--auto-select-tab-capture-source-by-title=APRESENTACAO"],
});
try {
  const ctx = await browser.newContext({ permissions: ["camera", "microphone"], viewport: null, acceptDownloads: true });
  const slide = await (MONITOR ? await browser.newContext({ viewport: null }) : ctx).newPage();
  await slide.route("**/apresentacao", (r) => r.fulfill({ contentType: "text/html", body: html }));
  await slide.goto(`${BASE}/apresentacao`);
  const enter = async (c, name, hash) => {
    const page = await c.newPage();
    await page.goto(`${BASE}/sala/${roomId}${hash}`);
    await page.getByPlaceholder("Como os outros vão te ver").fill(name);
    await page.locator("button:enabled", { hasText: "Entrar na reunião" }).click({ timeout: 20000 });
    await page.locator('main[data-turma-state="connected"]').waitFor({ timeout: 30000 });
    return page;
  };
  const admin = await enter(ctx, "Ana", `#k=${hostToken}&s=${key}`);
  const guest = await enter(await browser.newContext({ permissions: ["camera", "microphone"], viewport: { width: 1920, height: 1080 } }), "Bruno", `#s=${key}`);
  await admin.bringToFront();
  await admin.getByRole("button", { name: /^Apresentar/ }).click();
  await guest.locator(VIDEO).waitFor({ timeout: 15000 });
  await admin.evaluate(() => {
    window.showSaveFilePicker = async (o) => (window.__f = await (await navigator.storage.getDirectory()).getFileHandle(o.suggestedName, { create: true }));
  });
  const lines = (await admin.evaluate(() => screen.height * devicePixelRatio)) > 1080 ? 1440 : 1080;
  const rate = async () => {
    const read = () => guest.locator(VIDEO).evaluate((v) => ({ n: v.getVideoPlaybackQuality().totalVideoFrames, t: performance.now() }));
    const from = await read();
    await admin.waitForTimeout(8000);
    const to = await read();
    return ((to.n - from.n) * 1000) / (to.t - from.t);
  };
  if (MONITOR) {
    // A apresentação cobre a tela toda, na frente das outras janelas.
    await slide.bringToFront();
    const cdp = await slide.context().newCDPSession(slide);
    const { windowId } = await cdp.send("Browser.getWindowForTarget");
    for (const windowState of ["normal", "fullscreen"]) await cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState } });
  }
  await slide.evaluate(() => {
    let y = 0;
    setInterval(() => scrollTo(0, (y += 6) % 6000), 16);
  });
  await admin.waitForTimeout(5000);
  const before = await rate();
  await admin.getByRole("button", { name: "Gravar a reunião no meu computador" }).evaluate((b) => b.click());
  await admin.waitForTimeout(3000);
  let scribbling = Boolean(process.env.MARCA);
  const scribble = (async () => {
    if (!scribbling) return;
    await admin.getByRole("button", { name: "Marcar a tela (Alt+M)" }).click();
    const b = await admin.locator("[data-turma-marks]").first().boundingBox();
    const go = (x, y) => admin.mouse.move(b.x + b.width * x, b.y + b.height * y);
    await admin.keyboard.press("r");
    await admin.getByRole("button", { name: "Retângulo cheio" }).click();
    await go(0.6, 0.1);
    await admin.mouse.down();
    await go(0.7, 0.2);
    await admin.mouse.up();
    await admin.keyboard.press("p");
    for (let i = 0; scribbling; i++) {
      if (i % 200 === 0) await admin.mouse.up();
      await go(0.3 + 0.25 * Math.sin(i / 9), 0.5 + 0.35 * Math.sin(i / 13));
      if (i % 200 === 0) await admin.mouse.down();
      await admin.waitForTimeout(8);
    }
    await admin.mouse.up();
  })();
  if (scribbling) await admin.waitForTimeout(1500);
  const during = await rate();
  scribbling = false;
  await scribble;
  await admin.getByRole("button", { name: "Parar de gravar" }).evaluate((b) => b.click());
  await admin.getByText("Gravação salva").waitFor({ timeout: 15000 });
  const dl = admin.waitForEvent("download");
  await admin.evaluate(async () => Object.assign(document.createElement("a"), { href: URL.createObjectURL(await window.__f.getFile()), download: "g.mp4" }).click());
  const file = join(OUT, "gravacao-tela.mp4");
  await (await dl).saveAs(file);

  const { streams } = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-select_streams", "v", "-show_entries", "stream=height", "-of", "json", file], { encoding: "utf8" }));
  // Um quarto da tela, longe do círculo da câmera, que sempre se mexe.
  const log = spawnSync("ffmpeg", ["-hide_banner", "-ss", "4", "-t", "6", "-i", file, "-an", "-vf", "crop=iw/2:ih/2:0:ih/8,mpdecimate=hi=64:lo=32:frac=0.0001,showinfo", "-f", "null", "-"], { encoding: "utf8" }).stderr;
  const all = spawnSync("ffmpeg", ["-hide_banner", "-ss", "4", "-t", "6", "-i", file, "-an", "-vf", "showinfo", "-f", "null", "-"], { encoding: "utf8" }).stderr;
  const count = (s) => (s.match(/pts_time:/g)?.length ?? 0) / 6;
  spawnSync("ffmpeg", ["-v", "error", "-y", "-ss", "6", "-i", file, "-frames:v", "1", join(OUT, "gravacao-tela.png")]);
  console.log(`  convidado: ${before.toFixed(1)} fps sem gravar, ${during.toFixed(1)} gravando; arquivo: ${streams[0]?.height} linhas, ${count(all).toFixed(1)} fps, ${count(log).toFixed(1)} diferentes`);
  check(`o arquivo sai com ${lines} linhas`, streams[0]?.height === lines, String(streams[0]?.height));
  check("o arquivo sai a 30 quadros por segundo", count(all) >= 27, String(count(all)));
  check("gravar não derruba o ritmo do convidado", during >= before * 0.75, `${before} -> ${during}`);
  if (process.env.MARCA) {
    const dot = (x) => [...execFileSync("ffmpeg", ["-v", "error", "-ss", "8", "-i", file, "-frames:v", "1", "-vf", `crop=2:2:iw*${x}:ih*0.15,format=rgb24`, "-f", "rawvideo", "-"]).subarray(0, 3)];
    const [inside, outside] = [dot(0.65), dot(0.72)];
    const orange = (c) => Math.abs(c[0] - 249) + Math.abs(c[1] - 115) + Math.abs(c[2] - 22) < 60;
    check("a marcação está no vídeo, no lugar e na cor certos", orange(inside) && !orange(outside), JSON.stringify([inside, outside]));
  }
  console.log("  arquivos em", OUT);
} catch (err) {
  check("roteiro completo", false, String(err));
} finally {
  await api(`/api/rooms/${roomId}/end`, { method: "POST", body: { token: hostToken } });
  await browser.close();
}
summary("Turma: gravação com tela de verdade");
