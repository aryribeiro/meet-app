// Ligar, desligar e trocar a câmera no meio da reunião, para o admin e para os convidados, e o
// topo da página alinhado ao palco.
//   BASE_URL=https://... CANAL=chrome node scripts/e2e-turma-camera.mjs
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { api, check, createRoomViaDb, loadEnv, summary } from "../tests/_helpers.mjs";

loadEnv();
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = process.env.SAIDA ?? mkdtempSync(join(tmpdir(), "camera-"));
await api("/api/rooms/acorda");
const { roomId, hostToken } = await createRoomViaDb(null, { turma: true });
const browser = await chromium.launch({
  channel: process.env.CANAL,
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream=device-count=2,fps=15", "--autoplay-policy=no-user-gesture-required"],
});
const seen = (loc, ms = 10000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const gone = (loc, ms = 10000) => loc.first().waitFor({ state: "detached", timeout: ms }).then(() => true, () => false);
const button = (page, name) => page.getByRole("button", { name, exact: true });
const tile = (page, name) => page.locator("[data-turma-tile]", { hasText: name });
const connected = (page, ms = 40000) => seen(page.locator('main[data-turma-state="connected"]'), ms);

/** Toda faixa de câmera aberta nesta página, com as cópias: a luz só apaga com todas encerradas. */
const spy = () => {
  window.__cams = [];
  const keep = (t) => {
    if (t.kind === "video") window.__cams.push(t);
    return t;
  };
  const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (c) => {
    if (c.video && window.__semCamera) throw new DOMException("negada", "NotAllowedError");
    const s = await open(c);
    s.getTracks().forEach(keep);
    return s;
  };
  const clone = MediaStreamTrack.prototype.clone;
  MediaStreamTrack.prototype.clone = function () {
    const t = clone.call(this);
    return window.__cams.includes(this) ? keep(t) : t;
  };
};
const lit = (page) => page.evaluate(() => window.__cams.filter((t) => t.readyState === "live").length);
const dark = (page) => page.waitForFunction(() => window.__cams.every((t) => t.readyState === "ended"), null, { timeout: 5000 }).then(() => true, () => false);
async function join1(hash, name, viewport = { width: 1280, height: 800 }) {
  const ctx = await browser.newContext({ permissions: ["camera", "microphone"], viewport });
  await ctx.addInitScript(spy);
  const page = await ctx.newPage();
  page.on("dialog", (d) => void d.accept());
  await page.goto(`${BASE}/sala/${roomId}${hash}`);
  await page.getByPlaceholder("Como os outros vão te ver").fill(name);
  await page.locator("button:enabled", { hasText: "Entrar na reunião" }).click({ timeout: 20000 });
  if (!(await connected(page))) throw new Error(`${name} não entrou`);
  return page;
}
const moving = (page, name) =>
  page.waitForFunction(
    async (n) => {
      const v = [...document.querySelectorAll("[data-turma-tile]")].find((e) => e.textContent.includes(n))?.querySelector("video");
      if (!v) return false;
      const a = v.getVideoPlaybackQuality().totalVideoFrames;
      await new Promise((r) => setTimeout(r, 1200));
      return v.isConnected && v.getVideoPlaybackQuality().totalVideoFrames > a;
    },
    name,
    { timeout: 25000 },
  ).then(() => true, () => false);
const noVideo = (page, name) => gone(tile(page, name).locator("video"));
/** Distância, em pixels, entre as bordas do topo e as do palco. */
const edges = (page) =>
  page.evaluate(() => {
    const box = (e) => e.getBoundingClientRect();
    const stage = [...document.querySelectorAll('[aria-label="Palco"] [data-turma-screen], [aria-label="Palco"] > div > [data-turma-tile], [data-turma-chat]')].map(box).filter((r) => r.width > 0);
    const [logo, copy] = [box(document.querySelector("h1")), box([...document.querySelectorAll("header button")].at(-1))];
    return { left: Math.round(logo.left - Math.min(...stage.map((r) => r.left))), right: Math.round(copy.right - Math.max(...stage.map((r) => r.right))) };
  });
const aligned = async (label, page) => {
  await page.waitForTimeout(400);
  const e = await edges(page);
  check(label, Math.abs(e.left) <= 1 && Math.abs(e.right) <= 1, JSON.stringify(e));
};

try {
  const key = randomBytes(32).toString("hex");
  const admin = await join1(`#k=${hostToken}&s=${key}`, "Ary");
  const ana = await join1(`#s=${key}`, "Ana");
  const lucas = await join1(`#s=${key}`, "Lucas", { width: 390, height: 844 });
  await seen(admin.locator('[data-turma-count="3"]'), 30000);

  console.log("— Convidado desliga e liga —");
  check("a câmera da convidada começa ligada", await moving(admin, "Ana"));
  await button(ana, "Desligar minha câmera").click();
  check("ao desligar, a luz apaga", await dark(ana));
  check("o admin e o outro convidado deixam de vê-la", (await noVideo(admin, "Ana")) && (await noVideo(lucas, "Ana")));
  check("no lugar fica a inicial do nome", (await tile(admin, "Ana").innerText()).trim().startsWith("A"));
  check("ela continua na reunião", await seen(admin.locator('[data-turma-count="3"]')));
  await button(ana, "Ligar minha câmera").click();
  check("ao ligar, o vídeo volta a andar para todos", (await moving(admin, "Ana")) && (await moving(lucas, "Ana")));
  check("com uma câmera só aberta", (await lit(ana)) === 1, String(await lit(ana)));
  await button(admin, "Foto do grupo").click();
  await seen(ana.locator("[data-turma-photo]"), 3000);
  await ana.waitForTimeout(700);
  await button(ana, "Desligar minha câmera").click();
  await ana.waitForTimeout(500);
  check("desligar durante a contagem da foto apaga a luz na hora", (await lit(ana)) === 0, String(await lit(ana)));
  const said = admin.getByText("Foto salva");
  check("e ela não sai na foto", (await seen(said, 20000)) && (await said.innerText()).includes("2 pessoas"), await said.innerText().catch(String));
  await button(ana, "Ligar minha câmera").click();
  await button(lucas, "Desligar minha câmera").click();
  check("no celular em pé também desliga", (await dark(lucas)) && (await noVideo(admin, "Lucas")));

  console.log("— Permissão negada ao religar —");
  await lucas.evaluate(() => (window.__semCamera = true));
  await button(lucas, "Ligar minha câmera").click();
  check("avisa e o botão continua oferecendo ligar", (await seen(lucas.getByText("Não conseguimos abrir a câmera"))) && (await seen(button(lucas, "Ligar minha câmera"))));
  await lucas.evaluate(() => (window.__semCamera = false));
  await button(lucas, "Ligar minha câmera").click();
  check("com a permissão de volta, religa", await moving(admin, "Lucas"));

  console.log("— Troca de aparelhos no meio da reunião —");
  await button(ana, "Câmera, microfone e som").click();
  const panel = ana.getByRole("region", { name: "Câmera, microfone e som" });
  const pick = (label) => panel.locator("label", { hasText: label }).locator("select");
  await seen(pick("Câmera"));
  for (const [w, h] of [[1280, 800], [1280, 640], [390, 844], [844, 390]]) {
    await ana.setViewportSize({ width: w, height: h });
    await ana.waitForTimeout(300);
    const [p, tall] = [await panel.boundingBox(), () => ana.evaluate(() => document.documentElement.scrollHeight)];
    const withIt = await tall();
    await ana.evaluate((d) => (document.querySelector('section[aria-label="Câmera, microfone e som"]').style.display = d), "none");
    const without = await tall();
    await ana.evaluate((d) => (document.querySelector('section[aria-label="Câmera, microfone e som"]').style.display = d), "");
    check(`escolha de aparelhos inteira na tela, sem criar rolagem (${w}x${h})`, p.y >= 0 && p.x >= 0 && p.x + p.width <= w && p.y + p.height <= h && withIt === without, JSON.stringify([p, withIt, without]));
    await ana.screenshot({ path: join(OUT, `aparelhos-${w}x${h}.png`) });
  }
  await ana.setViewportSize({ width: 1280, height: 800 });
  const using = () => ana.evaluate(() => window.__cams.find((t) => t.readyState === "live")?.getSettings().deviceId);
  const before = await using();
  const cams = await pick("Câmera").locator("option").evaluateAll((o) => o.map((e) => e.value));
  await pick("Câmera").selectOption(cams.find((id) => id !== before));
  await ana.waitForFunction((b) => { const l = window.__cams.filter((t) => t.readyState === "live"); return l.length === 1 && l[0].getSettings().deviceId !== b; }, before, { timeout: 8000 }).catch(() => undefined);
  check("troca de câmera e continua no ar", cams.length === 2 && (await using()) !== before && (await lit(ana)) === 1 && (await moving(admin, "Ana")));
  const mic = () => ana.evaluate(() => {
    const t = window.__turmaQA.room().localParticipant.getTrackPublication("microphone")?.track;
    return t && { id: t.mediaStreamTrack.getSettings().deviceId, on: t.mediaStreamTrack.enabled, live: t.mediaStreamTrack.readyState, muted: t.isMuted };
  });
  if (!(await mic())) await button(ana, "Abrir meu microfone").click();
  await seen(button(ana, "Desligar meu microfone"));
  await button(ana, "Desligar meu microfone").click();
  await seen(button(ana, "Abrir meu microfone"));
  const m0 = await mic();
  const mics = await pick("Microfone").locator("option").evaluateAll((o) => o.map((e) => e.value));
  await pick("Microfone").selectOption(mics.find((id) => id !== m0.id && id !== "default" && id !== "communications"));
  await ana.waitForTimeout(1000);
  const m1 = await mic();
  check("troca de microfone, e quem estava mudo continua mudo", m1.id !== m0.id && m1.muted && !m1.on && m1.live === "live", JSON.stringify([m0.muted, m1.muted, m1.on]));
  const outs = await pick("Saída de som").locator("option").evaluateAll((o) => o.map((e) => e.value));
  const out = outs.at(-1);
  await button(admin, "Desligar meu microfone").waitFor();
  await seen(ana.locator("[data-turma-audio]"), 8000).catch(() => undefined);
  await ana.waitForFunction(() => document.querySelector("[data-turma-audio]"));
  await pick("Saída de som").selectOption(out);
  await ana.waitForTimeout(600);
  check("troca a saída de som", (await ana.evaluate(() => [...document.querySelectorAll("[data-turma-audio]")].map((e) => e.sinkId))).every((s) => s === out) && (await pick("Saída de som").inputValue()) === out, `${outs.length} saídas`);
  await button(ana, "Câmera, microfone e som").click();

  console.log("— Topo alinhado ao palco —");
  for (const [w, h] of [[1920, 950], [2560, 1300], [1280, 800]]) {
    await admin.setViewportSize({ width: w, height: h });
    await aligned(`sem apresentação, em ${w}x${h}`, admin);
  }
  await admin.evaluate(() => {
    window.showSaveFilePicker = async (o) => (window.__arquivo = await (await navigator.storage.getDirectory()).getFileHandle(o.suggestedName, { create: true }));
    const cv = document.createElement("canvas");
    Object.assign(cv, { width: 1280, height: 720 });
    window.__pinta = (cor) => (cv.getContext("2d").fillStyle = cor) && cv.getContext("2d").fillRect(0, 0, 1280, 720);
    setInterval(() => window.__pinta("#00a000"), 50);
    return window.__turmaQA.startScreen(cv.captureStream(20));
  });
  await seen(admin.locator("[data-turma-screen]"));
  for (const [w, h] of [[1920, 950], [2560, 1300], [1280, 800]]) {
    await admin.setViewportSize({ width: w, height: h });
    await aligned(`apresentando, em ${w}x${h}`, admin);
  }
  await admin.setViewportSize({ width: 1920, height: 950 });
  await admin.screenshot({ path: join(OUT, "topo.png") });
  if (await button(admin, "Mostrar mensagens").count()) {
    await button(admin, "Mostrar mensagens").click();
    await admin.waitForTimeout(500);
    await admin.screenshot({ path: join(OUT, "topo-chat.png") });
    await aligned("apresentando com a coluna do chat, em 1920x950", admin);
    await button(admin, "Esconder mensagens").click();
  }

  console.log("— Admin desliga gravando e apresentando —");
  await button(admin, "Gravar a reunião no meu computador").click();
  await seen(admin.getByText("Gravando no seu computador"));
  await admin.waitForTimeout(3500);
  await button(admin, "Desligar minha câmera").click();
  check("a luz apaga mesmo gravando", await dark(admin));
  const webcam = ana.locator("[data-turma-webcam] [data-turma-tile]");
  check("no círculo fica a inicial, para todos", (await gone(webcam.locator("video"))) && (await webcam.innerText()).trim() === "A");
  await admin.screenshot({ path: join(OUT, "circulo.png") });
  await admin.waitForTimeout(3500);
  await button(admin, "Ligar minha câmera").click();
  await seen(admin.locator("[data-turma-webcam] video"));
  await admin.waitForTimeout(3500);
  await button(admin, "Parar de gravar").click();
  await admin.waitForTimeout(3000);
  // O arquivo fica guardado: se a conferência falhar, dá para olhar o vídeo.
  const saved = admin.waitForEvent("download");
  await admin.evaluate(async () => Object.assign(document.createElement("a"), { href: URL.createObjectURL(await window.__arquivo.getFile()), download: "camera.mp4" }).click());
  await (await saved).saveAs(join(OUT, "camera.mp4"));
  // Centro do círculo do admin no arquivo, na metade e no fim. A câmera de mentira tem cor viva.
  const face = await admin.evaluate(async () => {
    const v = document.createElement("video");
    v.muted = true;
    v.src = URL.createObjectURL(await window.__arquivo.getFile());
    await new Promise((r, x) => ((v.onloadeddata = r), (v.onerror = () => x(new Error("arquivo não abre")))));
    const cv = document.createElement("canvas");
    [cv.width, cv.height] = [v.videoWidth, v.videoHeight];
    const g = cv.getContext("2d");
    const at = async (t) => {
      // Só o aviso de que pulou não basta: às vezes o quadro anterior ainda está na tela.
      const shown = new Promise((r, x) => {
        const look = (_, { mediaTime }) => (Math.abs(mediaTime - t) < 0.2 ? r() : v.requestVideoFrameCallback(look));
        v.requestVideoFrameCallback(look);
        setTimeout(() => x(new Error(`sem quadro em ${t} s`)), 8000);
      });
      v.currentTime = t;
      await shown;
      g.drawImage(v, 0, 0);
      // Um ponto do círculo ao lado da letra.
      return [...g.getImageData(Math.round(cv.width * 0.96), Math.round(cv.height * 0.88), 1, 1).data.slice(0, 3)];
    };
    return { d: v.duration, on: await at(1.5), off: await at(v.duration / 2), back: await at(v.duration - 0.7) };
  });
  const near = (c) => Math.abs(c[0] - 28) + Math.abs(c[1] - 36) + Math.abs(c[2] - 48) < 40;
  check("o arquivo mostra câmera, inicial e câmera de novo", !near(face.on) && near(face.off) && !near(face.back), JSON.stringify(face));

  console.log("— Queda com a câmera desligada —");
  await button(ana, "Desligar minha câmera").click();
  await dark(ana);
  await ana.evaluate(() => window.__turmaQA.room().simulateScenario("full-reconnect"));
  await ana.waitForTimeout(6000);
  check("ela volta e a câmera continua desligada", (await connected(ana)) && (await dark(ana)) && (await noVideo(admin, "Ana")));
  await button(ana, "Ligar minha câmera").click();
  check("e liga de novo quando ela quiser", await moving(admin, "Ana"));
} finally {
  await api(`/api/rooms/${roomId}/end`, { method: "POST", body: { token: hostToken } });
  await browser.close();
}
summary("Câmera e topo");
